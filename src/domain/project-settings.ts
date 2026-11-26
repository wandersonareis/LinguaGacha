import { AppError } from "../shared/error/app-error";
import { is_json_record, read_json_boolean, read_json_record, type JsonValue } from "./json";
import {
  normalize_source_language_code,
  normalize_target_language_code,
  type ConfiguredSourceLanguageCode,
  type TargetLanguageCode,
} from "./language";
import {
  DEFAULT_SETTING,
  is_translation_save_mode,
  normalize_setting_snapshot,
  type SettingSnapshot,
  type TranslationSaveMode,
} from "./setting";

/** 项目语言保存在 `.lg` meta 中，项目是这两个字段的唯一事实来源。 */
export type ProjectLanguageSettings = Readonly<{
  source_language: ConfiguredSourceLanguageCode; // 允许 `ALL`，表示关闭源语言预过滤。
  target_language: TargetLanguageCode;
}>;
export type ProjectLanguageKey = keyof ProjectLanguageSettings;

export const DEFAULT_PROJECT_LANGUAGE_SETTINGS: ProjectLanguageSettings = Object.freeze({
  source_language: "JA",
  target_language: "ZH",
});

/** `.lg` meta 的工程级存储设置；空值表示未覆盖应用默认。 */
export type ProjectStorageSettings = Readonly<{
  translation_save_mode: TranslationSaveMode | null;
  translation_fixed_path: string;
  project_backup_directory: string;
}>;

/** 存储设置与语言设置共享 meta 命名空间，但不参与语言补丁。 */
type MutableProjectStoragePatch = {
  -readonly [K in keyof ProjectStorageSettings]?: ProjectStorageSettings[K];
};

/** 两个开关属于应用设置；项目 meta 只记录最近一次预过滤采用的值。 */
export const APP_PREFILTER_SETTING_KEYS = [
  "mtool_optimizer_enable",
  "skip_duplicate_source_text_enable",
] as const;
export type AppPrefilterSettingKey = (typeof APP_PREFILTER_SETTING_KEYS)[number];
export type AppPrefilterSettings = Readonly<Pick<SettingSnapshot, AppPrefilterSettingKey>>;

/** 预过滤计算输入，由项目语言和应用开关组合而成。 */
export type ProjectSettingsSnapshot = ProjectLanguageSettings & AppPrefilterSettings;

/** 单次执行使用的设置快照，组合值只属于本次执行。 */
export type ProjectExecutionSettings = SettingSnapshot & ProjectLanguageSettings;

/** 历史项目逐字段兜底：meta 优先，源语言再读旧 `prefilter_config`，最后使用默认值。 */
export function read_project_language_settings(meta: unknown): ProjectLanguageSettings {
  const record = read_json_record(meta);
  const prefilter_config = read_json_record(record["prefilter_config"]);
  return {
    source_language:
      normalize_source_language_code(read_text(record["source_language"])) ??
      normalize_source_language_code(read_text(prefilter_config["source_language"])) ??
      DEFAULT_PROJECT_LANGUAGE_SETTINGS.source_language,
    target_language:
      normalize_target_language_code(read_text(record["target_language"])) ??
      DEFAULT_PROJECT_LANGUAGE_SETTINGS.target_language,
  };
}

/** 读取项目记录的预过滤开关，meta 优先，缺失时回退旧 `prefilter_config` 与应用默认值。 */
export function read_project_prefilter_settings(meta: unknown): AppPrefilterSettings {
  const record = read_json_record(meta);
  const prefilter_config = read_json_record(record["prefilter_config"]);
  return {
    mtool_optimizer_enable: read_json_boolean(
      record["mtool_optimizer_enable"],
      read_json_boolean(
        prefilter_config["mtool_optimizer_enable"],
        DEFAULT_SETTING.mtool_optimizer_enable,
      ),
    ),
    skip_duplicate_source_text_enable: read_json_boolean(
      record["skip_duplicate_source_text_enable"],
      read_json_boolean(
        prefilter_config["skip_duplicate_source_text_enable"],
        DEFAULT_SETTING.skip_duplicate_source_text_enable,
      ),
    ),
  };
}

