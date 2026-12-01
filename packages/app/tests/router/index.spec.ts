import { ref } from "vue";

import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { UserContext } from "@/composables/useContext";
import type { Router } from "vue-router";

const mockAppEnvironment = vi.fn(() => "default");
const mockUser = ref<UserContext>({ loggedIn: false });
const session = { loaded: Promise.resolve() };

vi.mock("@/composables/useRuntimeConfig", () => ({
  default: () => ({
    appEnvironment: mockAppEnvironment(),
  }),
}));

vi.mock("@/composables/useContext", () => ({
  default: () => ({
    user: mockUser,
  }),
}));

vi.mock("@/composables/useLogin", () => ({
  waitForSession: () => session.loaded,
}));

// The guard is under test, not the views.
vi.mock("@/views/HomeView.vue", () => ({ default: { template: "<div />" } }));
vi.mock("@/views/LoginView.vue", () => ({ default: { template: "<div />" } }));
vi.mock("@/views/AuthCallbackView.vue", () => ({ default: { template: "<div />" } }));
vi.mock("@/views/NotAuthorizedView.vue", () => ({ default: { template: "<div />" } }));
vi.mock("@/views/ContractVerificationView.vue", () => ({ default: { template: "<div />" } }));
vi.mock("@/views/BlocksView.vue", () => ({ default: { template: "<div />" } }));

const userWith = (permissions: { hasFullReadAccess: boolean; hasFullWriteAccess: boolean }): UserContext => ({
  loggedIn: true,
  address: "0x123",
  wallets: ["0x123"],
  hasAdminRead: false,
  ...permissions,
});

describe("router", () => {
  let router: Router;

  beforeAll(async () => {
    // Imported after the mocks are set up: the routes use them when the module loads.
    router = (await import("@/router")).default;
  });

  beforeEach(async () => {
    mockAppEnvironment.mockReturnValue("default");
    mockUser.value = { loggedIn: false };
    session.loaded = Promise.resolve();
    await router.push("/");
  });

  describe("in non-prividium mode", () => {
    it("opens contract verification without a session", async () => {
      await router.push("/contracts/verify");
      expect(router.currentRoute.value.name).toBe("contract-verification");
    });
  });

  describe("in prividium mode", () => {
    beforeEach(() => {
      mockAppEnvironment.mockReturnValue("prividium");
    });

    it("redirects users who are not logged in from contract verification to not-authorized", async () => {
      await router.push("/contracts/verify");
      expect(router.currentRoute.value.name).toBe("not-authorized");
    });

    it("redirects users with full read access only from contract verification to not-authorized", async () => {
      mockUser.value = userWith({ hasFullReadAccess: true, hasFullWriteAccess: false });

      await router.push("/contracts/verify");
      expect(router.currentRoute.value.name).toBe("not-authorized");
    });

    it("opens contract verification for users with full write access", async () => {
      mockUser.value = userWith({ hasFullReadAccess: true, hasFullWriteAccess: true });

      await router.push("/contracts/verify");
      expect(router.currentRoute.value.name).toBe("contract-verification");
    });

    it("waits for the session to load when contract verification is opened directly", async () => {
      let loadSession: () => void = () => undefined;
      session.loaded = new Promise((resolve) => (loadSession = resolve));

      const navigation = router.push("/contracts/verify");
      // Let the guard run before the session arrives.
      await new Promise((resolve) => setTimeout(resolve));
      mockUser.value = userWith({ hasFullReadAccess: true, hasFullWriteAccess: true });
      loadSession();
      await navigation;

      expect(router.currentRoute.value.name).toBe("contract-verification");
    });

    it("opens routes that need no permissions without a session", async () => {
      await router.push("/blocks/");
      expect(router.currentRoute.value.name).toBe("blocks");
    });
  });
});
