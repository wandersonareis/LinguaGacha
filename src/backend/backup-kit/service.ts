import { randomUUID } from "node:crypto";
import path from "node:path";

import { backup_file_name, digest_lg, materialize_backup, write_backup_archive } from "./archive";
import { BackupKitError } from "./errors";
import {
  is_direct_backup_file,
  read_backup_manifest,
  read_entry_from_file,
  write_backup_manifest,
} from "./manifest";
import type {
  BackupCreateOptions,
  BackupDescription,
  BackupDueOptions,
  BackupEntry,
  BackupKitOptions,
  BackupRestoreHook,
} from "./types";

const DEFAULT_REASON = "manual";
const SCHEDULED_REASON = "scheduled";

/**
 * 宿主无关的项目备份能力。
 *
 * - 只通过 `export_source` 取得一致快照，不解释数据库或工程结构。
 * - 只通过 `BackupFileSystem` 访问磁盘，不依赖宿主 IO 实现。
 * - 备份是归档内的完整 `.lg`；恢复只把归档还原为可替换文件，
 *   是否关闭连接、替换文件和刷新缓存由宿主的 `replace` 决定。
 *
 * 该模块不持有运行锁、不创建定时器、不读取宿主设置，调用方负责并发与生命周期。
 */
export class BackupKit {
  private readonly source_path: string;
  private readonly directory: string;
  private readonly fs: BackupKitOptions["fs"];
  private readonly export_source: BackupKitOptions["export_source"];
  private readonly now: () => Date;
  private readonly app_version: () => string;
  private readonly compression_level: number | undefined;

  public constructor(options: BackupKitOptions) {
    this.source_path = path.resolve(options.source_path);
    this.directory = path.resolve(options.directory);
    this.fs = options.fs;
    this.export_source = options.export_source;
    this.now = options.now ?? (() => new Date());
    this.app_version = options.app_version ?? (() => "");
    this.compression_level = options.compression_level;
  }

  /** 创建或复用同一内容指纹的备份；关闭时返回 null。 */
  public async create(options: BackupCreateOptions = {}): Promise<BackupEntry | null> {
    if (!this.fs.exists(this.source_path)) {
      throw new BackupKitError("backup.export_failed", "The project file does not exist.");
    }
    this.fs.make_dir(this.directory);
    const reason = options.reason ?? DEFAULT_REASON;
    const task = options.task ?? null;
    let entries = await this.list();
    // 新任务开始时只释放其它任务的锚点，旧文件仍进入普通保留池。
    if (task !== null) {
      entries = entries.map((entry) =>
        entry.task !== null && entry.task !== task
          ? { ...entry, anchor: false, protected: false }
          : entry,
      );
    }

    const anchor =
      options.anchor === true ||
      (task !== null && !entries.some((entry) => entry.task === task && entry.anchor));
    const protected_entry = options.protected === true || anchor;
    const fingerprint = this.read_fingerprint();

    if (options.dedup !== false) {
      const duplicate = entries.find(
        (entry) => entry.source_fingerprint !== "" && entry.source_fingerprint === fingerprint,
      );
      if (duplicate !== undefined) {
        const promoted: BackupEntry = {
          ...duplicate,
          task: task ?? duplicate.task,
          anchor: duplicate.anchor || anchor,
          protected: duplicate.protected || protected_entry,
        };
        const next = entries.map((entry) => (entry.file === duplicate.file ? promoted : entry));
        this.persist_reduced(next, options.limit);
        return promoted;
      }
    }

    const created_at = this.now();
    const file = this.unique_file_name(backup_file_name(created_at, reason));
    const target_path = path.join(this.directory, file);
    const temporary_lg_path = path.join(this.directory, `.${file}.tmp.lg`);
    const temporary_archive_path = path.join(this.directory, `.${file}.tmp`);
    let digest: string;
    try {
      await this.export_source(this.source_path, temporary_lg_path);
      digest = digest_lg(this.fs, temporary_lg_path);
      await write_backup_archive(
        this.fs,
        temporary_lg_path,
        temporary_archive_path,
        this.compression_level,
      );
      this.replace_file(temporary_archive_path, target_path);
    } catch (cause) {
      throw new BackupKitError("backup.export_failed", "The project backup could not be created.", {
        cause,
      });
    } finally {
      this.remove_quietly(temporary_lg_path);
      this.remove_quietly(temporary_archive_path);
    }

    const entry: BackupEntry = {
      file,
      created_at: created_at.toISOString(),
      reason,
      app_version: this.app_version(),
      size: this.fs.stat(target_path).size,
      source_fingerprint: fingerprint,
      digest,
      protected: protected_entry,
      anchor,
      task,
    };
    this.persist_reduced([entry, ...entries], options.limit);
    return entry;
  }

  /** 到期且源内容变化时创建 scheduled 备份；未到期或内容未变返回 null。 */
  public async create_if_due(options: BackupDueOptions): Promise<BackupEntry | null> {
    const entries = await this.list();
    const latest = entries[0];
    if (
      latest !== undefined &&
      this.now().getTime() - Date.parse(latest.created_at) < options.interval_ms
    ) {
      return null;
    }
    const fingerprint = this.read_fingerprint();
    if (
      latest !== undefined &&
      latest.source_fingerprint !== "" &&
      latest.source_fingerprint === fingerprint
    ) {
      return null;
    }
    return this.create({
      reason: SCHEDULED_REASON,
      dedup: false,
      ...(options.limit === undefined ? {} : { limit: options.limit }),
    });
  }

