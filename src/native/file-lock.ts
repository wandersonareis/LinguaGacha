import { createRequire } from "node:module";
import path from "node:path";

import { default_native_path_policy } from "./native-path";

/**
 * Windows 上持有目录句柄，阻止锁目录被外部删除。
 * 其它平台或 addon 无法加载时没有 guard，安全性只依赖 userdata/temp 位置。
 */
export interface FileLockGuard {
  close(): void;
}

type NativeFileLockAddon = Readonly<{
  hold_no_delete(path: string): number;
  release_no_delete(token: number): void;
}>;

let cached_addon: NativeFileLockAddon | null | undefined;
const require_from_here = createRequire(import.meta.url);

function addon_candidates(): string[] {
  const resources = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  const candidates = [
    "build/dist-electron/native/file_lock.node",
    "build/dev/dist-electron/native/file_lock.node",
    "native/file-lock/build/Release/file_lock.node",
  ];
  if (resources !== undefined) {
    candidates.unshift(
      path.join(
        resources,
        "app.asar.unpacked",
        "build",
        "dist-electron",
        "native",
        "file_lock.node",
      ),
    );
  }
  return candidates.map((candidate) =>
    path.isAbsolute(candidate) ? candidate : path.resolve(process.cwd(), candidate),
  );
}

function load_addon(): NativeFileLockAddon | null {
  if (cached_addon !== undefined) return cached_addon;
  if (process.platform !== "win32") {
    cached_addon = null;
    return cached_addon;
  }
  for (const candidate of addon_candidates()) {
    try {
      const loaded = require_from_here(candidate) as Partial<NativeFileLockAddon>;
      if (
        typeof loaded.hold_no_delete === "function" &&
        typeof loaded.release_no_delete === "function"
      ) {
        cached_addon = loaded as NativeFileLockAddon;
        return cached_addon;
      }
    } catch {
      // 缺失或不兼容的候选不影响继续尝试下一个。
    }
  }
  cached_addon = null;
  return cached_addon;
}

/** 没有可用原生保护时返回 null；不向调用方抛出。 */
export function acquire_no_delete_guard(lock_directory: string): FileLockGuard | null {
  const addon = load_addon();
  if (addon === null) return null;
  try {
    // Windows 长路径需要 namespaced 形态，与其余原生 IO 共用同一策略。
    const token = addon.hold_no_delete(default_native_path_policy.to_native_path(lock_directory));
    let closed = false;
    return {
      close: () => {
        if (closed) return;
        closed = true;
        addon.release_no_delete(token);
      },
    };
  } catch {
    // 目录已删除或句柄不可用：退回无 guard。
    return null;
  }
}
