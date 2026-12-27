import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { LocaleProvider } from "@frontend/app/locale/locale-provider";
import { PluginsPage } from "@frontend/pages/plugins-page/page";
import { create_text_resolver } from "@shared/i18n";

const mocks = vi.hoisted(() => ({
  api_fetch: vi.fn(),
  push_toast: vi.fn(),
}));

vi.mock("@frontend/app/desktop/desktop-api", () => ({
  api_fetch: mocks.api_fetch,
}));

vi.mock("@frontend/app/feedback/desktop-toast", () => ({
  push_toast: mocks.push_toast,
  push_error_toast: vi.fn(),
}));

const t = create_text_resolver("zh-CN");

const SNAPSHOT = {
  available: true,
  plugins: [
    {
      id: "ff-series",
      name: "FF Series Resources",
      description: "FFX 文本格式",
      version: "1.0.0",
      api_version: 1,
      extensions: [".json", ".csv"],
      file_types: ["FFX_JSON", "FFX_CSV"],
      detection: "content" as const,
      enabled: true,
      builtin: true,
    },
    {
      id: "community",
      name: "Community",
      description: "",
      version: "0.2.0",
      api_version: 1,
      extensions: [".community"],
      file_types: ["COMMUNITY"],
      detection: "extension" as const,
      enabled: false,
      builtin: false,
    },
  ],
  diagnostics: [{ directory: "E:/plugins/broken", message: "清单缺少 entry" }],
};

describe("PluginsPage", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    mocks.api_fetch.mockReset();
    mocks.push_toast.mockReset();
    mocks.api_fetch.mockResolvedValue(SNAPSHOT);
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
          <PluginsPage />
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

  it("展示内置与第三方插件及诊断", async () => {
    await render();
    expect(mocks.api_fetch).toHaveBeenCalledWith("/api/plugins/snapshot", {});
    expect(container.textContent).toContain("FF Series Resources");
    expect(container.textContent).toContain(t("plugins_page.builtin"));
    expect(container.textContent).toContain(t("plugins_page.third_party"));
    expect(container.textContent).toContain("E:/plugins/broken");
    expect(container.textContent).toContain("清单缺少 entry");
  });

  it("刷新按钮要求后端重新扫描插件目录", async () => {
    await render();
    mocks.api_fetch.mockClear();
    await act(async () => button(t("plugins_page.action.reload")).click());
    expect(mocks.api_fetch).toHaveBeenCalledWith("/api/plugins/reload", {});
  });

  it("停用内置插件直接提交", async () => {
    await render();
    await act(async () => button(t("plugins_page.action.disable")).click());
    expect(mocks.api_fetch).toHaveBeenCalledWith("/api/plugins/enabled", {
      id: "ff-series",
      enabled: false,
    });
    expect(mocks.push_toast).toHaveBeenCalledWith("success", t("plugins_page.feedback.disabled"));
  });

  it("启用第三方插件需确认后才提交", async () => {
    await render();
    await act(async () => button(t("plugins_page.action.enable")).click());
    expect(mocks.api_fetch).not.toHaveBeenCalledWith("/api/plugins/enabled", expect.anything());
    expect(document.body.textContent).toContain(
      t("plugins_page.confirm_enable", { NAME: "Community" }),
    );

    await act(async () => button(t("app.action.confirm")).click());
    expect(mocks.api_fetch).toHaveBeenCalledWith("/api/plugins/enabled", {
      id: "community",
      enabled: true,
    });
  });

  it("宿主不可用时说明原因", async () => {
    mocks.api_fetch.mockResolvedValue({ available: false, plugins: [], diagnostics: [] });
    await render();
    expect(container.textContent).toContain(t("plugins_page.unavailable"));
  });

  it("读取失败时提供重试入口", async () => {
    mocks.api_fetch.mockRejectedValueOnce(new Error("offline"));
    await render();
    expect(container.textContent).toContain(t("app.feedback.content_unavailable"));

    mocks.api_fetch.mockResolvedValueOnce(SNAPSHOT);
    await act(async () => button(t("app.action.retry")).click());
    expect(container.textContent).toContain("FF Series Resources");
  });
});
