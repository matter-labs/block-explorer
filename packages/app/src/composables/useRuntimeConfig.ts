import type { NetworkConfig, RuntimeConfig } from "@/configs";

import { checksumAddress } from "@/utils/formatters";
export const DEFAULT_NETWORK: NetworkConfig = {
  groupId: "era",
  isZKsyncOS: false,
  apiUrl: "https://block-explorer-api.zksync-era-testnet.zksync.dev",
  verificationApiUrl: "https://explorer-api.zksync-era-testnet.zksync.dev",
  bridgeUrl: "https://portal.zksync.io/bridge/?network=era-testnet",
  hostnames: ["https://block-explorer.zksync-era-testnet.zksync.dev"],
  icon: "/images/icons/zksync-arrows.svg",
  l1ExplorerUrl: "https://sepolia.etherscan.io",
  l2ChainId: 312,
  l2NetworkName: "ZKsync Era Testnet",
  maintenance: false,
  name: "sepolia",
  published: true,
  rpcUrl: "https://rpc.zksync-era-testnet.zksync.dev",
  baseTokenAddress: checksumAddress("0x000000000000000000000000000000000000800A"),
};

export default (): RuntimeConfig => {
  // eslint-disable-next-line @typescript-eslint/ban-ts-comment
  // @ts-ignore
  const runtimeConfig = window && window["##runtimeConfig"];

  return {
    version: import.meta.env?.VITE_VERSION || "localhost",
    sentryDSN: runtimeConfig?.sentryDSN || import.meta.env?.VITE_SENTRY_DSN,
    appEnvironment: runtimeConfig?.appEnvironment || import.meta.env?.VITE_APP_ENVIRONMENT || "default",
    environmentConfig: runtimeConfig?.environmentConfig,
    discordUrl: runtimeConfig?.discordUrl || import.meta.env?.VITE_DISCORD_URL,
  };
};
