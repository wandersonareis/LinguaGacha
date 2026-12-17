import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { ZipBuffer, ZipEntry, createZipArchiveSync } from "node:zlib";

import { describe, expect, it, vi } from "vitest";

import { default_native_fs } from "../../native/native-fs";
import { BackupKit } from "./service";

describe("BackupKit", () => {
  it("创建归档、去重同内容并恢复完整文件", async () => {
    using temp = create_temp();
    const source = write_source(temp.path, "project.lg", "alpha");
    const kit = create_kit(temp.path, source);
    const first = await kit.create({ reason: "manual" });
    expect(first).toMatchObject({
      reason: "manual",
      size: expect.any(Number),
      digest: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect(fs.existsSync(path.join(temp.path, "backups", first!.file))).toBe(true);

    const duplicate = await kit.create({ reason: "before-restore" });
    expect(duplicate?.file).toBe(first!.file);
    expect(await kit.list()).toHaveLength(1);

    write_source(temp.path, "project.lg", "restored");
    const replaced = vi.fn(async (staged_path: string) => {
      fs.copyFileSync(staged_path, source);
    });
    await kit.restore(first!.file, replaced);
    expect(replaced).toHaveBeenCalledTimes(1);
    expect(fs.readFileSync(source, "utf-8")).toBe("alpha");
    expect(fs.readdirSync(path.join(temp.path, "backups"))).not.toContainEqual(
      expect.stringContaining("restore.tmp"),
    );
  });

  it("到期且内容变化时才创建定时备份", async () => {
    using temp = create_temp();
    const source = write_source(temp.path, "project.lg", "alpha");
    let now = Date.parse("2026-01-01T00:00:00.000Z");
    const kit = create_kit(temp.path, source, () => new Date((now += 1_000)));
    expect(await kit.create_if_due({ interval_ms: 60_000 })).toMatchObject({
      reason: "scheduled",
    });
    now += 30_000;
    expect(await kit.create_if_due({ interval_ms: 60_000 })).toBeNull();
    now += 120_000;
    expect(await kit.create_if_due({ interval_ms: 60_000 })).toBeNull(); // 内容未变
    write_source(temp.path, "project.lg", "alpha-beta");
    expect(await kit.create_if_due({ interval_ms: 60_000 })).toMatchObject({
      reason: "scheduled",
    });
    expect(await kit.list()).toHaveLength(2);
  });

  it("保留策略保护锚点并只裁剪普通备份", async () => {
    using temp = create_temp();
    const source = write_source(temp.path, "project.lg", "alpha");
    let now = Date.parse("2026-01-01T00:00:00.000Z");
    const kit = create_kit(temp.path, source, () => new Date((now += 1_000)));
    const anchored = await kit.create({ reason: "before-agent-apply", task: "task-a" });
    expect(anchored).toMatchObject({ anchor: true, protected: true });
    const created: string[] = [];
    for (const text of ["beta", "gamma!!", "delta!!!!"]) {
      write_source(temp.path, "project.lg", text);
      const entry = await kit.create({ reason: "manual", dedup: false, limit: 3 });
      created.push(entry!.file);
    }
    const entries = await kit.list();
    expect(entries).toHaveLength(3); // 保护项 + 最新两个普通项
    expect(entries.some((entry) => entry.file === anchored!.file)).toBe(true);
    expect(entries.some((entry) => entry.file === created[0])).toBe(false);
  });

  it("旧版未压缩 .lg 备份复制后恢复，不消耗备份本身", async () => {
    using temp = create_temp();
    const source = write_source(temp.path, "project.lg", "alpha");
    const directory = path.join(temp.path, "backups");
    fs.mkdirSync(directory, { recursive: true });
    const legacy = path.join(directory, "legacy.lg");
    fs.writeFileSync(legacy, "legacy", "utf-8");
    const kit = create_kit(temp.path, source);
    await kit.restore("legacy.lg", async (staged_path) => {
      fs.copyFileSync(staged_path, source);
    });
    expect(fs.readFileSync(source, "utf-8")).toBe("legacy");
    expect(fs.existsSync(legacy)).toBe(true);
  });

  it("旧版 deflate 归档仍可恢复，新备份写入 zstd 条目", async () => {
    using temp = create_temp();
    // 体量需大于压缩头开销，条目才不会回退 store。
    const legacy_text = "宿命の剣は魔法の王国を語る。".repeat(20_000);
    const source = write_source(temp.path, "project.lg", legacy_text);
    const directory = path.join(temp.path, "backups");
    fs.mkdirSync(directory, { recursive: true });
    // 手工构造 jszip/node:zlib 时代的 deflate 归档，读取须按条目方法透明解压。
    const legacy_archive = path.join(directory, "2026-01-01T00-00-00-000Z_manual.lg.zip");
    fs.writeFileSync(
      legacy_archive,
      Buffer.concat([
        ...createZipArchiveSync([ZipEntry.createSync("project.lg", Buffer.from(legacy_text), {
          method: "deflate",
        })]),
      ]),
    );
    const kit = create_kit(temp.path, source);
    await kit.restore(path.basename(legacy_archive), async (staged_path) => {
      fs.copyFileSync(staged_path, source);
    });
    expect(fs.readFileSync(source, "utf-8")).toBe(legacy_text);

    const created = await kit.create();
    const archive_bytes = fs.readFileSync(path.join(directory, created!.file));
    const entry = [...new ZipBuffer(archive_bytes).values()].find((candidate) => candidate.isFile);
    expect(entry!.method).toBe(93); // zstd 条目（方法 93）：新备份统一 zstd，旧版 deflate(8) 仅保留读取兼容。
  });

  it("拒绝越界文件名和损坏归档", async () => {
    using temp = create_temp();
    const source = write_source(temp.path, "project.lg", "alpha");
    const kit = create_kit(temp.path, source);
    const created = await kit.create();
    await expect(kit.restore("../project.lg", vi.fn())).rejects.toMatchObject({
      code: "backup.invalid_file",
    });
    fs.writeFileSync(path.join(temp.path, "backups", created!.file), "broken");
    await expect(kit.restore(created!.file, vi.fn())).rejects.toMatchObject({
      code: "backup.corrupt",
    });
  });

  it("恢复钩子失败时报告 restore_failed 并清理临时文件", async () => {
    using temp = create_temp();
    const source = write_source(temp.path, "project.lg", "alpha");
    const kit = create_kit(temp.path, source);
    const created = await kit.create();
    await expect(
      kit.restore(created!.file, async () => {
        throw new Error("replace failed");
      }),
    ).rejects.toMatchObject({ code: "backup.restore_failed" });
    expect(fs.readdirSync(path.join(temp.path, "backups"))).not.toContainEqual(
      expect.stringContaining("restore.tmp"),
    );
  });
});

function create_temp() {
  return fs.mkdtempDisposableSync(path.join(os.tmpdir(), "lg-backup-kit-"));
}

function create_kit(root: string, source: string, now?: () => Date): BackupKit {
  return new BackupKit({
    source_path: source,
    directory: path.join(root, "backups"),
    fs: default_native_fs,
    export_source: async (source_path, target_path) => {
      fs.copyFileSync(source_path, target_path);
    },
    ...(now === undefined ? {} : { now }),
    app_version: () => "1.0.0",
  });
}

function write_source(root: string, name: string, text: string): string {
  const file = path.join(root, name);
  fs.writeFileSync(file, text, "utf-8");
  return file;
}
