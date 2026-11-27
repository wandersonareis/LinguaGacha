import { zh_cn_backups_page } from "../zh-CN/backups-page";
import type { LocaleMessageSchema } from "../../types";

export const en_us_backups_page = {
  title: "Project backups",
  description:
    "Backups live outside the project file and restore the complete .lg. A safety backup is created before restoring.",
  fields: {
    directory: "Backup folder",
    count: "Backups",
    empty: "No backups yet.",
    busy: "Finish the current task before restoring a backup.",
    protected: "Protected",
    anchor: "Anchor",
  },
  action: {
    create: "Back up now",
    restore: "Restore",
  },
  reason: {
    manual: "Manual",
    scheduled: "Scheduled",
    before_restore: "Before restore",
    before_project_migration: "Before upgrade",
    before_batch_translation: "Before batch translation",
    before_agent_apply: "Before Agent write",
    unknown: "Unknown origin",
  },
  confirm: {
    restore_description:
      "Replace the current project with {FILE}? Current content will be overwritten, and a safety backup is created first.",
  },
  feedback: {
    created: "Backup created",
    not_created: "Backups are disabled, so nothing was created.",
    restoring: "Restoring project…",
    restored: "Project restored and reopened",
  },
} satisfies LocaleMessageSchema<typeof zh_cn_backups_page>;
