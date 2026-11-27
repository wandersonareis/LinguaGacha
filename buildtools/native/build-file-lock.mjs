import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const module_dir = path.join(root, "native", "file-lock");
const addon_path = path.join(module_dir, "build", "Release", "file_lock.node");
const manifest = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf-8"));
const electron_version = manifest.devDependencies.electron.replace(/^[^\d]*/, "");

// addon 运行在 Electron 内而不是 Node CLI，必须对 Electron 头文件编译，dev 与发行包才能加载。
const node_gyp = path.join(root, "node_modules", "node-gyp", "bin", "node-gyp.js");
const result = spawnSync(
  process.execPath,
  [
    node_gyp,
    "rebuild",
    "--directory",
    module_dir,
    "--target",
    electron_version,
    "--dist-url",
    "https://electronjs.org/headers",
  ],
  { cwd: root, stdio: "inherit", env: process.env },
);

if (result.status !== 0) {
  // 缺少 Visual C++ Build Tools 时删除 guard 不生效；锁仍位于 userdata/temp，
  // 被删除只产生警告。这里失败不阻断其余构建。
  if (process.env.LG_REQUIRE_NATIVE_LOCK === "1") {
    console.error("[file-lock] 原生删除保护构建失败。");
    process.exit(result.status ?? 1);
  }
  console.warn("[file-lock] 原生删除保护不可用；继续构建并跳过 guard。");
  process.exit(0);
}

// electron-vite 会清理 dist-electron，复制必须发生在其后。
const packaged_dir = path.join(root, "build", "dist-electron", "native");
fs.mkdirSync(packaged_dir, { recursive: true });
fs.copyFileSync(addon_path, path.join(packaged_dir, "file_lock.node"));
