import type { NetworkConfig, RuntimeConfig } from "@/configs";

import { checksumAddress } from "@/utils/formatters";
export const DEFAULT_NETWORK: NetworkConfig = {
  groupId: "era",
  apiUrl: "https://block-explorer-api.zksync-era-testnet.zksync.dev",
  verificationApiUrl: "https://explorer-api.zksync-era-testnet.zksync.dev",
  bridgeUrl: "https://portal.zksync.io/bridge/?network=era-testnet",
  hostnames: ["https://block-explorer.zksync-era-testnet.zksync.dev"],
  icon: "/images/icons/zksync-arrows.svg",
  l1ExplorerUrl: "https://sepolia.etherscan.io",
  l1ChainId: 11155111,
  l2ChainId: 312,
  l2NetworkName: "ZKsync Era Testnet",
  maintenance: false,
  name: "era-testnet",
  published: true,
  rpcUrl: "https://rpc.zksync-era-testnet.zksync.dev",
  baseTokenAddress: checksumAddress("0x000000000000000000000000000000000000800A"),
};

// An operator can hide a value by explicitly setting it to null or "" in the
// config. Only when the key is absent does the fallback apply.
export const resolveHideable = (configValue: string | null | undefined, fallback: string | null): string | null =>
  configValue === undefined ? fallback : configValue || null;

export default (): RuntimeConfig => {
  // eslint-disable-next-line @typescript-eslint/ban-ts-comment
  // @ts-ignore
  const runtimeConfig = window && window["##runtimeConfig"];

  const appEnvironment = runtimeConfig?.appEnvironment || import.meta.env?.VITE_APP_ENVIRONMENT || "default";

  return {
    version: import.meta.env?.VITE_VERSION || "localhost",
    sentryDSN: runtimeConfig?.sentryDSN || import.meta.env?.VITE_SENTRY_DSN,
    brandName: runtimeConfig?.brandName || import.meta.env?.VITE_BRAND_NAME || "ZKsync",
    appEnvironment,
    links: {
      discordUrl: resolveHideable(
        runtimeConfig?.links?.discordUrl,
        import.meta.env?.VITE_DISCORD_URL || "https://join.zksync.dev"
      ),
      xUrl: resolveHideable(runtimeConfig?.links?.xUrl, import.meta.env?.VITE_X_URL || "https://x.com/zksync"),
      docsUrl: resolveHideable(
        runtimeConfig?.links?.docsUrl,
        import.meta.env?.VITE_DOCS_URL || "https://docs.zksync.io"
      ),
      termsOfServiceUrl: resolveHideable(
        runtimeConfig?.links?.termsOfServiceUrl,
        import.meta.env?.VITE_TERMS_OF_SERVICE_URL || "https://zksync.io/terms"
      ),
      contactUsUrl: resolveHideable(
        runtimeConfig?.links?.contactUsUrl,
        import.meta.env?.VITE_CONTACT_US_URL || (appEnvironment === "prividium" ? null : "https://zksync.io/contact")
      ),
    },
    environmentConfig: runtimeConfig?.environmentConfig,
    theme: runtimeConfig?.theme || JSON.parse(import.meta.env?.VITE_THEME_CONFIG || "{}"),
  };
};
