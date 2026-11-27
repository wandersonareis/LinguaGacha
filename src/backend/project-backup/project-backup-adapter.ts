import { createHash } from "node:crypto";
import path from "node:path";

import type { AppMetadataService } from "../app/app-metadata-service";
import type { AppPathService } from "../app/app-path-service";
import type { ProjectDatabase } from "../database/database-operations";
import type { LogWriter } from "../log/log-manager";
import { default_native_fs, type NativeFs } from "../../native/native-fs";
import { AppError } from "../../shared/error";
import { read_project_storage_settings } from "../../domain/project-settings";
import { resolve_available_directory } from "../file/shared/directory-availability";
import {
  BackupKit,
  BackupKitError,
  type BackupCreateOptions,
  type BackupDescription,
  type BackupEntry,
  type BackupRestoreHook,
} from "../backup-kit";

/** 备份动作由宿主定义；backup-kit 只把它们当文件名的一部分。 */
export const PROJECT_BACKUP_REASONS = [
  "manual",
  "scheduled",
  "before-restore",
  "before-project-migration",
  "before-agent-apply",
  "before-batch-translation",
] as const;

export type ProjectBackupReason = (typeof PROJECT_BACKUP_REASONS)[number];

export type ProjectBackupAdapterOptions = Readonly<{
  paths: Pick<AppPathService, "get_user_data_path">;
  database: Pick<ProjectDatabase, "export_snapshot" | "get_all_meta">;
  metadata: Pick<AppMetadataService, "read_version_or_default">;
  log: Pick<LogWriter, "warning">;
  native_fs?: NativeFs;
  enabled?: boolean;
  interval_ms?: number;
  limit?: number;
  root_directory?: string; // 测试或用户自定义备份根目录。
}>;

const DEFAULT_INTERVAL_MS = 6 * 60 * 60 * 1000;
const DEFAULT_LIMIT = 20;
const BACKUP_ROOT = ["backups", "projects"] as const;

/**
 * 把 backup-kit 接到 LinguaGacha 的薄适配层。
 *
 * 只负责：解析备份目录、把 `ProjectDatabase.export_snapshot` 作为导出入口、
 * 把 kit 错误映射为公开 AppError。项目生命周期、锁与缓存刷新由调用方决定。
 */
export class ProjectBackupAdapter {
  private readonly native_fs: NativeFs;
  private readonly interval_ms: number;
  private readonly limit: number;
  public readonly enabled: boolean;

  public constructor(private readonly options: ProjectBackupAdapterOptions) {
    this.native_fs = options.native_fs ?? default_native_fs;
    this.enabled = options.enabled ?? true;
    this.interval_ms = options.interval_ms ?? DEFAULT_INTERVAL_MS;
    this.limit = options.limit ?? DEFAULT_LIMIT;
  }

  /** 工程覆盖优先；目录不可用时回退到默认根目录。 */
  public async directory_for(project_path: string): Promise<string> {
    const meta = await this.options.database.get_all_meta(project_path);
    const configured = read_project_storage_settings(meta).project_backup_directory;
    const available = resolve_available_directory([configured], this.native_fs);
    if (configured !== "" && available === undefined) {
      this.options.log.warning("Project backup directory is unavailable; using the default root.", {
        context: { configured },
      });
    }
    const identity = this.native_fs.to_identity_path(path.resolve(project_path));
    const hash = createHash("sha256").update(identity).digest("hex").slice(0, 8);
    const base = sanitize_name(path.basename(project_path, path.extname(project_path)));
    const root =
      available ??
      this.options.root_directory ??
      this.options.paths.get_user_data_path(...BACKUP_ROOT);
    return path.join(root, `${base || "project"}-${hash}`);
  }

  /** 手动或安全备份；失败必须阻断依赖它的写操作。 */
  public async create(
    project_path: string,
    reason: ProjectBackupReason,
    options: Omit<BackupCreateOptions, "reason"> = {},
  ): Promise<BackupEntry | null> {
    if (!this.enabled) return null;
    try {
      const kit = await this.kit(project_path);
      return await kit.create({
        ...options,
        reason,
        ...(options.limit === undefined ? { limit: this.limit } : {}),
      });
    } catch (error) {
      throw map_backup_error(error, "create");
    }
  }

  /** 定时备份只记录告警，不影响当前项目操作。 */
  public async scheduled(project_path: string): Promise<BackupEntry | null> {
    if (!this.enabled) return null;
    try {
      const kit = await this.kit(project_path);
      return await kit.create_if_due({
        interval_ms: this.interval_ms,
        limit: this.limit,
      });
    } catch (error) {
      this.options.log.warning("Scheduled project backup failed.", { error });
      return null;
    }
  }

  public async list(project_path: string): Promise<BackupEntry[]> {
    const kit = await this.kit(project_path);
    return await kit.list();
  }

  public async describe(project_path: string): Promise<BackupDescription> {
    const kit = await this.kit(project_path);
    return await kit.describe();
  }

  public async materialize(
    project_path: string,
    file: unknown,
  ): Promise<{ entry: BackupEntry; path: string; cleanup: () => void }> {
    try {
      const kit = await this.kit(project_path);
      return await kit.materialize(file);
    } catch (error) {
      throw map_backup_error(error, "restore");
    }
  }

  /** 恢复只负责还原归档；替换文件与刷新项目由调用方通过 `replace` 完成。 */
  public async restore(
    project_path: string,
    file: unknown,
    replace: BackupRestoreHook,
  ): Promise<BackupEntry> {
    try {
      const kit = await this.kit(project_path);
      return await kit.restore(file, replace);
    } catch (error) {
      throw map_backup_error(error, "restore");
    }
  }

  public async remove(project_path: string, file: unknown): Promise<void> {
    try {
      const kit = await this.kit(project_path);
      await kit.remove(file);
    } catch (error) {
      throw map_backup_error(error, "restore");
    }
  }

  private async kit(project_path: string): Promise<BackupKit> {
    return new BackupKit({
      source_path: project_path,
      directory: await this.directory_for(project_path),
      fs: this.native_fs,
      export_source: (source_path, target_path) =>
        this.options.database.export_snapshot(source_path, target_path),
      app_version: () => this.options.metadata.read_version_or_default(),
    });
  }
}

function map_backup_error(error: unknown, operation: "create" | "restore"): never {
  if (error instanceof BackupKitError) {
    if (error.code === "backup.not_found")
      throw new AppError("project.snapshot_not_found", { cause: error });
    if (error.code === "backup.invalid_file")
      throw new AppError("request.validation_failed", {
        cause: error,
        public_details: { field: "file" },
      });
    if (error.code === "backup.corrupt" || error.code === "backup.restore_failed")
      throw new AppError("project.snapshot_incompatible", { cause: error });
    throw new AppError("project.snapshot_failed", { cause: error });
  }
  throw new AppError(operation === "create" ? "project.snapshot_failed" : "file.io_failed", {
    cause: error,
  });
}

function sanitize_name(value: string): string {
  return value
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/gu, "_")
    .replace(/^[._-]+|[._-]+$/gu, "");
}
