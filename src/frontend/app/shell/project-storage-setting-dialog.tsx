import { useState, type JSX } from "react";

import type { ProjectSettings } from "@domain/project-settings";
import { is_translation_save_mode, type TranslationSaveMode } from "@domain/setting";
import { push_error_toast, push_toast } from "@frontend/app/feedback/desktop-toast";
import { useI18n } from "@frontend/app/locale/locale-context";
import type { ProjectWriteResultPayload } from "@frontend/app/state/desktop-project-write";
import { useDesktopState } from "@frontend/app/state/use-desktop-state";
import { useProjectFetch } from "@frontend/app/state/use-project-fetch";
import { AppActionDialog } from "@frontend/widgets/app-alert-dialog";
import { AppButton } from "@frontend/widgets/app-button";
import { SettingCardRow } from "@frontend/widgets/setting-card-row/setting-card-row";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@frontend/widgets/select";
import "@frontend/app/shell/project-storage-dialog.css";

type StorageMode = "inherit" | TranslationSaveMode;
type DirectoryField = "fixed" | "backup";

type ProjectStorageSettingDialogProps = {
  settings: ProjectSettings;
  runtimeLocked: boolean;
  onClose: () => void;
};

/**
 * 工程级存储覆盖。空值表示沿用应用默认；固定目录和备份目录由原生选择器提供。
 */
export function ProjectStorageSettingDialog({
  settings,
  runtimeLocked,
  onClose,
}: ProjectStorageSettingDialogProps): JSX.Element {
  const { t } = useI18n();
  const api_fetch = useProjectFetch();
  const { commit_project_write } = useDesktopState();
  const [mode, set_mode] = useState<StorageMode>(settings.translation_save_mode ?? "inherit");
  const [fixed_path, set_fixed_path] = useState(settings.translation_fixed_path);
  const [backup_directory, set_backup_directory] = useState(settings.project_backup_directory);
  const [picking, set_picking] = useState<DirectoryField | null>(null);
  const [submitting, set_submitting] = useState<"primary" | "secondary" | null>(null);

  const mode_options = [
    { value: "inherit", label: t("app.project_storage.mode.inherit") },
    { value: "PROJECT", label: t("app.project_storage.mode.project") },
    { value: "FIXED", label: t("app.project_storage.mode.fixed") },
    { value: "MANUAL", label: t("app.project_storage.mode.manual") },
  ];
  const fixed_missing = mode === "FIXED" && fixed_path.trim() === "";
  const locked = runtimeLocked || picking !== null;

  async function pick_directory(field: DirectoryField): Promise<void> {
    set_picking(field);
    try {
      const result = await window.desktopApp.pickDirectory(
        field === "fixed" ? fixed_path : backup_directory,
      );
      const selected = result.canceled ? undefined : result.paths[0];
      if (selected === undefined) return;
      if (field === "fixed") set_fixed_path(selected);
      else set_backup_directory(selected);
    } catch (error) {
      push_error_toast(t("function_settings_page.feedback.pick_directory_failed"), error);
    } finally {
      set_picking(null);
    }
  }

  /** 保存与恢复默认共用同一工程写入口，失败由统一提示报告。 */
  async function submit(reset: boolean): Promise<void> {
    if (locked || submitting !== null || (!reset && fixed_missing)) return;
    set_submitting(reset ? "secondary" : "primary");
    try {
      const patch = reset
        ? {
            translation_save_mode: null,
            translation_fixed_path: "",
            project_backup_directory: "",
          }
        : {
            translation_save_mode: mode === "inherit" ? null : mode,
            translation_fixed_path: fixed_path.trim(),
            project_backup_directory: backup_directory.trim(),
          };
      await commit_project_write({
        operation: "project.settings.update",
        run: () =>
          api_fetch<ProjectWriteResultPayload>(
            "/api/project/settings/update",
            patch as Record<string, unknown>,
          ),
      });
      push_toast("info", t("app.project_storage.saved"));
      onClose();
    } catch (error) {
      push_error_toast(t("app.feedback.save_failed"), error);
    } finally {
      set_submitting(null);
    }
  }

  return (
    <AppActionDialog
      open
      description={t("app.project_storage.description")}
      details={
        <div className="project-storage-dialog">
          <SettingCardRow
            title={t("app.project_storage.mode.title")}
            description={t("app.project_storage.mode.description")}
            action_width="content"
            action={
              <Select
                items={mode_options}
                value={mode}
                disabled={locked}
                onValueChange={(value) => {
                  if (value !== null && (value === "inherit" || is_translation_save_mode(value)))
                    set_mode(value);
                }}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {mode_options.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            }
          />
          {mode === "FIXED" ? (
            <SettingCardRow
              title={t("app.project_storage.fixed_path.title")}
              description={`${t("app.project_storage.fixed_path.description")}\n${
                fixed_path.trim() || t("app.project_storage.fixed_path.unset")
              }`}
              action_width="content"
              action={
                <AppButton
                  variant="outline"
                  size="sm"
                  disabled={locked}
                  onClick={() => void pick_directory("fixed")}
                >
                  {t("app.project_storage.action.choose")}
                </AppButton>
              }
            />
          ) : null}
          <SettingCardRow
            title={t("app.project_storage.backup_directory.title")}
            description={`${t("app.project_storage.backup_directory.description")}\n${
              backup_directory.trim() || t("app.project_storage.backup_directory.unset")
            }`}
            action_width="content"
            action={
              <AppButton
                variant="outline"
                size="sm"
                disabled={locked}
                onClick={() => void pick_directory("backup")}
              >
                {t("app.project_storage.action.choose")}
              </AppButton>
            }
          />
        </div>
      }
      {...(submitting === null ? {} : { submitting: true, submittingAction: submitting })}
      secondaryAction={{
        label: t("app.project_storage.reset"),
        disabled: locked,
        onSelect: () => submit(true),
      }}
      primaryAction={{
        label: t("app.action.save"),
        disabled: locked || fixed_missing,
        onSelect: () => submit(false),
      }}
      onClose={onClose}
    />
  );
}
