import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { LocaleProvider } from "@frontend/app/locale/locale-provider";
import { ProjectStorageSettingDialog } from "@frontend/app/shell/project-storage-setting-dialog";
import { DEFAULT_PROJECT_SETTINGS, type ProjectSettings } from "@domain/project-settings";
import { create_text_resolver } from "@shared/i18n";

const mocks = vi.hoisted(() => ({
  api_fetch: vi.fn(),
  commit_project_write: vi.fn(),
}));

vi.mock("@frontend/app/state/use-project-fetch", () => ({
  useProjectFetch: () => mocks.api_fetch,
}));

vi.mock("@frontend/app/state/use-desktop-state", () => ({
  useDesktopState: () => ({
    commit_project_write: mocks.commit_project_write,
  }),
}));

vi.mock("@frontend/app/feedback/desktop-toast", () => ({
  push_toast: vi.fn(),
  push_error_toast: vi.fn(),
}));

const t = create_text_resolver("zh-CN");

describe("ProjectStorageSettingDialog", () => {
  let container: HTMLDivElement;
  let root: Root;
  const on_close = vi.fn();

  beforeEach(() => {
    mocks.api_fetch.mockReset();
    mocks.commit_project_write.mockReset();
    mocks.commit_project_write.mockImplementation(
      async (request: { run: () => Promise<unknown> }) => request.run(),
    );
    mocks.api_fetch.mockResolvedValue({ accepted: true, changes: [] });
    on_close.mockReset();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    document.body.replaceChildren();
  });

  async function render(settings: ProjectSettings): Promise<void> {
    await act(async () => {
      root.render(
        <LocaleProvider locale="zh-CN">
          <ProjectStorageSettingDialog
            settings={settings}
            runtimeLocked={false}
            onClose={on_close}
          />
        </LocaleProvider>,
      );
    });
  }

  function button(label: string, index = 0): HTMLButtonElement {
    const found = [...document.querySelectorAll("button")].filter((candidate) =>
      candidate.textContent?.includes(label),
    )[index];
    if (found === undefined) throw new Error(`button not found: ${label}`);
    return found;
  }

  it("保存工程存储覆盖并关闭", async () => {
    await render({
      ...DEFAULT_PROJECT_SETTINGS,
      translation_save_mode: "FIXED",
      translation_fixed_path: "E:/fixed",
      project_backup_directory: "E:/backup",
    });

    await act(async () => button(t("app.action.save")).click());
    expect(mocks.api_fetch).toHaveBeenCalledWith("/api/project/settings/update", {
      translation_save_mode: "FIXED",
      translation_fixed_path: "E:/fixed",
      project_backup_directory: "E:/backup",
    });
    expect(on_close).toHaveBeenCalledTimes(1);
  });

  it("恢复默认提交空覆盖", async () => {
    await render({
      ...DEFAULT_PROJECT_SETTINGS,
      translation_save_mode: "MANUAL",
      translation_fixed_path: "E:/fixed",
      project_backup_directory: "E:/backup",
    });

    await act(async () => button(t("app.project_storage.reset")).click());
    expect(mocks.api_fetch).toHaveBeenCalledWith("/api/project/settings/update", {
      translation_save_mode: null,
      translation_fixed_path: "",
      project_backup_directory: "",
    });
  });

  it("固定模式缺少目录时禁止保存", async () => {
    await render({
      ...DEFAULT_PROJECT_SETTINGS,
      translation_save_mode: "FIXED",
      translation_fixed_path: "",
    });
    expect(button(t("app.action.save")).disabled).toBe(true);
  });
});
