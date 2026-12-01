import { createI18n } from "vue-i18n";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { mount, RouterLinkStub } from "@vue/test-utils";

import SuccessScreen from "@/components/contract/verification/SuccessScreen.vue";

import enUS from "@/locales/en.json";

import type useRuntimeConfig from "@/composables/useRuntimeConfig";

const runtimeConfig = { appEnvironment: "default" };
vi.mock("@/composables/useRuntimeConfig", async () => {
  const actual = await vi.importActual<{ default: typeof useRuntimeConfig }>("@/composables/useRuntimeConfig");
  return {
    ...actual,
    default: () => ({ ...actual.default(), appEnvironment: runtimeConfig.appEnvironment }),
  };
});

describe("SuccessScreen", () => {
  const i18n = createI18n({
    locale: "en",
    allowComposition: true,
    messages: {
      en: enUS,
    },
  });
  beforeEach(() => {
    runtimeConfig.appEnvironment = "default";
  });

  const mountScreen = () =>
    mount(SuccessScreen, {
      global: {
        plugins: [i18n],
        stubs: { RouterLink: RouterLinkStub },
      },
      props: {
        contractAddress: "0x0150673c86121237ac004dbd3371c03f481e4dc3",
      },
    });

  it("tells that anyone can check the code", () => {
    expect(mountScreen().find("p").text()).toBe("Anyone on block explorer could check it’s code and interact with it");
  });

  it("tells that users with full read access can view the code in Prividium", () => {
    runtimeConfig.appEnvironment = "prividium";

    expect(mountScreen().find("p").text()).toBe("Users with full read access on block explorer can now view its code");
  });

  it("renders links correctly", () => {
    const wrapper = mount(SuccessScreen, {
      global: {
        plugins: [i18n],
        stubs: { RouterLink: RouterLinkStub },
      },
      props: {
        contractAddress: "0x0150673c86121237ac004dbd3371c03f481e4dc3",
      },
    });
    const routerArray = wrapper.findAllComponents(RouterLinkStub);

    expect(routerArray[0].props().to.name).toBe("address");
    expect(routerArray[0].props().to.params.address).toBe("0x0150673c86121237ac004DbD3371C03f481e4Dc3");
    expect(routerArray[1].props().to.name).toBe("address");
    expect(routerArray[1].props().to.params.address).toBe("0x0150673c86121237ac004DbD3371C03f481e4Dc3");
  });
});
