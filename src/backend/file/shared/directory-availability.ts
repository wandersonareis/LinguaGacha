import path from "node:path";

import { NativeFs, default_native_fs } from "../../../native/native-fs";

/**
 * 可用目录必须是非空绝对路径且当前作为目录存在；
 * 权限、断盘等读取异常一律按不可用处理，让调用方进入下一候选。
 */
export function is_available_directory(
  value: unknown,
  native_fs: NativeFs = default_native_fs,
): boolean {
  if (typeof value !== "string") return false;
  const directory = value.trim();
  if (directory === "" || !path.isAbsolute(directory)) return false;
  try {
    return native_fs.stat(directory).isDirectory();
  } catch {
    return false;
  }
}

/** 按顺序取第一个可用目录；最后的工程目录兜底由调用方负责。 */
export function resolve_available_directory(
  candidates: readonly string[],
  native_fs: NativeFs = default_native_fs,
): string | undefined {
  for (const candidate of candidates) {
    const directory = candidate.trim();
    if (directory !== "" && is_available_directory(directory, native_fs)) return directory;
  }
  return undefined;
}
