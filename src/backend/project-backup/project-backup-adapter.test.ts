import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it, vi } from "vitest";

import { ProjectBackupAdapter } from "./project-backup-adapter";

describe("ProjectBackupAdapter", () => {
  it("创建、列出并恢复完整备份", async () => {
    using temp = create_temp();
    const project = write_project(temp.path, "demo.lg", "alpha");
    const adapter = create_adapter(temp.path);
    const entry = await adapter.create(project, "manual");
    expect(entry).toMatchObject({ reason: "manual", app_version: "1.0.0" });
    expect(await adapter.directory_for(project)).toBe(await adapter.directory_for(project));
    expect(await adapter.directory_for(project)).toContain(
      path.join(temp.path, "backups", "projects"),
    );
    expect((await adapter.list(project)).map((item) => item.file)).toEqual([entry!.file]);

    write_project(temp.path, "demo.lg", "changed");
    await adapter.restore(project, entry!.file, async (staged_path) => {
      fs.copyFileSync(staged_path, project);
    });
    expect(fs.readFileSync(project, "utf-8")).toBe("alpha");
  });

  it("把备份错误映射为公开错误码", async () => {
    using temp = create_temp();
    const project = write_project(temp.path, "demo.lg", "alpha");
    const adapter = create_adapter(temp.path);
    const entry = await adapter.create(project, "manual");

    await expect(adapter.materialize(project, "../escape.lg.zip")).rejects.toMatchObject({
      code: "request.validation_failed",
    });
    await expect(adapter.materialize(project, "missing.lg.zip")).rejects.toMatchObject({
      code: "project.snapshot_not_found",
    });

    const backup_path = path.join(await adapter.directory_for(project), entry!.file);
    fs.writeFileSync(backup_path, "broken");
    await expect(
      adapter.restore(project, entry!.file, async () => undefined),
    ).rejects.toMatchObject({ code: "project.snapshot_incompatible" });
  });

  it("定时备份只在内容变化时创建，失败只记录告警", async () => {
    using temp = create_temp();
    const project = write_project(temp.path, "demo.lg", "alpha");
    const warning = vi.fn();
    const adapter = create_adapter(temp.path, { warning }, { interval_ms: 0 });
    expect(await adapter.scheduled(project)).toMatchObject({ reason: "scheduled" });
    expect(await adapter.scheduled(project)).toBeNull(); // 内容未变
    write_project(temp.path, "demo.lg", "alpha-beta");
    expect(await adapter.scheduled(project)).toMatchObject({ reason: "scheduled" });

    const failing = create_adapter(
      temp.path,
      { warning },
      {
        interval_ms: 0,
        database: {
          get_all_meta: async () => ({}),
          export_snapshot: async () => {
            throw new Error("export failed");
          },
        },
      },
    );
    expect(await failing.scheduled(write_project(temp.path, "other.lg", "alpha"))).toBeNull();
    expect(warning).toHaveBeenCalledWith(
      "Scheduled project backup failed.",
      expect.objectContaining({ error: expect.any(Error) }),
    );
  });

  it("关闭时所有入口都返回空", async () => {
    using temp = create_temp();
    const project = write_project(temp.path, "demo.lg", "alpha");
    const adapter = create_adapter(temp.path, undefined, { enabled: false });
    expect(await adapter.create(project, "manual")).toBeNull();
    expect(await adapter.scheduled(project)).toBeNull();
    expect(await adapter.list(project)).toEqual([]);
  });
});

function create_temp() {
  return fs.mkdtempDisposableSync(path.join(os.tmpdir(), "lg-project-backup-"));
}

function write_project(root: string, name: string, text: string): string {
  const file = path.join(root, name);
  fs.writeFileSync(file, text, "utf-8");
  return file;
}

function create_adapter(
  root: string,
  log: { warning: (message: string, payload?: unknown) => void } = { warning: () => undefined },
  overrides: {
    enabled?: boolean;
    interval_ms?: number;
    database?: {
      get_all_meta: () => Promise<Record<string, unknown>>;
      export_snapshot: (source: string, target: string) => Promise<void>;
    };
  } = {},
): ProjectBackupAdapter {
  return new ProjectBackupAdapter({
    paths: {
      get_user_data_path: (...parts: string[]) => path.join(root, "backups", ...parts.slice(1)),
    },
    database: overrides.database ?? {
      get_all_meta: async () => ({}),
      export_snapshot: async (source, target) => {
        fs.copyFileSync(source, target);
      },
    },
    metadata: { read_version_or_default: () => "1.0.0" },
    log: log as never,
    ...(overrides.enabled === undefined ? {} : { enabled: overrides.enabled }),
    ...(overrides.interval_ms === undefined ? {} : { interval_ms: overrides.interval_ms }),
  });
}
