import { Archive, Plus, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type JSX } from "react";

import { useI18n, type LocaleKey } from "@frontend/app/locale/locale-context";
import {
  push_error_toast,
  push_toast,
  run_modal_progress_toast,
} from "@frontend/app/feedback/desktop-toast";
import { useDesktopState } from "@frontend/app/state/use-desktop-state";
import { useProjectFetch } from "@frontend/app/state/use-project-fetch";
import { useProjectRuntimeSnapshot } from "@frontend/app/state/use-project-runtime";
import type {
  ProjectBackupCreateResponse,
  ProjectBackupEntry,
  ProjectBackupListResponse,
  ProjectBackupRestoreResponse,
} from "@shared/project-backup";
import { AppButton } from "@frontend/widgets/app-button";
import { AppConfirmDialog } from "@frontend/widgets/app-alert-dialog";
import { AppContentState } from "@frontend/widgets/app-content-state";
import { Badge } from "@frontend/widgets/badge/badge";
import { Spinner } from "@frontend/widgets/spinner";
import "@frontend/pages/backups-page/backups-page.css";

const REASON_KEYS = {
  manual: "backups_page.reason.manual",
  scheduled: "backups_page.reason.scheduled",
  "before-restore": "backups_page.reason.before_restore",
  "before-project-migration": "backups_page.reason.before_project_migration",
  "before-batch-translation": "backups_page.reason.before_batch_translation",
  "before-agent-apply": "backups_page.reason.before_agent_apply",
  unknown: "backups_page.reason.unknown",
} as const satisfies Record<string, LocaleKey>;

