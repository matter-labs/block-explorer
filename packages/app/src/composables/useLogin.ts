import { reactive, type ToRefs, toRefs } from "vue";
import { useRouter } from "vue-router";

import { FetchError } from "ohmyfetch";

import defaultLogger from "./../utils/logger";
import { FetchInstance } from "./useFetchInstance";

import type { Context } from "./useContext";

import { PrividiumAuth } from "@/lib/prividium-auth";
import { resolveBase } from "@/utils/appBase";

type LoginState = {
  isLoginPending: boolean;
};

type UseLogin = ToRefs<LoginState> & {
  login: (redirectPath?: string) => Promise<void>;
  logout: (options?: { redirectToLogin?: boolean }) => Promise<void>;
  initializeLogin: () => Promise<void>;
  handlePrividiumCallback: () => Promise<{ redirect: string | null }>;
  switchWallet: (address: string) => Promise<void>;
};

const state = reactive<LoginState>({
  isLoginPending: false,
});

const isAuthFailure = (err: unknown) =>
  err instanceof FetchError && (err.response?.status === 401 || err.response?.status === 403);

let prividiumAuth: PrividiumAuth | null = null;

// Settles once the app knows whether the user is logged in, so route guards don't take a session that is
// still loading for a logged out user, e.g. when a protected page is opened directly.
let markSessionLoaded: () => void;
const sessionLoaded = new Promise<void>((resolve) => (markSessionLoaded = resolve));
export const waitForSession = () => sessionLoaded;

export default (context: Context, _logger = defaultLogger): UseLogin => {
  const router = useRouter();

  const getPrividiumAuth = () => {
    if (!context.currentNetwork.value.prividium) {
      throw new Error("Prividium authentication is not configured for this network");
    }

    if (!prividiumAuth) {
      prividiumAuth = new PrividiumAuth({
        clientId: "block-explorer",
        redirectUri: new URL(resolveBase("/auth/callback"), window.location.origin).toString(),
        userPanelUrl: context.currentNetwork.value.userPanelUrl!,
      });
    }

    return prividiumAuth;
  };

  const initializeLogin = async () => {
    try {
      await loadSession();
    } finally {
      markSessionLoaded();
    }
  };

  const loadSession = async () => {
    try {
      const response = await FetchInstance.api(context)<{
        address: string | null;
        wallets: string[];
        hasFullReadAccess: boolean;
        hasAdminRead: boolean;
        hasFullWriteAccess: boolean;
      }>("/auth/me");
      context.user.value = {
        address: response.address,
        wallets: response.wallets,
        hasFullReadAccess: response.hasFullReadAccess,
        hasAdminRead: response.hasAdminRead,
        hasFullWriteAccess: response.hasFullWriteAccess ?? false,
        loggedIn: true,
      };
    } catch (err) {
      _logger.error("Failed to initialize login:", err);
      if (!isAuthFailure(err)) {
        // A transient API failure keeps the cookie, so a reload restores the session once the API is back.
        context.user.value = { loggedIn: false };
        return;
      }
      // Skip the login redirect so the App.vue guard can preserve any ?redirect= query.
      await logout({ redirectToLogin: false });
    }
  };

  const login = async (redirectPath?: string) => {
    try {
      state.isLoginPending = true;
      const auth = getPrividiumAuth();
      auth.login(redirectPath);
    } catch (error) {
      _logger.error("Prividium login failed:", error);
      throw error;
    } finally {
      state.isLoginPending = false;
    }
  };

  const handlePrividiumCallback = async (): Promise<{ redirect: string | null }> => {
    try {
      state.isLoginPending = true;
      const auth = getPrividiumAuth();
      const result = auth.handleCallback();

      if (result && result.token) {
        // Exchange JWT for cookie session
        const response = await FetchInstance.api(context)<{
          address: string | null;
          wallets: string[];
          hasFullReadAccess: boolean;
          hasAdminRead: boolean;
          hasFullWriteAccess: boolean;
        }>("/auth/login", {
          method: "POST",
          body: { token: result.token },
        });
        context.user.value = {
          address: response.address,
          wallets: response.wallets,
          hasFullReadAccess: response.hasFullReadAccess,
          hasAdminRead: response.hasAdminRead,
          hasFullWriteAccess: response.hasFullWriteAccess ?? false,
          loggedIn: true,
        };
      }

      return { redirect: result?.redirect ?? null };
    } catch (err) {
      _logger.error("Prividium callback failed:", err);
      throw err;
    } finally {
      state.isLoginPending = false;
      // The callback route skips initializeLogin, the session is known once the token is exchanged.
      markSessionLoaded();
    }
  };

  const switchWallet = async (address: string) => {
    try {
      const response = await FetchInstance.api(context)<{ address: string }>("/auth/switch-wallet", {
        method: "POST",
        body: { address },
      });

      // Update the user context with the new address, keeping the wallets array
      if (context.user.value.loggedIn) {
        context.user.value = {
          ...context.user.value,
          address: response.address,
        };
      }
    } catch (error) {
      _logger.error("Wallet switch failed:", error);
      throw error;
    }
  };

  const logout = async ({ redirectToLogin = true }: { redirectToLogin?: boolean } = {}) => {
    try {
      await FetchInstance.api(context)("/auth/logout", {
        method: "POST",
      });
    } catch (error) {
      _logger.error("Logout failed:", error);
    }
    context.user.value = { loggedIn: false };
    if (redirectToLogin) {
      router.push("/login");
    }
  };

  return {
    ...toRefs(state),
    login,
    logout,
    initializeLogin,
    handlePrividiumCallback,
    switchWallet,
  };
};
