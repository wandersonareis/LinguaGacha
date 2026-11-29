import { zh_cn_plugins_page } from "../zh-CN/plugins-page";
import type { LocaleMessageSchema } from "../../types";

export const pt_br_plugins_page = {
  title: "Plugins de formato",
  description:
    "Plugins rodam em processo separado e só acessam arquivos por uma interface controlada. Habilite apenas plugins de terceiros confiáveis.",
  action: {
    enable: "Habilitar",
    disable: "Desabilitar",
    reload: "Atualizar",
    open_folder: "Abrir pasta de plugins",
  },
  builtin: "Integrado",
  third_party: "Terceiro",
  enabled: "Habilitado",
  disabled: "Desabilitado",
  empty: "Nenhum plugin encontrado.",
  unavailable: "O host de plugins não está disponível. Execute build:plugins primeiro.",
  diagnostics: "Plugins não carregados",
  confirm_enable:
    "Habilitar o plugin de terceiro {NAME}? Plugins podem executar código em processo isolado e acessar a rede.",
  feedback: {
    enabled: "Plugin habilitado",
    disabled: "Plugin desabilitado",
    opened: "Pasta de plugins aberta",
  },
} satisfies LocaleMessageSchema<typeof zh_cn_plugins_page>;