/** 工程备份页只消费公开备份 API，不解释归档与保留策略。 */
export function BackupsPage(): JSX.Element {
  const { t, locale } = useI18n();
  const api_fetch = useProjectFetch();
  const { refresh_projects, select_project } = useDesktopState();
  const busy = useProjectRuntimeSnapshot().owner !== null;
  const [status, set_status] = useState<"loading" | "ready" | "error">("loading");
  const [list, set_list] = useState<ProjectBackupListResponse | null>(null);
  const [creating, set_creating] = useState(false);
  const [restoring, set_restoring] = useState<string | null>(null);
  const [pending_restore, set_pending_restore] = useState<ProjectBackupEntry | null>(null);

  const date_format = useMemo(
    () => new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }),
    [locale],
  );

  const reload = useCallback((): void => {
    // 状态在请求回调里落定；加载态取自初值与重试事件，effect 内不同步 setState。
    void api_fetch<ProjectBackupListResponse>("/api/session/project/backup/list", {}).then(
      (next) => {
        set_list(next);
        set_status("ready");
      },
      () => {
        set_status("error");
      },
    );
  }, [api_fetch]);

  useEffect(() => {
    reload();
  }, [reload]);

  /** 手动备份返回最新列表，避免再发一次读取请求。 */
  async function create_backup(): Promise<void> {
    if (creating) return;
    set_creating(true);
    try {
      const payload = await api_fetch<ProjectBackupCreateResponse>(
        "/api/session/project/backup/create",
        {},
      );
      set_list(payload);
      if (payload.backup === null) {
        push_toast("warning", t("backups_page.feedback.not_created"));
      } else {
        push_toast("success", t("backups_page.feedback.created"), {
          description: payload.backup.file,
        });
      }
    } catch (error) {
      push_error_toast(t("app.feedback.operation_failed"), error);
    } finally {
      set_creating(false);
    }
  }

  /** 恢复后工程身份会更换，先刷新工程列表再选中新工程。 */
  async function confirm_restore(): Promise<void> {
    const entry = pending_restore;
    if (entry === null || busy || restoring !== null) return;
    set_restoring(entry.file);
    try {
      const result = await run_modal_progress_toast({
        message: t("backups_page.feedback.restoring"),
        task: () =>
          api_fetch<ProjectBackupRestoreResponse>("/api/session/project/backup/restore", {
            file: entry.file,
          }),
      });
      set_pending_restore(null);
      push_toast("success", t("backups_page.feedback.restored"), { description: entry.file });
      // 恢复已经提交；列表刷新失败交给运行时事件补读，不回退为操作失败提示。
      const projects = await refresh_projects().catch(() => []);
      if (projects.some((project) => project.snapshot.projectId === result.project.projectId)) {
        select_project(result.project.projectId);
      }
    } catch (error) {
      push_error_toast(t("app.feedback.operation_failed"), error);
    } finally {
      set_restoring(null);
    }
  }

  function reason_label(reason: string): string {
    const key = REASON_KEYS[reason as keyof typeof REASON_KEYS];
    return key === undefined ? reason : t(key);
  }

  return (
    <div className="backups-page page-shell page-shell--full" aria-busy={status === "loading"}>
      <header className="backups-page__header">
        <div className="backups-page__heading">
          <h2 className="backups-page__title">{t("backups_page.title")}</h2>
          <p className="backups-page__description">{t("backups_page.description")}</p>
        </div>
        <AppButton
          variant="outline"
          size="toolbar"
          disabled={creating || restoring !== null || status !== "ready"}
          onClick={() => void create_backup()}
        >
          {creating ? <Spinner data-icon="inline-start" /> : <Plus data-icon="inline-start" />}
          {t("backups_page.action.create")}
        </AppButton>
      </header>

      {status === "loading" && <AppContentState status="loading" />}
      {status === "error" && (
        <AppContentState
          status="error"
          on_retry={() => {
            set_status("loading");
            reload();
          }}
        />
      )}

      {status === "ready" && list !== null && (
        <>
          <dl className="backups-page__summary">
            <div className="backups-page__summary-item">
              <dt>{t("backups_page.fields.directory")}</dt>
              <dd title={list.directory}>{list.directory}</dd>
            </div>
            <div className="backups-page__summary-item">
              <dt>{t("backups_page.fields.count")}</dt>
              <dd>{list.count}</dd>
            </div>
          </dl>

          {busy && <p className="backups-page__note">{t("backups_page.fields.busy")}</p>}

          {list.backups.length === 0 ? (
            <p className="backups-page__empty">{t("backups_page.fields.empty")}</p>
          ) : (
            <ul className="backups-page__list">
              {list.backups.map((entry) => (
                <li className="backups-page__item" key={entry.file}>
                  <span className="backups-page__icon" aria-hidden="true">
                    <Archive />
                  </span>
                  <div className="backups-page__item-main">
                    <div className="backups-page__item-title">
                      <strong>{reason_label(entry.reason)}</strong>
                      {entry.protected ? (
                        <Badge tone="success">{t("backups_page.fields.protected")}</Badge>
                      ) : null}
                      {entry.anchor ? <Badge>{t("backups_page.fields.anchor")}</Badge> : null}
                    </div>
                    <div className="backups-page__item-meta">
                      <span>{date_format.format(new Date(entry.created_at))}</span>
                      <span>{format_bytes(entry.size)}</span>
                      {entry.app_version === "" ? null : <span>v{entry.app_version}</span>}
                      <span className="backups-page__file" title={entry.file}>
                        {entry.file}
                      </span>
                    </div>
                  </div>
                  <AppButton
                    variant="outline"
                    size="sm"
                    disabled={busy || restoring !== null}
                    onClick={() => set_pending_restore(entry)}
                  >
                    {restoring === entry.file ? (
                      <Spinner data-icon="inline-start" />
                    ) : (
                      <RotateCcw data-icon="inline-start" />
                    )}
                    {t("backups_page.action.restore")}
                  </AppButton>
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      <AppConfirmDialog
        open={pending_restore !== null}
        description={t("backups_page.confirm.restore_description", {
          FILE: pending_restore?.file ?? "",
        })}
        submitting={restoring !== null}
        confirmDisabled={busy}
        onClose={() => {
          if (restoring === null) set_pending_restore(null);
        }}
        onConfirm={confirm_restore}
      />
    </div>
  );
}

function format_bytes(size: number): string {
  if (size < 1024) return `${size} B`;
  const units = ["KB", "MB", "GB"] as const;
  let value = size / 1024;
  let unit: (typeof units)[number] = "KB";
  for (const next of units.slice(1)) {
    if (value < 1024) break;
    value /= 1024;
    unit = next;
  }
  return `${value >= 10 ? value.toFixed(0) : value.toFixed(1)} ${unit}`;
}
