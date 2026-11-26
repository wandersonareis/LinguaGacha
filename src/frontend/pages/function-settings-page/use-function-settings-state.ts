import {
  normalize_context_lines_threshold,
  normalize_project_backup_interval_hours,
  normalize_project_snapshot_limit,
  type ProjectSaveMode,
  type TranslationSaveMode,
} from "@domain/setting";
import {
  read_configured_backup_directory,
  read_configured_translation_path,
  resolve_translation_save_mode,
  type ProjectStorageSettings,
} from "@domain/project-settings";
import { push_error_toast } from "@frontend/app/feedback/desktop-toast";
import { useCallback, useMemo, useState } from "react";

import { api_fetch } from "@frontend/app/desktop/desktop-api";
import { useI18n } from "@frontend/app/locale/locale-context";
import type { ProjectWriteResultPayload } from "@frontend/app/state/desktop-project-write";
import { useDesktopState } from "@frontend/app/state/use-desktop-state";
import { useSettingsEditor } from "@frontend/features/settings-editor/use-settings-editor";
import {
  REQUEST_TIMEOUT_MAX,
  REQUEST_TIMEOUT_MIN,
  build_function_settings_snapshot,
  type FunctionSettingsSnapshot,
} from "@frontend/pages/function-settings-page/types";
import { useDirectoryAvailability } from "@frontend/pages/function-settings-page/use-directory-availability";

const FUNCTION_SETTINGS_PENDING_FIELDS = [
  "preceding_lines_threshold",
  "following_lines_threshold",
  "project_save_mode",
  "translation_save_mode",
  "output_folder_open_on_finish",
  "request_timeout",
  "project_snapshot_limit",
  "project_backup_interval_hours",
  "project_backup_directory",
  "translation_fixed_path",
] as const;

type FunctionSettingsPendingField = (typeof FUNCTION_SETTINGS_PENDING_FIELDS)[number];

/** 工程级存储字段与语言一样跟随 `.lg`，只有未覆盖时才使用应用默认。 */
const PROJECT_STORAGE_FIELDS = [
  "translation_save_mode",
  "translation_fixed_path",
  "project_backup_directory",
] as const;

type ProjectStorageField = (typeof PROJECT_STORAGE_FIELDS)[number];

type ProjectStoragePatch = Partial<Pick<FunctionSettingsSnapshot, ProjectStorageField>>;

const EMPTY_PROJECT_STORAGE: ProjectStorageSettings = {
  translation_save_mode: null,
  translation_fixed_path: "",
  project_backup_directory: "",
};

type UseFunctionSettingsStateResult = {
  snapshot: FunctionSettingsSnapshot;
  pending_state: Record<FunctionSettingsPendingField, boolean>;
  choosing_directory: Record<
    "project_save_mode" | "translation_save_mode" | "translation_fixed_path",
    boolean
  >;
  directory_availability: Record<
    "translation_fixed_path" | "project_backup_directory",
    boolean | null
  >;
  project_loaded: boolean;
  update_project_save_mode: (next_mode: ProjectSaveMode) => Promise<void>;
  update_translation_save_mode: (next_mode: TranslationSaveMode) => Promise<void>;
  choose_translation_fixed_directory: () => Promise<void>;
  update_output_folder_open_on_finish: (next_checked: boolean) => Promise<void>;
  update_preceding_lines_threshold: (next_value: number) => Promise<void>;
  update_following_lines_threshold: (next_value: number) => Promise<void>;
  update_request_timeout: (next_value: number) => Promise<void>;
  update_project_snapshot_limit: (next_value: number) => Promise<void>;
  update_project_backup_interval_hours: (next_value: number) => Promise<void>;
  choose_project_backup_directory: () => Promise<void>;
};

const IDLE_STORAGE_PENDING: Readonly<Record<ProjectStorageField, boolean>> = {
  translation_save_mode: false,
  translation_fixed_path: false,
  project_backup_directory: false,
};

/**
 * 输入框值在页面边界收敛到后端设置允许的区间。
 */
function clamp_request_timeout(next_value: number): number {
  return Math.min(REQUEST_TIMEOUT_MAX, Math.max(REQUEST_TIMEOUT_MIN, next_value));
}

/**
 * 组合应用设置编辑器、工程存储覆盖与目录选择，页面不直接拥有后端设置事实。
 */
