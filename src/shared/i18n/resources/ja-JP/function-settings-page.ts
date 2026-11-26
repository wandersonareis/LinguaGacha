import type { zh_cn_function_settings_page } from "../zh-CN/function-settings-page";
import type { LocaleMessageSchema } from "../../types";
export const ja_jp_function_settings_page = {
  title: "機能設定",
  fields: {
    preceding_lines_threshold: {
      title: "参照する前文の項目数",
      description:
        "各タスクに含める参考前文の項目数を設定します。トークン消費量が増えます。既定では無効です。",
    },
    following_lines_threshold: {
      title: "参照する後文の項目数",
      description:
        "各タスクに含める参考後文の項目数を設定します。トークン消費量が増えます。既定では無効です。",
    },
    request_timeout: {
      title: "リクエストのタイムアウト",
      description:
        "モデルの応答を待つ最長時間（秒）です。時間内に応答がない場合、タスクは失敗となります",
    },
    project_backup_interval_hours: {
      title: "ユーザーバックアップ間隔（時間）",
      description:
        "アプリを開いている間、N 時間ごとに完全な .lg をユーザーバックアップフォルダーへ保存します。最後の手段であり、自動削除はありません。アプリを閉じている間は次回起動まで待機します。",
    },
    project_backup_directory: {
      title: "ユーザーバックアップフォルダー",
      description:
        "プロジェクトごとに個別設定できます。空欄または利用不可の場合はアプリの既定値へ、既定値も空欄なら .lg と同じフォルダーを使います。完全な .lg のみをコピーし、userdata、スキル、ワークスペースは含めません。",
      choose: "フォルダーを選択",
    },
    project_snapshot_limit: {
      title: "プロジェクトの自動スナップショット数",
      description:
        "Agent の変更、スクリプト、バッチ翻訳、プロジェクト移行の前にプロジェクトのスナップショットを自動保存し、壊滅的なスクリプト誤編集から翻訳を復元できるようにします。0 で無効になります",
    },
    project_save_mode: {
      title: "プロジェクトファイルの保存先",
      description: "新しいプロジェクトを作成するときのプロジェクトファイルの保存先を設定します",
      options: {
        manual: "毎回選択",
        fixed: "固定フォルダー",
        source: "元ファイルと同じフォルダー",
      },
    },
    translation_save_mode: {
      title: "翻訳成果物の保存先",
      description:
        "現在のプロジェクトで翻訳成果物をエクスポートする場所を設定します。上書きがない場合はアプリの既定値を使います",
      choose: "フォルダーを選択",
      options: {
        manual: "毎回選択",
        fixed: "固定フォルダー",
        project: "プロジェクトファイルと同じフォルダー",
      },
    },
    output_folder_open_on_finish: {
      title: "エクスポート完了後に出力フォルダーを開く",
      description: "翻訳成果物のエクスポート成功後に出力フォルダーを自動で開きます",
    },
  },
  scope: {
    current_project: "現在のプロジェクト",
    default: "アプリの既定値",
  },
  feedback: {
    preceding_lines_threshold_invalid:
      "参照する前文の項目数は 0 から 9999999 の整数で入力してください …",
    following_lines_threshold_invalid:
      "参照する後文の項目数は 0 から 9999999 の整数で入力してください …",
    request_timeout_invalid: "タイムアウトには有効な範囲の数値を入力してください …",
    project_snapshot_limit_invalid: "自動スナップショット数は 0 から 20 の整数で入力してください …",
    project_backup_interval_hours_invalid:
      "ユーザーバックアップ間隔は 1 から 24 の整数で入力してください …",
    pick_backup_directory_failed: "バックアップフォルダーを選択できませんでした …",
    pick_directory_failed: "フォルダーを選択できませんでした。固定の保存先を選び直してください …",
    fixed_directory_unavailable:
      "フォルダーを利用できません。エクスポートはアプリの既定値またはプロジェクトフォルダーへフォールバックします …",
    backup_directory_unavailable:
      "バックアップフォルダーを利用できません。バックアップはアプリの既定値またはプロジェクトフォルダーへフォールバックします …",
  },
} satisfies LocaleMessageSchema<typeof zh_cn_function_settings_page>;