  /** manifest 丢失时回退到目录扫描，保证手工拷贝的备份仍可见。 */
  public async list(): Promise<BackupEntry[]> {
    const manifest = read_backup_manifest(this.fs, this.directory);
    const entries = new Map((manifest?.entries ?? []).map((entry) => [entry.file, entry]));
    if (this.fs.exists(this.directory)) {
      for (const dirent of this.fs.read_dirents(this.directory)) {
        if (!dirent.isFile() || !is_direct_backup_file(dirent.name)) continue;
        if (!entries.has(dirent.name))
          entries.set(dirent.name, read_entry_from_file(this.fs, this.directory, dirent.name));
      }
    }
    return [...entries.values()]
      .filter((entry) => this.fs.exists(path.join(this.directory, entry.file)))
      .sort((left, right) => right.created_at.localeCompare(left.created_at));
  }

  public async describe(): Promise<BackupDescription> {
    const entries = await this.list();
    return { directory: this.directory, latest: entries[0] ?? null, count: entries.length };
  }

  /** limit <= 0 表示不做数量限制；保护项始终保留。 */
  public async prune(limit: number): Promise<void> {
    const entries = await this.list();
    const kept = this.retain(entries, limit);
    this.write_manifest(kept);
  }

  /** 删除单个备份；文件已不存在时仍清理 manifest。 */
  public async remove(file: unknown): Promise<void> {
    const { file_path } = this.resolve(file);
    this.remove_quietly(file_path);
    const entries = (await this.list()).filter((entry) => entry.file !== file);
    this.write_manifest(entries);
  }

  /** 解出可替换的 `.lg`；调用方在 `finally` 执行 `cleanup`。 */
  public async materialize(
    file: unknown,
  ): Promise<{ entry: BackupEntry; path: string; cleanup: () => void }> {
    const { entry, file_path } = this.resolve(file);
    const materialized = await materialize_backup(this.fs, file_path, this.directory);
    return { entry, ...materialized };
  }

  /** 校验归档后交给宿主的替换钩子；替换成功才结束。 */
  public async restore(file: unknown, replace: BackupRestoreHook): Promise<BackupEntry> {
    const materialized = await this.materialize(file);
    try {
      if (
        materialized.entry.digest !== "" &&
        digest_lg(this.fs, materialized.path) !== materialized.entry.digest
      ) {
        throw new BackupKitError("backup.corrupt", "The backup content does not match its digest.");
      }
      try {
        await replace(materialized.path);
      } catch (cause) {
        throw new BackupKitError("backup.restore_failed", "The backup could not be restored.", {
          cause,
        });
      }
      return materialized.entry;
    } finally {
      materialized.cleanup();
    }
  }

  /** 只允许备份目录内的直接备份文件名。 */
  public resolve(file: unknown): { entry: BackupEntry; file_path: string } {
    if (typeof file !== "string" || !is_direct_backup_file(file)) {
      throw new BackupKitError("backup.invalid_file", "The backup file name is not valid.");
    }
    const file_path = path.join(this.directory, file);
    if (!this.fs.exists(file_path)) {
      throw new BackupKitError("backup.not_found", "The backup file does not exist.");
    }
    const entry =
      read_backup_manifest(this.fs, this.directory)?.entries.find(
        (candidate) => candidate.file === file,
      ) ?? read_entry_from_file(this.fs, this.directory, file);
    return { entry, file_path };
  }

  /** 源文件与 SQLite 副文件共同决定内容指纹，避免只改 WAL 时漏备份。 */
  private read_fingerprint(): string {
    const parts: number[] = [];
    for (const file_path of [
      this.source_path,
      `${this.source_path}-wal`,
      `${this.source_path}-shm`,
    ]) {
      if (!this.fs.exists(file_path)) continue;
      const stat = this.fs.stat(file_path);
      parts.push(stat.size, Math.trunc(stat.mtimeMs));
    }
    return parts.join(":");
  }

  private unique_file_name(file: string): string {
    if (!this.fs.exists(path.join(this.directory, file))) return file;
    const index = file.lastIndexOf(".lg.zip");
    return `${file.slice(0, index)}-${randomUUID().slice(0, 8)}${file.slice(index)}`;
  }

  /** 替换目标时先删旧文件，Windows 上的改动窗口最小。 */
  private replace_file(source_path: string, target_path: string): void {
    this.remove_quietly(target_path);
    this.fs.rename(source_path, target_path);
  }

  private persist_reduced(entries: readonly BackupEntry[], limit: number | undefined): void {
    this.write_manifest(this.retain(entries, limit));
  }

  /** 保留保护项和最新的 limit 个普通项，并删除其余文件。 */
  private retain(entries: readonly BackupEntry[], limit: number | undefined): BackupEntry[] {
    if (limit === undefined || limit <= 0) return [...entries];
    const sorted = [...entries].sort((left, right) =>
      right.created_at.localeCompare(left.created_at),
    );
    const protected_entries = sorted.filter((entry) => entry.protected || entry.anchor);
    const ordinary = sorted.filter((entry) => !entry.protected && !entry.anchor);
    const kept = [
      ...protected_entries,
      ...ordinary.slice(0, Math.max(0, limit - protected_entries.length)),
    ];
    const kept_files = new Set(kept.map((entry) => entry.file));
    for (const entry of sorted) {
      if (!kept_files.has(entry.file)) this.remove_quietly(path.join(this.directory, entry.file));
    }
    return kept.sort((left, right) => right.created_at.localeCompare(left.created_at));
  }

  /** manifest 是派生产物，写入失败只影响下次列表的回退路径。 */
  private write_manifest(entries: readonly BackupEntry[]): void {
    try {
      write_backup_manifest(this.fs, this.directory, this.source_path, entries);
    } catch {
      // 备份文件仍然可用，目录扫描会重新发现它们。
    }
  }

  private remove_quietly(file_path: string): void {
    try {
      this.fs.unlink(file_path, { force: true });
    } catch {
      // 清理失败不改变已经提交的结果。
    }
  }
}
