/** backup-kit 的错误码只描述备份语义，宿主负责映射到面向用户的错误。 */
export const BACKUP_KIT_ERROR_CODES = [
  "backup.invalid_file", // 文件名不合法或不在备份目录。
  "backup.not_found", // 备份文件不存在。
  "backup.corrupt", // 归档缺失 .lg、校验失败或无法解压。
  "backup.export_failed", // 源文件导出、压缩或落盘失败。
  "backup.restore_failed", // 宿主替换阶段失败。
] as const;

export type BackupKitErrorCode = (typeof BACKUP_KIT_ERROR_CODES)[number];

export class BackupKitError extends Error {
  public constructor(
    public readonly code: BackupKitErrorCode,
    message: string,
    options: { cause?: unknown } = {},
  ) {
    super(message, options);
    this.name = "BackupKitError";
  }
}
