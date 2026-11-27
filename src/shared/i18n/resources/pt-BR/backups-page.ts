import { zh_cn_backups_page } from "../zh-CN/backups-page";
import type { LocaleMessageSchema } from "../../types";

export const pt_br_backups_page = {
  title: "Backups do projeto",
  description:
    "Os backups ficam fora do arquivo do projeto e restauram o .lg completo. Um backup de segurança é criado antes de restaurar.",
  fields: {
    directory: "Pasta de backups",
    count: "Backups",
    empty: "Nenhum backup ainda.",
    busy: "Encerre a tarefa atual antes de restaurar um backup.",
    protected: "Protegido",
    anchor: "Âncora",
  },
  action: {
    create: "Fazer backup",
    restore: "Restaurar",
  },
  reason: {
    manual: "Manual",
    scheduled: "Agendado",
    before_restore: "Antes de restaurar",
    before_project_migration: "Antes da atualização",
    before_batch_translation: "Antes da tradução em lote",
    before_agent_apply: "Antes da escrita do Agent",
    unknown: "Origem desconhecida",
  },
  confirm: {
    restore_description:
      "Substituir o projeto atual por {FILE}? O conteúdo atual será sobrescrito e um backup de segurança será criado antes.",
  },
  feedback: {
    created: "Backup criado",
    not_created: "Os backups estão desativados; nada foi criado.",
    restoring: "Restaurando o projeto…",
    restored: "Projeto restaurado e reaberto",
  },
} satisfies LocaleMessageSchema<typeof zh_cn_backups_page>;
