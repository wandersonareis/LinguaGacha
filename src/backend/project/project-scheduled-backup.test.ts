import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it, vi } from "vitest";

import { ProjectDatabase } from "../database/database-operations";
import { ProjectScheduledBackupService } from "./project-scheduled-backup";

/** 只替换设置读取与日志，数据库使用真实 `.lg`。 */
function create_service(
  database: ProjectDatabase,
  project_backup_directory: string,
): ProjectScheduledBackupService {
  return new ProjectScheduledBackupService(
    database,
    {
      read_setting: () => ({
        project_backup_interval_hours: 1,
        project_backup_directory,
      }),
    },
    { read_version_or_default: () => "1.2.3" },
    { warning: vi.fn() },
  );
}

describe("ProjectScheduledBackupService", () => {
  it("按间隔和内容创建完整 .lg，跳过重复内容并允许目录扫描", async () => {
    using temp = fs.mkdtempDisposableSync(path.join(os.tmpdir(), "lg-scheduled-backup-"));
    const database = new ProjectDatabase("1.2.3");
    const project = path.join(temp.path, "demo.lg");
    await database.create_project(project, (writer) => {
      writer.set_items(project, [
        {
          src: "Hello",
          dst: "Old",
          name_src: "",
          name_dst: "",
          file_path: "demo.txt",
          row: 0,
          status: "PROCESSED",
        },
      ]);
    });
    const backups = path.join(temp.path, "backups");
    fs.mkdirSync(backups);
    const service = create_service(database, backups);
    try {
      const first = await service.create_if_due(project);
      expect(first).not.toBeNull();
      expect(first!.file).toMatch(/\.lg\.zip$/u);
      expect((await service.list(project)).map((entry) => entry.file)).toContain(first!.file);
      expect(await service.describe(project)).toMatchObject({
        count: 1,
        latest: { file: first!.file },
      });

      // 让间隔过期但内容不变：仍不创建新文件。
      const directory = await service.resolve_directory(project);
      expect(directory.startsWith(backups)).toBe(true);
      const manifest_path = path.join(directory, "manifest.json");
      const manifest = JSON.parse(fs.readFileSync(manifest_path, "utf8"));
      manifest.entries[0].created_at = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
      fs.writeFileSync(manifest_path, JSON.stringify(manifest));
      await expect(service.create_if_due(project)).resolves.toBeNull();
      expect(await service.list(project)).toHaveLength(1);

      // 内容变化后再到期，创建第二份全量备份。
      await database.transaction(project, (writer) => {
        writer.patch_item_translation_fields(project, [
          { item_id: 1, next: { dst: "New", name_dst: "", status: "PROCESSED" } },
        ]);
      });
      const second = await service.create_if_due(project);
      expect(second).not.toBeNull();
      expect(await service.list(project)).toHaveLength(2);

      await expect(service.resolve(project, "../manifest.json")).rejects.toThrow(
        expect.objectContaining({ code: "request.validation_failed" }),
      );
      await expect(service.resolve(project, "missing.lg")).rejects.toThrow(
        expect.objectContaining({ code: "project.snapshot_not_found" }),
      );
    } finally {
      await database.close();
    }
  });

  it("工程目录优先于应用默认，工程路径不可用时按级回退且不改写 meta", async () => {
    using temp = fs.mkdtempDisposableSync(path.join(os.tmpdir(), "lg-scheduled-fallback-"));
    const database = new ProjectDatabase("1.2.3");
    const project = path.join(temp.path, "demo.lg");
    await database.create_project(project, (writer) => {
      writer.set_items(project, [
        {
          src: "Hello",
          dst: "Old",
          name_src: "",
          name_dst: "",
          file_path: "demo.txt",
          row: 0,
          status: "PROCESSED",
        },
      ]);
    });
    const project_backups = path.join(temp.path, "project-backups");
    const app_backups = path.join(temp.path, "app-backups");
    const missing = path.join(temp.path, "missing");
    fs.mkdirSync(project_backups);
    fs.mkdirSync(app_backups);
    const service = create_service(database, app_backups);
    try {
      await database.transaction(project, (writer) => {
        writer.upsert_meta_entries(project, { project_backup_directory: project_backups });
      });
      expect((await service.resolve_directory(project)).startsWith(project_backups)).toBe(true);

      await database.transaction(project, (writer) => {
        writer.upsert_meta_entries(project, { project_backup_directory: missing });
      });
      expect((await service.resolve_directory(project)).startsWith(app_backups)).toBe(true);

      const unavailable_app = create_service(database, missing);
      expect((await unavailable_app.resolve_directory(project)).startsWith(temp.path)).toBe(true);
      expect((await database.get_all_meta(project))["project_backup_directory"]).toBe(missing);
    } finally {
      await database.close();
    }
  });
});
