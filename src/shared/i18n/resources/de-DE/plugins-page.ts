import { zh_cn_plugins_page } from "../zh-CN/plugins-page";
import type { LocaleMessageSchema } from "../../types";

export const de_de_plugins_page = {
  title: "Format-Plugins",
  description:
    "Plugins laufen in einem separaten Prozess und greifen nur über eine kontrollierte Schnittstelle auf Dateien zu. Aktiviere nur vertrauenswürdige Drittanbieter-Plugins.",
  action: {
    enable: "Aktivieren",
    disable: "Deaktivieren",
    reload: "Aktualisieren",
    open_folder: "Plugin-Ordner öffnen",
  },
  builtin: "Integriert",
  third_party: "Drittanbieter",
  enabled: "Aktiv",
  disabled: "Inaktiv",
  empty: "Keine Plugins gefunden.",
  unavailable: "Der Plugin-Host ist nicht verfügbar. Führe zuerst build:plugins aus.",
  diagnostics: "Nicht geladene Plugins",
  confirm_enable:
    "Drittanbieter-Plugin {NAME} aktivieren? Plugins können Code in einem isolierten Prozess ausführen und auf das Netzwerk zugreifen.",
  feedback: {
    enabled: "Plugin aktiviert",
    disabled: "Plugin deaktiviert",
    opened: "Plugin-Ordner geöffnet",
  },
} satisfies LocaleMessageSchema<typeof zh_cn_plugins_page>;
