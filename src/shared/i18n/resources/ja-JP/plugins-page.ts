import { zh_cn_plugins_page } from "../zh-CN/plugins-page";
import type { LocaleMessageSchema } from "../../types";

export const ja_jp_plugins_page = {
  title: "フォーマットプラグイン",
  description:
    "プラグインは別プロセスで実行され、管理されたインターフェース経由でのみファイルにアクセスします。信頼できる第三者プラグインのみ有効にしてください。",
  action: {
    enable: "有効化",
    disable: "無効化",
    reload: "更新",
    open_folder: "プラグインフォルダーを開く",
  },
  builtin: "内蔵",
  third_party: "第三者",
  enabled: "有効",
  disabled: "無効",
  empty: "プラグインが見つかりません。",
  unavailable: "プラグインホストを利用できません。先に build:plugins を実行してください。",
  diagnostics: "読み込まれていないプラグイン",
  confirm_enable:
    "第三者プラグイン {NAME} を有効にしますか？プラグインは分離プロセスでコードを実行し、ネットワークにアクセスできます。",
  feedback: {
    enabled: "プラグインを有効にしました",
    disabled: "プラグインを無効にしました",
    opened: "プラグインフォルダーを開きました",
  },
} satisfies LocaleMessageSchema<typeof zh_cn_plugins_page>;
