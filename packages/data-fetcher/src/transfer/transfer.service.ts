import { type Log, type Block, type TransactionReceipt, isError } from "ethers";
import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { L1_ORIGINATED_TX_TYPES } from "../constants";
import { BlockchainService } from "../blockchain/blockchain.service";
import { LogType } from "../log/logType";
import isInternalTransaction from "../utils/isInternalTransaction";
import { ExtractTransferHandler } from "./interfaces/extractTransferHandler.interface";
import { Transfer } from "./interfaces/transfer.interface";
import {
  defaultFinalizeDepositHandler,
  assetRouterFinalizeDepositHandler,
  defaultWithdrawalInitiatedHandler,
  assetRouterWithdrawalInitiatedHandler,
  erc721TransferHandler,
  erc1155TransferSingleHandler,
  erc1155TransferBatchHandler,
  contractDeployerTransferHandler,
  defaultTransferHandler,
  ethMintFromL1Handler,
  ethWithdrawalToL1Handler,
  nativeTokenVaultBridgeBurnHandler,
} from "./extractHandlers";
import { BASE_TOKEN_ADDRESS, BOOTLOADER_FORMAL_ADDRESS } from "../constants";
export enum TransferType {
  Deposit = "deposit",
  Transfer = "transfer",
  Withdrawal = "withdrawal",
  Fee = "fee",
  Mint = "mint",
  Refund = "refund",
}

const extractTransfersHandlers: Record<string, ExtractTransferHandler<Transfer | Transfer[]>[]> = {
  [LogType.FinalizeDeposit]: [defaultFinalizeDepositHandler],
  [LogType.DepositFinalizedAssetRouter]: [assetRouterFinalizeDepositHandler],
  [LogType.WithdrawalInitiated]: [defaultWithdrawalInitiatedHandler],
  [LogType.WithdrawalInitiatedAssetRouter]: [assetRouterWithdrawalInitiatedHandler],
  [LogType.Transfer]: [erc721TransferHandler, contractDeployerTransferHandler, defaultTransferHandler],
  [LogType.TransferSingle]: [erc1155TransferSingleHandler],
  [LogType.TransferBatch]: [erc1155TransferBatchHandler],
  [LogType.Mint]: [ethMintFromL1Handler],
  [LogType.Withdrawal]: [ethWithdrawalToL1Handler],
  [LogType.L2NativeTokenVaultBridgeBurn]: [nativeTokenVaultBridgeBurnHandler],
};

// Bridge events from different layers can describe the same withdrawal/deposit (a genuine double-emit) or
// independent bridge actions in one transaction. A legacy bridge event is a duplicate of a matching Asset Router one.
// The vault's BridgeBurn, emitted next to those before v0.33 and the only withdrawal event since, is a duplicate of
// any matching withdrawal event.
const legacyBridgeTransferTopics = new Set<string>([LogType.FinalizeDeposit, LogType.WithdrawalInitiated]);
const assetRouterTransferTopics = new Set<string>([
  LogType.DepositFinalizedAssetRouter,
  LogType.WithdrawalInitiatedAssetRouter,
]);
const nativeTokenVaultTransferTopics = new Set<string>([LogType.L2NativeTokenVaultBridgeBurn]);
const withdrawalEventTopics = new Set<string>([
  LogType.WithdrawalInitiated,
  LogType.WithdrawalInitiatedAssetRouter,
  LogType.Withdrawal,
]);

const bridgeTransferKey = (transfer: Transfer): string =>
  [transfer.type, transfer.from, transfer.to, transfer.tokenAddress, transfer.amount.toString()].join("-");

type ExtractedTransfer = { transfer: Transfer; topic: string };

// Drops each duplicate-topic transfer that matches an original-topic transfer, one match each, so independent
// actions with the same fields are preserved.
const dropDuplicates = (
  extractedTransfers: ExtractedTransfer[],
  duplicateTopics: Set<string>,
  originalTopics: Set<string>
): ExtractedTransfer[] => {
  const originalKeyCounts = new Map<string, number>();
  for (const { transfer, topic } of extractedTransfers) {
    if (originalTopics.has(topic)) {
      const key = bridgeTransferKey(transfer);
      originalKeyCounts.set(key, (originalKeyCounts.get(key) ?? 0) + 1);
    }
  }

  return extractedTransfers.filter(({ transfer, topic }) => {
    if (!duplicateTopics.has(topic)) {
      return true;
    }
    const key = bridgeTransferKey(transfer);
    const duplicatesLeft = originalKeyCounts.get(key) ?? 0;
    if (duplicatesLeft === 0) {
      return true;
    }
    originalKeyCounts.set(key, duplicatesLeft - 1);
    return false;
  });
};

// Malformed log data fails to decode on every retry, so such a log must not fail the whole block.
const isLogDataDecodingError = (error): boolean =>
  isError(error, "BUFFER_OVERRUN") || !!error?.message?.startsWith("deferred error during ABI decoding");

