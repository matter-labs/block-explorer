import { Block, Log } from "ethers";
import { mock } from "jest-mock-extended";
import { BlockchainService } from "../../../blockchain/blockchain.service";
import { TransferType } from "../../transfer.service";
import { TokenType } from "../../../token/token.service";
import { nativeTokenVaultBridgeBurnHandler } from "./nativeTokenVault.handler";
import { BASE_TOKEN_ADDRESS, ETH_L1_ADDRESS } from "../../../constants";

const L1_CHAIN_ID = BigInt(11155111);
const ASSET_ID = "0x6337a96bd2cd359fa0bae3bbedfca736753213c95037ae158c5fa7c048ae2112";
const TOKEN_ADDRESS = "0x3a36e472e2b4b40c8a3c1cbbd4cd1e3f7b2a3f5d";

describe("nativeTokenVaultBridgeBurnHandler", () => {
  let log: Log;
  let blockDetails: Block;
  let blockchainService: ReturnType<typeof mock<BlockchainService>>;

  // A v0.33 withdrawal to Sepolia (chain id 0xaa36a7), with a receiver different from the sender.
  const bridgeBurnLog = (chainIdTopic = "0x0000000000000000000000000000000000000000000000000000000000aa36a7") =>
    mock<Log>({
      transactionIndex: 3,
      blockNumber: 765219,
      transactionHash: "0x13c92fe1e6d1a06b0d78cb03fcb1271cfe916dd783040cfc7f8dc58b64e0ed64",
      address: "0x0000000000000000000000000000000000010004",
      topics: [
        "0x1cd02155ad1064c60598a8bd0e4e795d7e7d0a0f3c38aad04d261f1297fb2545",
        chainIdTopic,
        ASSET_ID,
        "0x00000000000000000000000096259f7f4d46164be3a532f5a1f9069a5ad496e3",
      ],
      data: "0x000000000000000000000000d206eaf6819007535e893410cfa01885ce40e99a0000000000000000000000000000000000000000000000000429d069189e0000",
      index: 1,
      blockHash: "0xe5f3c9481cc48487f0f8bc2b61afadb9bb3a475ef8d03ab696a021fc8fd08d81",
    });

  beforeEach(() => {
    log = bridgeBurnLog();
    blockDetails = mock<Block>({ timestamp: new Date().getTime() / 1000 });
    blockchainService = mock<BlockchainService>();
    blockchainService.getL1ChainId.mockResolvedValue(L1_CHAIN_ID);
    blockchainService.getTokenAddressByAssetId.mockResolvedValue(BASE_TOKEN_ADDRESS);
  });

  describe("matches", () => {
    it("returns true if the log is emitted by the native token vault", () => {
      expect(nativeTokenVaultBridgeBurnHandler.matches(log, null)).toBe(true);
    });

    it("returns false if the log is emitted by another contract", () => {
      log = mock<Log>({ ...log, address: "0x0000000000000000000000000000000000010005" });
      expect(nativeTokenVaultBridgeBurnHandler.matches(log, null)).toBe(false);
    });
  });

  describe("extract", () => {
    it("returns null when the log cannot be parsed", async () => {
      log = mock<Log>({ ...log, data: "0x", topics: [] });
      expect(await nativeTokenVaultBridgeBurnHandler.extract(log, blockchainService, blockDetails)).toBeNull();
    });

    it("returns null when the burn is sent to a chain other than L1", async () => {
      log = bridgeBurnLog("0x000000000000000000000000000000000000000000000000000000000000012c");
      expect(await nativeTokenVaultBridgeBurnHandler.extract(log, blockchainService, blockDetails)).toBeNull();
      expect(blockchainService.getTokenAddressByAssetId).not.toHaveBeenCalled();
    });

    it("extracts a base token withdrawal to L1", async () => {
      const result = await nativeTokenVaultBridgeBurnHandler.extract(log, blockchainService, blockDetails);
      expect(blockchainService.getTokenAddressByAssetId).toHaveBeenCalledWith(ASSET_ID);
      expect(result).toEqual({
        from: "0x96259f7f4d46164be3a532f5a1f9069a5ad496e3",
        to: "0xd206eaf6819007535e893410cfa01885ce40e99a",
        transactionHash: "0x13c92fe1e6d1a06b0d78cb03fcb1271cfe916dd783040cfc7f8dc58b64e0ed64",
        blockNumber: 765219,
        amount: BigInt("0x429d069189e0000"),
        tokenAddress: BASE_TOKEN_ADDRESS,
        type: TransferType.Withdrawal,
        tokenType: TokenType.BaseToken,
        isFeeOrRefund: false,
        logIndex: 1,
        transactionIndex: 3,
        timestamp: new Date(blockDetails.timestamp * 1000),
      });
    });

    it("maps the L1 ETH address to the base token", async () => {
      blockchainService.getTokenAddressByAssetId.mockResolvedValue(ETH_L1_ADDRESS);
      const result = await nativeTokenVaultBridgeBurnHandler.extract(log, blockchainService, blockDetails);
      expect(result.tokenAddress).toBe(BASE_TOKEN_ADDRESS);
      expect(result.tokenType).toBe(TokenType.BaseToken);
    });

    it("extracts an ERC20 withdrawal with a lower cased token address", async () => {
      blockchainService.getTokenAddressByAssetId.mockResolvedValue(TOKEN_ADDRESS.toUpperCase().replace("0X", "0x"));
      const result = await nativeTokenVaultBridgeBurnHandler.extract(log, blockchainService, blockDetails);
      expect(result.tokenAddress).toBe(TOKEN_ADDRESS);
      expect(result.tokenType).toBe(TokenType.ERC20);
    });
  });
});
