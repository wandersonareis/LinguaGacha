import { createHash, randomUUID } from "node:crypto";
import path from "node:path";

import { ZipBuffer, ZipEntry, createZipArchiveSync } from "node:zlib";

import { BackupKitError } from "./errors";
import type { BackupFileSystem } from "./types";

/** 备份文件同时兼容旧版未压缩 `.lg` 和压缩包 `.lg.zip`。 */
export const BACKUP_SOURCE_SUFFIX = ".lg";
export const BACKUP_ARCHIVE_SUFFIX = ".lg.zip";

export function is_backup_file(file: string): boolean {
  return file.endsWith(BACKUP_SOURCE_SUFFIX) || file.endsWith(BACKUP_ARCHIVE_SUFFIX);
}

export function is_backup_archive(file: string): boolean {
  return file.endsWith(BACKUP_ARCHIVE_SUFFIX);
}

/** 文件名中的 reason 段；旧 `.lg` 与 `.lg.zip` 都能解析。 */
export function read_reason_from_file(file: string): string | null {
  const match = /_([a-z0-9-]+)\.lg(?:\.zip)?$/iu.exec(file);
  return match?.[1] ?? null;
}

/** 只保留文件名安全字符；空值回退到 manual。 */
export function sanitize_reason(reason: string): string {
  const normalized = reason
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/gu, "-")
    .replace(/^-+|-+$/gu, "");
  return normalized === "" ? "manual" : normalized;
}

export function backup_file_name(created_at: Date, reason: string): string {
  const stamp = created_at.toISOString().replace(/[:.]/gu, "-");
  return `${stamp}_${sanitize_reason(reason)}${BACKUP_ARCHIVE_SUFFIX}`;
}

/** 归档只承载一个 `.lg`；新备份统一 zstd：压缩比与速度均优于 deflate，缩短写前备份的阻塞时间。 */
export async function write_backup_archive(
  fs: BackupFileSystem,
  source_lg_path: string,
  target_archive_path: string,
): Promise<void> {
  const archive = createZipArchiveSync([
    // 读取按条目方法透明解压，旧版 deflate 归档仍可恢复；待存量备份淘汰后可移除该兼容读取。
    ZipEntry.createSync(path.basename(source_lg_path), fs.read_file(source_lg_path), {
      method: "zstd",
    }),
  ]);
  fs.write_file_atomic(target_archive_path, Buffer.concat([...archive]));
}

/** 取出归档内的 `.lg`；缺失条目或损坏归档都按损坏备份处理。 */
export async function read_backup_archive(
  fs: BackupFileSystem,
  archive_path: string,
  target_lg_path: string,
): Promise<void> {
  let content: Buffer;
  try {
    const archive = new ZipBuffer(fs.read_file(archive_path));
    const entry = [...archive.values()].find(
      (candidate) => candidate.isFile && candidate.name.endsWith(BACKUP_SOURCE_SUFFIX),
    );
    if (entry === undefined) {
      throw new BackupKitError(
        "backup.corrupt",
        "The backup archive does not contain a project file.",
      );
    }
    content = entry.contentSync();
  } catch (error) {
    if (error instanceof BackupKitError) throw error;
    throw new BackupKitError("backup.corrupt", "The backup archive could not be read.", {
      cause: error,
    });
  }
  try {
    fs.write_file_atomic(target_lg_path, content);
  } catch (cause) {
    throw new BackupKitError("backup.corrupt", "The backup archive could not be extracted.", {
      cause,
    });
  }
}

/**
 * 把备份还原为可直接替换的 `.lg`。压缩包解压或旧 `.lg` 复制到同目录临时文件，
 * 保证宿主的替换动作不会消耗备份本身。调用方必须在 `finally` 执行 `cleanup`。
 */
export async function materialize_backup(
  fs: BackupFileSystem,
  file_path: string,
  temp_directory: string,
): Promise<{ path: string; cleanup: () => void }> {
  const temporary_path = path.join(temp_directory, `.${randomUUID()}.restore.tmp.lg`);
  try {
    if (is_backup_archive(file_path)) {
      await read_backup_archive(fs, file_path, temporary_path);
    } else {
      fs.copy_file(file_path, temporary_path);
    }
  } catch (error) {
    cleanup_best_effort(fs, temporary_path);
    throw error;
  }
  return {
    path: temporary_path,
    cleanup: () => cleanup_best_effort(fs, temporary_path),
  };
}

/** 备份摘要只覆盖 `.lg` 字节，压缩包本身不参与校验。 */
export function digest_lg(fs: BackupFileSystem, lg_path: string): string {
  return createHash("sha256").update(fs.read_file(lg_path)).digest("hex");
}

function cleanup_best_effort(fs: BackupFileSystem, file_path: string): void {
  try {
    fs.unlink(file_path, { force: true });
  } catch {
    // 清理失败不覆盖已经发生的原始结果。
  }
}
