import { type Log, type Block } from "ethers";
import { BlockchainService } from "../../../blockchain/blockchain.service";
import { Transfer } from "../../interfaces/transfer.interface";
import { ExtractTransferHandler } from "../../interfaces/extractTransferHandler.interface";
import { TransferType } from "../../transfer.service";
import { TokenType } from "../../../token/token.service";
import { unixTimeToDate } from "../../../utils/date";
import parseLog from "../../../utils/parseLog";
import { isBaseToken } from "../../../utils/token";
import {
  BASE_TOKEN_ADDRESS,
  CONTRACT_INTERFACES,
  ETH_L1_ADDRESS,
  L2_NATIVE_TOKEN_VAULT_ADDRESS,
} from "../../../constants";

// BridgeBurn is also emitted for transfers to other L2 chains, so only burns sent to L1 are withdrawals.
export const nativeTokenVaultBridgeBurnHandler: ExtractTransferHandler = {
  matches: (log: Log): boolean => log.address.toLowerCase() === L2_NATIVE_TOKEN_VAULT_ADDRESS,
  extract: async (log: Log, blockchainService: BlockchainService, block: Block): Promise<Transfer> => {
    const parsedLog = parseLog(CONTRACT_INTERFACES.L2_NATIVE_TOKEN_VAULT, log);
    if (!parsedLog) {
      return null;
    }
    if (parsedLog.args.chainId !== (await blockchainService.getL1ChainId())) {
      return null;
    }

    let tokenAddress = (await blockchainService.getTokenAddressByAssetId(parsedLog.args.assetId)).toLowerCase();
    if (tokenAddress === ETH_L1_ADDRESS) {
      tokenAddress = BASE_TOKEN_ADDRESS;
    }

    return {
      from: parsedLog.args.sender.toLowerCase(),
      to: parsedLog.args.receiver.toLowerCase(),
      transactionHash: log.transactionHash,
      blockNumber: log.blockNumber,
      amount: parsedLog.args.amount,
      tokenAddress,
      type: TransferType.Withdrawal,
      tokenType: isBaseToken(tokenAddress) ? TokenType.BaseToken : TokenType.ERC20,
      isFeeOrRefund: false,
      logIndex: log.index,
      transactionIndex: log.transactionIndex,
      timestamp: unixTimeToDate(block.timestamp),
    };
  },
};
