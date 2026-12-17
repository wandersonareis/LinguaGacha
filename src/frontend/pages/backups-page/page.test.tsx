import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { LocaleProvider } from "@frontend/app/locale/locale-provider";
import { BackupsPage } from "@frontend/pages/backups-page/page";
import type {
  ProjectBackupCreateResponse,
  ProjectBackupEntry,
  ProjectBackupListResponse,
  ProjectBackupRestoreResponse,
} from "@shared/project-backup";
import { create_text_resolver } from "@shared/i18n";

const mocks = vi.hoisted(() => ({
  api_fetch: vi.fn(),
  refresh_projects: vi.fn(),
  select_project: vi.fn(),
  owner: null as string | null,
}));

vi.mock("@frontend/app/state/use-project-fetch", () => ({
  useProjectFetch: () => mocks.api_fetch,
}));

vi.mock("@frontend/app/state/use-desktop-state", () => ({
  useDesktopState: () => ({
    refresh_projects: mocks.refresh_projects,
    select_project: mocks.select_project,
  }),
}));

vi.mock("@frontend/app/state/use-project-runtime", () => ({
  useProjectRuntimeSnapshot: () => ({ owner: mocks.owner }),
}));

vi.mock("@frontend/app/feedback/desktop-toast", () => ({
  push_toast: vi.fn(),
  push_error_toast: vi.fn(),
  run_modal_progress_toast: (args: { task: () => Promise<unknown> }) => args.task(),
}));

const t = create_text_resolver("zh-CN");

const ENTRY: ProjectBackupEntry = {
  file: "2026-01-01T00-00-00-000Z_manual.lg.zip",
  created_at: "2026-01-01T00:00:00.000Z",
  reason: "manual",
  app_version: "0.143.1",
  size: 2_048,
  digest: "a".repeat(64),
  protected: true,
  anchor: false,
  task: null,
};

const LIST: ProjectBackupListResponse = {
  directory: "E:/userdata/backups/projects/demo-1234abcd",
  latest: ENTRY,
  count: 1,
  backups: [ENTRY],
};

const CREATED: ProjectBackupCreateResponse = {
  ...LIST,
  count: 2,
  backups: [
    {
      ...ENTRY,
      file: "2026-01-02T00-00-00-000Z_scheduled.lg.zip",
      created_at: "2026-01-02T00:00:00.000Z",
      reason: "scheduled",
      protected: false,
    },
    ENTRY,
  ],
  backup: {
    ...ENTRY,
    file: "2026-01-02T00-00-00-000Z_scheduled.lg.zip",
    created_at: "2026-01-02T00:00:00.000Z",
    reason: "scheduled",
    protected: false,
  },
};

const RESTORED: ProjectBackupRestoreResponse = {
  restored: ENTRY.file,
  safety_backup: "2026-01-03_before-restore.lg.zip",
  project: { projectId: "project-2", path: "E:/demo.lg", loaded: true },
};

describe("BackupsPage", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    mocks.owner = null;
    mocks.api_fetch.mockReset();
    mocks.refresh_projects.mockReset();
    mocks.select_project.mockReset();
    mocks.api_fetch.mockImplementation(async (path: string) => {
      if (path.endsWith("/create")) return CREATED;
      if (path.endsWith("/restore")) return RESTORED;
      return LIST;
    });
    mocks.refresh_projects.mockResolvedValue([{ snapshot: { projectId: "project-2" } }]);
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  async function render(): Promise<void> {
    await act(async () => {
      root.render(
        <LocaleProvider locale="zh-CN">
          <BackupsPage />
        </LocaleProvider>,
      );
    });
  }

  function button(label: string): HTMLButtonElement {
    const found = [...document.querySelectorAll("button")].find((candidate) =>
      candidate.textContent?.includes(label),
    );
    if (found === undefined) throw new Error(`button not found: ${label}`);
    return found;
  }

  it("加载备份列表、展示目录并即时更新手动备份结果", async () => {
    await render();
    expect(container.textContent).toContain(LIST.directory);
    expect(container.textContent).toContain(t("backups_page.reason.manual"));
    expect(container.textContent).toContain("2.0 KB");

    await act(async () => button(t("backups_page.action.create")).click());
    expect(mocks.api_fetch).toHaveBeenCalledWith("/api/session/project/backup/create", {});
    expect(container.textContent).toContain(t("backups_page.reason.scheduled"));
    expect(container.textContent).toContain("2");
  });

  it("确认后恢复所选备份并选中重新打开的工程", async () => {
    await render();
    await act(async () => button(t("backups_page.action.restore")).click());
    expect(container.textContent).toContain(ENTRY.file);

    await act(async () => button(t("app.action.confirm")).click());
    expect(mocks.api_fetch).toHaveBeenCalledWith("/api/session/project/backup/restore", {
      file: ENTRY.file,
    });
    expect(mocks.refresh_projects).toHaveBeenCalledTimes(1);
    expect(mocks.select_project).toHaveBeenCalledWith("project-2");
  });

  it("工程忙碌时禁止恢复并提示先结束任务", async () => {
    mocks.owner = "agent";
    await render();
    expect(container.textContent).toContain(t("backups_page.fields.busy"));
    expect(button(t("backups_page.action.restore")).disabled).toBe(true);
  });

  it("读取失败时提供重试入口", async () => {
    mocks.api_fetch.mockRejectedValueOnce(new Error("offline"));
    await render();
    expect(container.textContent).toContain(t("app.feedback.content_unavailable"));

    mocks.api_fetch.mockResolvedValueOnce(LIST);
    await act(async () => button(t("app.action.retry")).click());
    expect(container.textContent).toContain(LIST.directory);
  });
});
