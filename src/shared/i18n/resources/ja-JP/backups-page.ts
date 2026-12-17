import { zh_cn_backups_page } from "../zh-CN/backups-page";
import type { LocaleMessageSchema } from "../../types";

export const ja_jp_backups_page = {
  title: "プロジェクトのバックアップ",
  description:
    "バックアップはプロジェクトファイルの外に保存され、.lg 全体を復元します。復元前に安全バックアップを自動作成します。",
  fields: {
    directory: "バックアップ先",
    count: "バックアップ数",
    empty: "バックアップはまだありません。",
    busy: "現在のタスクが終了してからバックアップを復元してください。",
    protected: "保護",
    anchor: "アンカー",
  },
  action: {
    create: "今すぐバックアップ",
    restore: "復元",
  },
  reason: {
    manual: "手動",
    scheduled: "定期",
    before_restore: "復元前",
    before_project_migration: "アップグレード前",
    before_batch_translation: "一括翻訳前",
    before_agent_apply: "Agent 書き込み前",
    unknown: "不明な由来",
  },
  confirm: {
    restore_description:
      "現在のプロジェクトを {FILE} で置き換えますか？現在の内容は上書きされ、復元前に安全バックアップが作成されます。",
  },
  feedback: {
    created: "バックアップを作成しました",
    not_created: "バックアップは無効のため、作成されませんでした。",
    restoring: "プロジェクトを復元しています…",
    restored: "プロジェクトを復元して再オープンしました",
  },
} satisfies LocaleMessageSchema<typeof zh_cn_backups_page>;
