import { ref } from "vue";

import { beforeEach, describe, expect, it, vi } from "vitest";

import useCanVerifyContracts from "@/composables/useCanVerifyContracts";

import type { Context, UserContext } from "@/composables/useContext";

const appEnvironment = ref("default");
vi.mock("@/composables/useRuntimeConfig", () => ({
  default: () => ({ appEnvironment: appEnvironment.value }),
}));

// Each test passes its own context.
vi.mock("@/composables/useContext", () => ({ default: () => ({}) }));

const contextWith = (user: UserContext) => ({ user: ref(user) } as unknown as Context);

const loggedInUser = (hasFullWriteAccess: boolean): UserContext => ({
  loggedIn: true,
  address: "0x1",
  wallets: ["0x1"],
  hasFullReadAccess: true,
  hasAdminRead: false,
  hasFullWriteAccess,
});

describe("useCanVerifyContracts", () => {
  beforeEach(() => {
    appEnvironment.value = "default";
  });

  it("lets anyone verify contracts outside of Prividium", () => {
    expect(useCanVerifyContracts(contextWith({ loggedIn: false })).value).toBe(true);
  });

  describe("in Prividium", () => {
    beforeEach(() => {
      appEnvironment.value = "prividium";
    });

    it("lets users with full write access verify contracts", () => {
      expect(useCanVerifyContracts(contextWith(loggedInUser(true))).value).toBe(true);
    });

    it("doesn't let users without full write access verify contracts", () => {
      expect(useCanVerifyContracts(contextWith(loggedInUser(false))).value).toBe(false);
    });

    it("doesn't let users who are not logged in verify contracts", () => {
      expect(useCanVerifyContracts(contextWith({ loggedIn: false })).value).toBe(false);
    });
  });
});
