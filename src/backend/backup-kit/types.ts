/** backup-kit 只依赖这个平台端口；宿主可注入 NativeFs 或测试替身。 */
export interface BackupFileSystem {
  exists(path: string): boolean;
  make_dir(path: string): void;
  read_file(path: string): Uint8Array;
  read_text_file(path: string): string;
  write_file_atomic(path: string, data: string | Uint8Array): void;
  copy_file(source_path: string, destination_path: string): void;
  rename(source_path: string, destination_path: string): void;
  unlink(path: string, options?: { force?: boolean }): void;
  stat(path: string): { size: number; mtimeMs: number };
  read_dirents(path: string): ReadonlyArray<{ name: string; isFile(): boolean }>;
}

/** 单个备份文件的事实。reason/task 对模块是不透明字符串，由宿主定义语义。 */
export type BackupEntry = Readonly<{
  file: string; // 备份目录内的直接文件名。
  created_at: string; // ISO 时间，列表按它倒序。
  reason: string; // 产生备份的动作，例如 manual、scheduled。
  app_version: string;
  size: number;
  source_fingerprint: string; // 源文件与副文件的廉价指纹，用于去重。
  digest: string; // 归档内 .lg 的 sha256，用于恢复前校验。
  protected: boolean; // 保留策略永不删除。
  anchor: boolean; // 当前任务的锚点，便于宿主整体回退。
  task: string | null;
}>;

export type BackupKitOptions = Readonly<{
  source_path: string;
  directory: string;
  export_source: (source_path: string, target_path: string) => Promise<void>;
  fs: BackupFileSystem;
  now?: () => Date;
  app_version?: () => string;
  compression_level?: number;
}>;

export type BackupCreateOptions = Readonly<{
  reason?: string;
  task?: string | null;
  protected?: boolean;
  anchor?: boolean;
  dedup?: boolean; // 默认按 source_fingerprint 复用已有备份。
  limit?: number; // 大于 0 时保留最新的 N 个非保护备份。
}>;

export type BackupDueOptions = Readonly<{
  interval_ms: number;
  limit?: number;
}>;

export type BackupRestoreHook = (staged_path: string) => Promise<void>;

export type BackupDescription = Readonly<{
  directory: string;
  latest: BackupEntry | null;
  count: number;
}>;