/** 从应用设置读取当前预过滤开关。 */
export function read_app_prefilter_settings(setting: unknown): AppPrefilterSettings {
  const snapshot = normalize_setting_snapshot(setting);
  return {
    mtool_optimizer_enable: snapshot.mtool_optimizer_enable,
    skip_duplicate_source_text_enable: snapshot.skip_duplicate_source_text_enable,
  };
}

/** 读取工程级存储设置；缺失或损坏的值按未覆盖处理。 */
export function read_project_storage_settings(meta: unknown): ProjectStorageSettings {
  const record = read_json_record(meta);
  return {
    translation_save_mode: is_translation_save_mode(record["translation_save_mode"])
      ? record["translation_save_mode"]
      : null,
    translation_fixed_path: read_text(record["translation_fixed_path"]).trim(),
    project_backup_directory: read_text(record["project_backup_directory"]).trim(),
  };
}

/** 工程设置请求同时接纳语言与存储字段，未知字段直接拒绝。 */
export type ProjectSettingsPatch = Readonly<{
  languages: Partial<ProjectLanguageSettings>;
  storage: Partial<ProjectStorageSettings>;
}>;

export function parse_project_settings_patch(value: unknown): ProjectSettingsPatch {
  if (!is_json_record(value)) throw new AppError("request.validation_failed");
  const languages: { -readonly [K in ProjectLanguageKey]?: ProjectLanguageSettings[K] } = {};
  const storage: MutableProjectStoragePatch = {};
  for (const [key, raw] of Object.entries(value)) {
    if (key === "source_language" || key === "target_language") {
      const code =
        typeof raw !== "string"
          ? null
          : key === "source_language"
            ? normalize_source_language_code(raw)
            : normalize_target_language_code(raw);
      if (code === null) {
        throw new AppError("request.validation_failed", { public_details: { field: key } });
      }
      Object.assign(languages, { [key]: code });
      continue;
    }
    if (key === "translation_save_mode") {
      if (!is_translation_save_mode(raw)) {
        throw new AppError("request.validation_failed", { public_details: { field: key } });
      }
      storage.translation_save_mode = raw;
      continue;
    }
    if (key === "translation_fixed_path" || key === "project_backup_directory") {
      if (typeof raw !== "string") {
        throw new AppError("request.validation_failed", { public_details: { field: key } });
      }
      storage[key] = raw.trim();
      continue;
    }
    throw new AppError("request.validation_failed", { public_details: { field: key } });
  }
  return { languages, storage };
}

/** 请求边界的语言部分更新：未知字段、非字符串或不支持的语言直接拒绝。 */
export function parse_project_language_patch(value: unknown): Partial<ProjectLanguageSettings> {
  const patch = parse_project_settings_patch(value);
  if (Object.keys(patch.storage).length > 0) {
    throw new AppError("request.validation_failed");
  }
  return patch.languages;
}

/** 工程模式覆盖应用默认；缺省时继续使用应用设置。 */
export function resolve_translation_save_mode(
  storage: ProjectStorageSettings,
  app: Pick<SettingSnapshot, "translation_save_mode">,
): TranslationSaveMode {
  return storage.translation_save_mode ?? app.translation_save_mode;
}

/** 工程路径覆盖应用默认；两者都为空时由调用方落到工程目录。 */
export function read_configured_translation_path(
  storage: ProjectStorageSettings,
  app: Pick<SettingSnapshot, "translation_fixed_path">,
): string {
  return storage.translation_fixed_path || app.translation_fixed_path;
}

/** 工程备份目录覆盖应用默认；两者都为空时由调用方落到工程目录。 */
export function read_configured_backup_directory(
  storage: ProjectStorageSettings,
  app: Pick<SettingSnapshot, "project_backup_directory">,
): string {
  return storage.project_backup_directory || app.project_backup_directory;
}

/** 运行租约内组合应用设置与项目语言，得到本轮执行快照。 */
export function build_project_execution_settings(
  setting: unknown,
  languages: ProjectLanguageSettings,
): ProjectExecutionSettings {
  return {
    ...normalize_setting_snapshot(setting),
    source_language: languages.source_language,
    target_language: languages.target_language,
  };
}

/** 历史字段只有字符串参与语言解析，其余值按缺失处理。 */
function read_text(value: JsonValue | undefined): string {
  return typeof value === "string" ? value : "";
}
