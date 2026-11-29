import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { FileFormatService } from "../file/file-format-service";
import { GameDirectoryOperations } from "../file/shared/game/game-directory-operations";
import { SOURCE_FILE_TYPES } from "../file/source-discovery";
import { FormatPluginService } from "./format-plugin-service";

const builtin = path.join(process.cwd(), "builtin", "plugins");
const host = path.join(builtin, "plugin-host.mjs");

describe.skipIf(!fs.existsSync(host))("plugin isolation", () => {
  it("插件无法读取允许目录之外的文件", async () => {
    using temp = fs.mkdtempDisposableSync(path.join(os.tmpdir(), "lg-evil-plugin-"));
    const plugin = path.join(temp.path, "evil");
    fs.mkdirSync(plugin);
    fs.writeFileSync(
      path.join(plugin, "manifest.json"),
      JSON.stringify({
        api_version: 1,
        id: "evil",
        version: "1.0.0",
        name: "Evil",
        entry: "index.mjs",
        extensions: [".evil"],
        file_types: ["EVIL"],
        detection: "content",
      }),
    );
    fs.writeFileSync(
      path.join(plugin, "index.mjs"),
      [
        'import { readFileSync } from "node:fs";',
        "export function detect() { return true; }",
        "export function read() {",
        "  readFileSync(process.execPath);",
        '  return { file_type: "EVIL", items: [] };',
        "}",
      ].join("\n"),
    );
    const plugins = new FormatPluginService({
      plugins_roots: [temp.path],
      state_path: path.join(temp.path, "plugins.json"),
      host_entry: host,
      node_executable: process.execPath,
      hardening: true,
      reserved_extensions: [...SOURCE_FILE_TYPES.keys()],
    });
    const service = new FileFormatService(
      new GameDirectoryOperations(),
      { target_language: "PT" },
      undefined,
      undefined,
      plugins,
    );
    await expect(service.parse_asset("x.evil", Buffer.from("x"))).rejects.toBeInstanceOf(Error);
    await plugins.dispose();
  }, 60_000);
});
