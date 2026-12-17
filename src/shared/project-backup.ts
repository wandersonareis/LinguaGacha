/** 工程备份是完整 `.lg` 归档；reason/task 由宿主定义语义。 */
export type ProjectBackupEntry = Readonly<{
  file: string;
  created_at: string;
  reason: string;
  app_version: string;
  size: number;
  digest: string;
  protected: boolean;
  anchor: boolean;
  task: string | null;
}>;

export type ProjectBackupListResponse = Readonly<{
  directory: string;
  latest: ProjectBackupEntry | null;
  count: number;
  backups: ProjectBackupEntry[];
}>;

export type ProjectBackupCreateResponse = ProjectBackupListResponse &
  Readonly<{
    backup: ProjectBackupEntry | null;
  }>;

export type ProjectBackupRestoreResponse = Readonly<{
  restored: string;
  safety_backup: string | null;
  project: Readonly<{
    projectId: string;
    path: string;
    loaded: boolean;
  }>;
}>;
