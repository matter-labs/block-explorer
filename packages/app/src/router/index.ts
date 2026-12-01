import { createRouter } from "vue-router";

import { createAppHistory } from "./history";
import routes from "./routes";

import useContext from "@/composables/useContext";
import { waitForSession } from "@/composables/useLogin";
import useRuntimeConfig from "@/composables/useRuntimeConfig";

import { appBase } from "@/utils/appBase";

const router = createRouter({
  // Not import.meta.env.BASE_URL: that is Vite's `base`, which is used as the asset placeholder.
  // The router base must be the runtime app base (window.__APP_BASE__).
  history: createAppHistory(appBase),
  routes,
});

router.beforeEach(async (to) => {
  const runtimeConfig = useRuntimeConfig();
  const isPrividium = runtimeConfig.appEnvironment === "prividium";

  if (isPrividium && to.meta.requiresFullWriteAccess) {
    const { user } = useContext();
    if (!user.value.loggedIn) {
      await waitForSession();
    }
    const hasFullWriteAccess = user.value.loggedIn && user.value.hasFullWriteAccess;
    if (!hasFullWriteAccess) {
      return { name: "not-authorized" };
    }
  }
});

export default router;
