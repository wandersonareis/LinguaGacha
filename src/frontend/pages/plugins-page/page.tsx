import { useCallback, useEffect, useState, type JSX } from "react";

import { api_fetch } from "@frontend/app/desktop/desktop-api";
import { push_error_toast, push_toast } from "@frontend/app/feedback/desktop-toast";
import { useI18n } from "@frontend/app/locale/locale-context";
import { AppButton } from "@frontend/widgets/app-button";
import { AppConfirmDialog } from "@frontend/widgets/app-alert-dialog";
import { AppContentState } from "@frontend/widgets/app-content-state";
import { Badge } from "@frontend/widgets/badge/badge";
import "@frontend/pages/plugins-page/plugins-page.css";

type Plugin = Readonly<{
  id: string;
  name: string;
  description: string;
  version: string;
  api_version: number;
  extensions: readonly string[];
  file_types: readonly string[];
  detection: "extension" | "content";
  enabled: boolean;
  builtin: boolean;
}>;

type Snapshot = Readonly<{
  available: boolean;
  plugins: readonly Plugin[];
  diagnostics: readonly Readonly<{ directory: string; message: string }>[];
}>;

/** 插件页只消费公开快照；启用第三方插件前要求确认。 */
export function PluginsPage(): JSX.Element {
  const { t } = useI18n();
  const [snapshot, set_snapshot] = useState<Snapshot | null>(null);
  const [status, set_status] = useState<"loading" | "ready" | "error">("loading");
  const [busy, set_busy] = useState<string | null>(null);
  const [refreshing, set_refreshing] = useState(false);
  const [pending, set_pending] = useState<Plugin | null>(null);

  const reload = useCallback((): void => {
    // 状态在请求回调里落定；加载态取自初值与重试事件，effect 内不同步 setState。
    void api_fetch<Snapshot>("/api/plugins/snapshot", {}).then(
      (next) => {
        set_snapshot(next);
        set_status("ready");
      },
      () => {
        set_status("error");
      },
    );
  }, []);

  /** 刷新要求后端重新扫描插件目录并重载入口，列表保留到新快照到达。 */
  const refresh = useCallback(async () => {
    if (refreshing) return;
    set_refreshing(true);
    try {
      set_snapshot(await api_fetch<Snapshot>("/api/plugins/reload", {}));
      set_status("ready");
    } catch (error) {
      push_error_toast(t("app.feedback.operation_failed"), error);
    } finally {
      set_refreshing(false);
    }
  }, [refreshing, t]);

  useEffect(() => {
    reload();
  }, [reload]);

  async function apply(plugin: Plugin, enabled: boolean): Promise<void> {
    set_busy(plugin.id);
    try {
      set_snapshot(await api_fetch<Snapshot>("/api/plugins/enabled", { id: plugin.id, enabled }));
      push_toast(
        "success",
        t(enabled ? "plugins_page.feedback.enabled" : "plugins_page.feedback.disabled"),
      );
    } catch (error) {
      push_error_toast(t("app.feedback.save_failed"), error);
    } finally {
      set_busy(null);
      set_pending(null);
    }
  }

  async function open_folder(): Promise<void> {
    try {
      await api_fetch("/api/plugins/open-folder", {});
      push_toast("success", t("plugins_page.feedback.opened"));
    } catch (error) {
      push_error_toast(t("app.feedback.operation_failed"), error);
    }
  }

  if (status === "loading")
    return (
      <div className="plugins-page page-shell page-shell--full">
        <AppContentState status="loading" />
      </div>
    );
  if (status === "error" || snapshot === null)
    return (
      <div className="plugins-page page-shell page-shell--full">
        <AppContentState
          status="error"
          on_retry={() => {
            set_status("loading");
            reload();
          }}
        />
      </div>
    );

  return (
    <div className="plugins-page page-shell page-shell--full">
      <header className="plugins-page__header">
        <div className="plugins-page__heading">
          <h2 className="plugins-page__title">{t("plugins_page.title")}</h2>
          <p className="plugins-page__description">{t("plugins_page.description")}</p>
        </div>
        <div className="plugins-page__actions">
          <AppButton variant="outline" size="toolbar" onClick={() => void open_folder()}>
            {t("plugins_page.action.open_folder")}
          </AppButton>
          <AppButton
            variant="outline"
            size="toolbar"
            disabled={refreshing || busy !== null}
            onClick={() => void refresh()}
          >
            {t("plugins_page.action.reload")}
          </AppButton>
        </div>
      </header>
      {snapshot.available ? null : (
        <p className="plugins-page__empty">{t("plugins_page.unavailable")}</p>
      )}
      {snapshot.plugins.length === 0 ? (
        <p className="plugins-page__empty">{t("plugins_page.empty")}</p>
      ) : (
        <ul className="plugins-page__list">
          {snapshot.plugins.map((plugin) => (
            <li key={plugin.id} className="plugins-page__item">
              <div className="plugins-page__item-main">
                <div className="plugins-page__item-title">
                  <strong>{plugin.name}</strong>
                  <Badge tone={plugin.builtin ? "brand" : "warning"}>
                    {t(plugin.builtin ? "plugins_page.builtin" : "plugins_page.third_party")}
                  </Badge>
                  <Badge tone={plugin.enabled ? "success" : "neutral"}>
                    {t(plugin.enabled ? "plugins_page.enabled" : "plugins_page.disabled")}
                  </Badge>
                </div>
                <p className="plugins-page__item-description">{plugin.description || plugin.id}</p>
                <p className="plugins-page__item-meta">
                  v{plugin.version} · API {plugin.api_version} · {plugin.extensions.join(" ")} ·{" "}
                  {plugin.file_types.join(" ")}
                </p>
              </div>
              <AppButton
                variant={plugin.enabled ? "outline" : "default"}
                size="sm"
                disabled={busy !== null}
                onClick={() =>
                  plugin.enabled || plugin.builtin
                    ? void apply(plugin, !plugin.enabled)
                    : set_pending(plugin)
                }
              >
                {t(plugin.enabled ? "plugins_page.action.disable" : "plugins_page.action.enable")}
              </AppButton>
            </li>
          ))}
        </ul>
      )}
      {snapshot.diagnostics.length === 0 ? null : (
        <section className="plugins-page__diagnostics" aria-label={t("plugins_page.diagnostics")}>
          <h3>{t("plugins_page.diagnostics")}</h3>
          <ul>
            {snapshot.diagnostics.map((diagnostic) => (
              <li key={diagnostic.directory}>
                <code>{diagnostic.directory}</code>
                <span>{diagnostic.message}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <AppConfirmDialog
        open={pending !== null}
        description={t("plugins_page.confirm_enable", { NAME: pending?.name ?? "" })}
        submitting={busy !== null}
        onClose={() => {
          if (busy === null) set_pending(null);
        }}
        onConfirm={() => {
          if (pending !== null) void apply(pending, true);
        }}
      />
    </div>
  );
}