export function useFunctionSettingsState(): UseFunctionSettingsStateResult {
  const { t } = useI18n();
  const { project_snapshot, commit_project_write } = useDesktopState();
  const {
    snapshot: app_snapshot,
    pending_state,
    commit_update,
  } = useSettingsEditor({
    select_snapshot: build_function_settings_snapshot,
    pending_fields: FUNCTION_SETTINGS_PENDING_FIELDS,
  });
  // 原生目录选择的等待状态独立于设置保存，三行分别维护。
  const [choosing_directory, set_choosing_directory] = useState({
    project_save_mode: false,
    translation_save_mode: false,
    translation_fixed_path: false,
  });
  const [storage_draft, set_storage_draft] = useState<ProjectStoragePatch>({});
  const [storage_pending, set_storage_pending] =
    useState<Record<ProjectStorageField, boolean>>(IDLE_STORAGE_PENDING);
  const project_loaded = project_snapshot.loaded;

  /** 工程覆盖优先，未覆盖时回退应用默认；显示的是配置值，不是最终回退目录。 */
  const project_storage = project_snapshot.storage ?? EMPTY_PROJECT_STORAGE;
  const effective_storage = useMemo(
    () => ({
      translation_save_mode: resolve_translation_save_mode(project_storage, app_snapshot),
      translation_fixed_path: read_configured_translation_path(project_storage, app_snapshot),
      project_backup_directory: read_configured_backup_directory(project_storage, app_snapshot),
    }),
    [app_snapshot, project_storage],
  );
  const composed_snapshot = useMemo<FunctionSettingsSnapshot>(
    () => ({ ...app_snapshot, ...effective_storage, ...storage_draft }),
    [app_snapshot, effective_storage, storage_draft],
  );
  const translation_path_available = useDirectoryAvailability(
    composed_snapshot.translation_fixed_path,
    composed_snapshot.translation_save_mode === "FIXED",
  );
  const backup_directory_available = useDirectoryAvailability(
    composed_snapshot.project_backup_directory,
    true,
  );

  /** 工程写入失败由统一提交入口报告；应用设置失败自带回滚与提示。 */
  const commit_storage_patch = useCallback(
    async (patch: ProjectStoragePatch): Promise<void> => {
      const fields = Object.keys(patch) as ProjectStorageField[];
      set_storage_draft((previous) => ({ ...previous, ...patch }));
      set_storage_pending((previous) => {
        const next = { ...previous };
        for (const field of fields) next[field] = true;
        return next;
      });
      try {
        if (project_loaded) {
          await commit_project_write({
            operation: "project.settings.update",
            run: () =>
              api_fetch<ProjectWriteResultPayload>(
                "/api/project/settings/update",
                patch as Record<string, unknown>,
              ),
          });
        } else {
          await commit_update(fields[0]!, patch);
        }
      } catch (error) {
        push_error_toast(t("app.feedback.save_failed"), error);
      } finally {
        set_storage_draft((previous) => {
          const next = { ...previous };
          for (const field of fields) delete next[field];
          return next;
        });
        set_storage_pending((previous) => {
          const next = { ...previous };
          for (const field of fields) next[field] = false;
          return next;
        });
      }
    },
    [commit_project_write, commit_update, project_loaded, t],
  );

  /** 工程保存位置始终是应用级设置，固定模式与路径在同一次请求中提交。 */
  const update_project_save_mode = useCallback(
    async (next_mode: ProjectSaveMode): Promise<void> => {
      if (app_snapshot.project_save_mode === next_mode) return;
      if (next_mode !== "FIXED") {
        await commit_update("project_save_mode", { project_save_mode: next_mode });
        return;
      }
      set_choosing_directory((previous) => ({ ...previous, project_save_mode: true }));
      try {
        const result = await window.desktopApp.pickDirectory(app_snapshot.project_fixed_path);
        const selected = result.paths[0];
        if (result.canceled || selected === undefined) return;
        await commit_update("project_save_mode", {
          project_save_mode: "FIXED",
          project_fixed_path: selected,
        });
      } catch (error) {
        push_error_toast(t("function_settings_page.feedback.pick_directory_failed"), error);
      } finally {
        set_choosing_directory((previous) => ({ ...previous, project_save_mode: false }));
      }
    },
    [app_snapshot.project_fixed_path, app_snapshot.project_save_mode, commit_update, t],
  );

  /** 译文保存模式与固定路径属于当前工程；无工程时编辑应用默认。 */
  const update_translation_save_mode = useCallback(
    async (next_mode: TranslationSaveMode): Promise<void> => {
      if (composed_snapshot.translation_save_mode === next_mode) return;
      if (next_mode !== "FIXED") {
        await commit_storage_patch({ translation_save_mode: next_mode });
        return;
      }
      set_choosing_directory((previous) => ({ ...previous, translation_save_mode: true }));
      try {
        const result = await window.desktopApp.pickDirectory(
          composed_snapshot.translation_fixed_path,
        );
        const selected = result.paths[0];
        if (result.canceled || selected === undefined) return;
        await commit_storage_patch({
          translation_save_mode: "FIXED",
          translation_fixed_path: selected,
        });
      } catch (error) {
        push_error_toast(t("function_settings_page.feedback.pick_directory_failed"), error);
      } finally {
        set_choosing_directory((previous) => ({ ...previous, translation_save_mode: false }));
      }
    },
    [
      commit_storage_patch,
      composed_snapshot.translation_fixed_path,
      composed_snapshot.translation_save_mode,
      t,
    ],
  );

  /** 固定模式下允许只换目录，不要求切换模式。 */
  const choose_translation_fixed_directory = useCallback(async (): Promise<void> => {
    set_choosing_directory((previous) => ({ ...previous, translation_fixed_path: true }));
    try {
      const result = await window.desktopApp.pickDirectory(
        composed_snapshot.translation_fixed_path,
      );
      const selected = result.paths[0];
      if (result.canceled || selected === undefined) return;
      await commit_storage_patch({ translation_fixed_path: selected });
    } catch (error) {
      push_error_toast(t("function_settings_page.feedback.pick_directory_failed"), error);
    } finally {
      set_choosing_directory((previous) => ({ ...previous, translation_fixed_path: false }));
    }
  }, [commit_storage_patch, composed_snapshot.translation_fixed_path, t]);

  /** 开关值变化后交给共享编辑器保存。 */
  const update_output_folder_open_on_finish = useCallback(
    async (next_checked: boolean): Promise<void> => {
      if (app_snapshot.output_folder_open_on_finish === next_checked) {
        return;
      }
      await commit_update("output_folder_open_on_finish", {
        output_folder_open_on_finish: next_checked,
      });
    },
    [app_snapshot.output_folder_open_on_finish, commit_update],
  );

  /** 收敛超时输入并跳过无效值与重复提交。 */
  const update_request_timeout = useCallback(
    async (next_value: number): Promise<void> => {
      const normalized_timeout = clamp_request_timeout(next_value);
      if (Number.isNaN(normalized_timeout) || app_snapshot.request_timeout === normalized_timeout) {
        return;
      }
      await commit_update("request_timeout", { request_timeout: normalized_timeout });
    },
    [app_snapshot.request_timeout, commit_update],
  );

  /** 快照数量在领域层收敛，0 表示关闭自动备份。 */
  const update_project_snapshot_limit = useCallback(
    async (next_value: number): Promise<void> => {
      const normalized = normalize_project_snapshot_limit(next_value);
      if (app_snapshot.project_snapshot_limit === normalized) return;
      await commit_update("project_snapshot_limit", {
        project_snapshot_limit: normalized,
      });
    },
    [app_snapshot.project_snapshot_limit, commit_update],
  );

  /** 用户定时备份间隔按小时收敛，范围 1–24。 */
  const update_project_backup_interval_hours = useCallback(
    async (next_value: number): Promise<void> => {
      const normalized = normalize_project_backup_interval_hours(next_value);
      if (app_snapshot.project_backup_interval_hours === normalized) return;
      await commit_update("project_backup_interval_hours", {
        project_backup_interval_hours: normalized,
      });
    },
    [app_snapshot.project_backup_interval_hours, commit_update],
  );

  /** 备份目录由用户选择；取消或失败不改变当前设置。 */
  const choose_project_backup_directory = useCallback(async (): Promise<void> => {
    try {
      const result = await window.desktopApp.pickDirectory(
        composed_snapshot.project_backup_directory,
      );
      const selected = result.paths[0];
      if (result.canceled || selected === undefined) return;
      await commit_storage_patch({ project_backup_directory: selected });
    } catch (error) {
      push_error_toast(t("function_settings_page.feedback.pick_backup_directory_failed"), error);
    }
  }, [commit_storage_patch, composed_snapshot.project_backup_directory, t]);

  /** 前后文共用领域计数规则，各字段独立保存。 */
  const update_context_threshold = useCallback(
    async (
      field: "preceding_lines_threshold" | "following_lines_threshold",
      value: number,
    ): Promise<void> => {
      const normalized = normalize_context_lines_threshold(value);
      if (app_snapshot[field] === normalized) return;
      await commit_update(field, { [field]: normalized });
    },
    [app_snapshot, commit_update],
  );

  return {
    snapshot: composed_snapshot,
    pending_state: { ...pending_state, ...storage_pending },
    choosing_directory,
    directory_availability: {
      translation_fixed_path: translation_path_available,
      project_backup_directory: backup_directory_available,
    },
    project_loaded,
    update_project_save_mode,
    update_translation_save_mode,
    choose_translation_fixed_directory,
    update_output_folder_open_on_finish,
    update_request_timeout,
    update_project_snapshot_limit,
    update_project_backup_interval_hours,
    choose_project_backup_directory,
    update_preceding_lines_threshold: (value) =>
      update_context_threshold("preceding_lines_threshold", value),
    update_following_lines_threshold: (value) =>
      update_context_threshold("following_lines_threshold", value),
  };
}
