import { computed } from "vue";

import useContext from "@/composables/useContext";
import useRuntimeConfig from "@/composables/useRuntimeConfig";

// In Prividium only users with full write access can verify contracts, the same check as the API's.
export default (context = useContext()) => {
  const runtimeConfig = useRuntimeConfig();
  return computed(
    () =>
      runtimeConfig.appEnvironment !== "prividium" ||
      (context.user.value.loggedIn && context.user.value.hasFullWriteAccess)
  );
};
