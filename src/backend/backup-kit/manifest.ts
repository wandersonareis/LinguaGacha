import path from "node:path";

import { is_backup_file, read_reason_from_file } from "./archive";
import type { BackupEntry, BackupFileSystem } from "./types";

export const BACKUP_MANIFEST_FILE = "manifest.json";
const BACKUP_MANIFEST_VERSION = 1;

export type BackupManifest = Readonly<{
  version: number;
  source_path: string;
  entries: readonly BackupEntry[];
}>;

/** 读取 manifest；损坏或缺失时返回 null，让列表回退到目录扫描。 */
export function read_backup_manifest(
  fs: BackupFileSystem,
  directory: string,
): BackupManifest | null {
  const manifest_path = path.join(directory, BACKUP_MANIFEST_FILE);
  if (!fs.exists(manifest_path)) return null;
  try {
    const value: unknown = JSON.parse(fs.read_text_file(manifest_path));
    if (typeof value !== "object" || value === null) return null;
    const record = value as Record<string, unknown>;
    if (record["version"] !== BACKUP_MANIFEST_VERSION || !Array.isArray(record["entries"]))
      return null;
    const entries = record["entries"]
      .map(normalize_entry)
      .filter((entry): entry is BackupEntry => entry !== null);
    return {
      version: BACKUP_MANIFEST_VERSION,
      source_path: typeof record["source_path"] === "string" ? record["source_path"] : "",
      entries,
    };
  } catch {
    return null;
  }
}

/** manifest 是派生产物；写入失败不应让已经落盘的备份消失。 */
export function write_backup_manifest(
  fs: BackupFileSystem,
  directory: string,
  source_path: string,
  entries: readonly BackupEntry[],
): void {
  fs.write_file_atomic(
    path.join(directory, BACKUP_MANIFEST_FILE),
    JSON.stringify(
      {
        version: BACKUP_MANIFEST_VERSION,
        source_path,
        entries: [...entries].sort((left, right) =>
          right.created_at.localeCompare(left.created_at),
        ),
      } satisfies BackupManifest,
      null,
      2,
    ),
  );
}

/** 从目录条目补齐 manifest 未记录的文件，兼容手工拷贝和旧版本备份。 */
export function read_entry_from_file(
  fs: BackupFileSystem,
  directory: string,
  file: string,
): BackupEntry {
  const stat = fs.stat(path.join(directory, file));
  return {
    file,
    created_at: new Date(stat.mtimeMs).toISOString(),
    reason: read_reason_from_file(file) ?? "unknown",
    app_version: "",
    size: stat.size,
    source_fingerprint: "",
    digest: "",
    protected: false,
    anchor: false,
    task: null,
  };
}

/** 文件名必须是备份目录内的直接备份文件，防止 manifest 或请求越界。 */
export function is_direct_backup_file(file: string): boolean {
  return (
    file !== "" &&
    path.basename(file) === file &&
    !file.includes("\0") &&
    !file.startsWith(".") &&
    is_backup_file(file)
  );
}

function normalize_entry(value: unknown): BackupEntry | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  const file = record["file"];
  if (typeof file !== "string" || !is_direct_backup_file(file)) return null;
  return {
    file,
    created_at: read_text(record["created_at"]),
    reason: read_text(record["reason"]) || read_reason_from_file(file) || "unknown",
    app_version: read_text(record["app_version"]),
    size: read_number(record["size"]),
    source_fingerprint: read_text(record["source_fingerprint"]),
    digest: read_text(record["digest"]),
    protected: record["protected"] === true,
    anchor: record["anchor"] === true,
    task: typeof record["task"] === "string" ? record["task"] : null,
  };
}

function read_text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function read_number(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}