@Injectable()
export class TransferService {
  private readonly logger: Logger;

  constructor(private readonly blockchainService: BlockchainService, private readonly configService: ConfigService) {
    this.logger = new Logger(TransferService.name);
  }

  public async getTransfers(
    logs: ReadonlyArray<Log>,
    block: Block,
    ethTransfers: Transfer[] = [],
    transactionReceipt?: TransactionReceipt
  ): Promise<Transfer[]> {
    // Add ETH transfers to the list of all transfers so they are processed in the same way
    const transfers: Transfer[] = [...ethTransfers];
    if (!logs) {
      return transfers;
    }

    // Extract every candidate transfer first (each handler authenticates its own log), then
    // deduplicate bridge events below.
    const extractedTransfers: ExtractedTransfer[] = [];
    for (const log of logs) {
      const topic = log.topics[0];
      const handlerForLog = extractTransfersHandlers[topic]?.find((handler) =>
        handler.matches(log, transactionReceipt, this.configService)
      );

      if (!handlerForLog) {
        continue;
      }

      // Default ETH transfers are parsed from the traces, so no need to parse them again
      // Exceptions are transfers that are not from the base token address
      // Or logs from empty blocks where there is a transfer in the logs and it cannot be fetched from the traces
      if (handlerForLog === defaultTransferHandler && log.address.toLowerCase() === BASE_TOKEN_ADDRESS) {
        continue;
      }

      try {
        const extracted = await handlerForLog.extract(log, this.blockchainService, block);
        const logTransfers = Array.isArray(extracted) ? extracted : [extracted];
        for (const transfer of logTransfers) {
          if (transfer) {
            extractedTransfers.push({ transfer, topic });
          }
        }
      } catch (error) {
        this.logger.error("Failed to parse transfer", {
          stack: error.stack,
          blockNumber: block.number,
          logIndex: log.index,
          transactionHash: log.transactionHash,
        });
        if (isLogDataDecodingError(error)) {
          continue;
        }
        throw error;
      }
    }

    const withoutLegacyDuplicates = dropDuplicates(
      extractedTransfers,
      legacyBridgeTransferTopics,
      assetRouterTransferTopics
    );
    const deduplicatedTransfers = dropDuplicates(
      withoutLegacyDuplicates,
      nativeTokenVaultTransferTopics,
      withdrawalEventTopics
    );

    for (const { transfer } of deduplicatedTransfers) {
      // Eth transfers logIndex are no longer taken from the tx logs and just an incrementing index
      // To avoid collision with token transfers logIndex, we override logIndex with an incrementing value
      // Otherwise there might be multiple rows with the same logIndex and inconsistent data will be returned by the API
      transfers.push({ ...transfer, logIndex: transfers.length + 1 });
    }

    if (transfers.length) {
      this.formatFeeAndRefundDeposits(transfers, transactionReceipt);
      this.markInternalTransactions(transfers, transactionReceipt);
    }

    return transfers;
  }

  // Identifies and formats fee and refund deposits for ETH and ERC20 deposits
  private formatFeeAndRefundDeposits(transfers: Transfer[], transactionReceipt: TransactionReceipt) {
    if (L1_ORIGINATED_TX_TYPES.includes(transactionReceipt.type)) {
      return;
    }
    const ethDeposits = transfers.filter(
      (t) => t.type === TransferType.Deposit && t.tokenAddress === BASE_TOKEN_ADDRESS
    );
    const feeDeposit = ethDeposits.find((t) => t.to === BOOTLOADER_FORMAL_ADDRESS);
    if (!feeDeposit) {
      return;
    }

    const nonFeeDeposits = ethDeposits.filter((t) => t.to !== BOOTLOADER_FORMAL_ADDRESS);
    feeDeposit.type = TransferType.Fee;
    feeDeposit.isFeeOrRefund = true;
    // For ERC20 deposits initiatorAddress is set to bridge creator account, so we should use an address from deposit instead.
    // For ETH deposits both initiatorAddress and deposit.from are the same, so either one can be used.
    feeDeposit.from = nonFeeDeposits.length ? nonFeeDeposits[0].from : transactionReceipt.from;

    const depositsAfterFee = nonFeeDeposits.filter((t) => t.logIndex > feeDeposit.logIndex);
    if (!depositsAfterFee.length) {
      return;
    }
    // Assuming refund deposit is the last deposit and it should go after the fee deposit.
    const refundDeposit = depositsAfterFee[depositsAfterFee.length - 1];
    refundDeposit.type = TransferType.Refund;
    refundDeposit.isFeeOrRefund = true;
    refundDeposit.from = BOOTLOADER_FORMAL_ADDRESS;
  }

  private markInternalTransactions(transfers: Transfer[], transactionReceipt?: TransactionReceipt) {
    transfers.forEach((transfer) => {
      transfer.isInternal = isInternalTransaction(transfer, transactionReceipt);
    });
  }
}
