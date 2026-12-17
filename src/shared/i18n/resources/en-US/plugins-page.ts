import { zh_cn_plugins_page } from "../zh-CN/plugins-page";
import type { LocaleMessageSchema } from "../../types";

export const en_us_plugins_page = {
  title: "Format plugins",
  description:
    "Plugins run in a separate process and only access files through a controlled interface. Only enable third-party plugins you trust.",
  action: {
    enable: "Enable",
    disable: "Disable",
    reload: "Refresh",
    open_folder: "Open plugin folder",
  },
  builtin: "Built-in",
  third_party: "Third-party",
  enabled: "Enabled",
  disabled: "Disabled",
  empty: "No plugins found.",
  unavailable: "Plugin host is unavailable. Run build:plugins first.",
  diagnostics: "Plugins not loaded",
  confirm_enable:
    "Enable third-party plugin {NAME}? Plugins can run code in an isolated process and access the network.",
  feedback: {
    enabled: "Plugin enabled",
    disabled: "Plugin disabled",
    opened: "Plugin folder opened",
  },
} satisfies LocaleMessageSchema<typeof zh_cn_plugins_page>;
