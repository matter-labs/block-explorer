import { computed } from "vue";

import { afterEach, describe, expect, it, vi } from "vitest";

let location = {
  origin: "https://zkscan2.io",
  search: "",
};

vi.mock("@/utils/helpers", () => ({
  getWindowLocation: () => location,
}));

import { TESTNET_BETA_NETWORK, TESTNET_NETWORK } from "../mocks";

import * as useContext from "@/composables/useContext";
import * as useEnvironmentConfig from "@/composables/useEnvironmentConfig";
import { DEFAULT_NETWORK } from "@/composables/useRuntimeConfig";

describe("useContext:", () => {
  describe("correctly indentifies network:", () => {
    afterEach(() => {
      location = {
        origin: "",
        search: "",
      };
    });

    describe("networks:", () => {
      it("returns environment networks", () => {
        const mockEnvironmentConfig = vi.spyOn(useEnvironmentConfig, "default").mockReturnValue({
          networks: computed(() => [TESTNET_NETWORK, TESTNET_BETA_NETWORK]),
          baseTokenAddress: computed(() => "0x000000000000000000000000000000000000800A"),
        });
        const context = useContext.default();
        expect(context.networks.value).toEqual([TESTNET_NETWORK, TESTNET_BETA_NETWORK]);
        mockEnvironmentConfig.mockRestore();
      });

      it("uses the default icon for networks configured without one", () => {
        const networkWithoutIcon = { ...TESTNET_NETWORK, icon: undefined as unknown as string };
        const networkWithIcon = { ...TESTNET_BETA_NETWORK, icon: "/images/custom-icon.svg" };
        const mockEnvironmentConfig = vi.spyOn(useEnvironmentConfig, "default").mockReturnValue({
          networks: computed(() => [networkWithoutIcon, networkWithIcon]),
          baseTokenAddress: computed(() => "0x000000000000000000000000000000000000800A"),
        });
        const context = useContext.default();
        expect(context.networks.value[0].icon).toBe("/images/icons/zksync-arrows.svg");
        expect(context.networks.value[1].icon).toBe("/images/custom-icon.svg");
        mockEnvironmentConfig.mockRestore();
      });

      it("returns list with default network when environmentConfig is not available", () => {
        const context = useContext.default();
        expect(context.networks.value).toEqual([DEFAULT_NETWORK]);
      });
    });

    describe("identifyNetwork:", () => {
      it("sets default network", () => {
        const context = useContext.default();
        context.identifyNetwork();
        expect(context.currentNetwork.value).toEqual(DEFAULT_NETWORK);
      });
      it("sets network by query param", () => {
        location.search = "?network=" + TESTNET_BETA_NETWORK.name;

        const mockEnvironmentConfig = vi.spyOn(useEnvironmentConfig, "default").mockReturnValue({
          networks: computed(() => [TESTNET_NETWORK, TESTNET_BETA_NETWORK]),
          baseTokenAddress: computed(() => "0x000000000000000000000000000000000000800A"),
        });
        const context = useContext.default();
        context.identifyNetwork();
        expect(context.currentNetwork.value).toEqual(TESTNET_BETA_NETWORK);
        mockEnvironmentConfig.mockRestore();
      });
      it("sets network by hostname", () => {
        location.origin = TESTNET_BETA_NETWORK.hostnames[0];

        const mockEnvironmentConfig = vi.spyOn(useEnvironmentConfig, "default").mockReturnValue({
          networks: computed(() => [TESTNET_NETWORK, TESTNET_BETA_NETWORK]),
          baseTokenAddress: computed(() => "0x000000000000000000000000000000000000800A"),
        });
        const context = useContext.default();
        context.identifyNetwork();
        expect(context.currentNetwork.value).toEqual(TESTNET_BETA_NETWORK);
        mockEnvironmentConfig.mockRestore();
      });
      it("sets network by sessionStorage", () => {
        const mockStorage = vi.spyOn(Storage.prototype, "getItem");
        Storage.prototype.getItem = vi.fn(() => TESTNET_BETA_NETWORK.name);

        const mockEnvironmentConfig = vi.spyOn(useEnvironmentConfig, "default").mockReturnValue({
          networks: computed(() => [TESTNET_NETWORK, TESTNET_BETA_NETWORK]),
          baseTokenAddress: computed(() => "0x000000000000000000000000000000000000800A"),
        });
        const context = useContext.default();
        context.identifyNetwork();
        expect(context.currentNetwork.value).toEqual(TESTNET_BETA_NETWORK);
        mockStorage.mockRestore();
        mockEnvironmentConfig.mockRestore();
      });
    });
  });
});
