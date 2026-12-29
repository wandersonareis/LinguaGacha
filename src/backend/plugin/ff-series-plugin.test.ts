import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { FileFormatService } from "../file/file-format-service";
import { GameDirectoryOperations } from "../file/shared/game/game-directory-operations";
import { SOURCE_FILE_TYPES } from "../file/source-discovery";
import { create_item } from "../../domain/item";
import { xxh64_hex } from "../ffx-format/hash";
import { format_gtk1 } from "../ffx-format/textkey";
import { FormatPluginService } from "./format-plugin-service";

const root = path.join(process.cwd(), "builtin", "plugins");
const host = path.join(root, "plugin-host.mjs");

describe.skipIf(!fs.existsSync(host))("FF Series plugin", () => {
  it("lê e grava CSV em processo isolado", async () => {
    using temp = fs.mkdtempDisposableSync(path.join(os.tmpdir(), "lg-ffx-plugin-"));
    const plugins = new FormatPluginService({
      plugins_roots: [root],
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
    const source = Buffer.from(
      ["key,id,name,index,lang,hash,text,divergent", "menu,1,Potion,0,us,$abc,Potion,false"].join(
        "\n",
      ),
    );
    const parsed = await service.parse_asset("resources.csv", source);
    expect(parsed).toMatchObject({ file_type: "FFX_CSV", items: [{ src: "Potion" }] });

    await service.write_items(
      [
        create_item({
          src: "Potion",
          dst: "Poção",
          status: "PROCESSED",
          file_type: "FFX_CSV",
          file_path: "resources.csv",
          tag: "menu",
          row: 0,
          extra_field: JSON.stringify({
            ffx_key: "menu",
            ffx_translations: { us: { text: "Potion", hash: "abc" } },
          }),
        }),
      ],
      {
        paths: { translated_path: temp.path, bilingual_path: temp.path },
        source_files: [{ path: "resources.csv", file_type: "FFX_CSV" }],
        asset_reader: () => source,
      },
    );
    expect(fs.readFileSync(path.join(temp.path, "resources.csv"), "utf8")).toContain(",Poção,");
    await plugins.dispose();
  }, 60_000);

  it("lê e grava CSV v4 pelo plugin ff-series", async () => {
    using temp = fs.mkdtempDisposableSync(path.join(os.tmpdir(), "lg-ff-series-v4-"));
    const plugins = new FormatPluginService({
      plugins_roots: [root],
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
    const source = Buffer.from(
      [
        "key,text,divergent",
        "gtk1|FFX|ffx|steam||us|ffx/a.bin||000000000000|44bc2cf5ad770999||src=us|dst=br,Hello,false",
      ].join("\n"),
    );
    const parsed = await service.parse_asset("resources.csv", source);
    expect(parsed).toMatchObject({
      file_type: "FFX_CSV",
      items: [{ src: "Hello", tag: "ffx/a.bin" }],
    });
    await service.write_items(
      [
        create_item({
          ...parsed.items[0]!,
          dst: "Oi",
          status: "PROCESSED",
        }),
      ],
      {
        paths: { translated_path: temp.path, bilingual_path: temp.path },
        source_files: [{ path: "resources.csv", file_type: "FFX_CSV" }],
        asset_reader: () => source,
      },
    );
    const output = fs.readFileSync(path.join(temp.path, "resources.csv"), "utf8");
    expect(output).toContain(",Oi,false");
    await plugins.dispose();
  }, 60_000);

  it("lê e grava Strings v4 compacto pelo plugin ff-series", async () => {
    using temp = fs.mkdtempDisposableSync(path.join(os.tmpdir(), "lg-ff-series-v4-strings-"));
    const plugins = new FormatPluginService({
      plugins_roots: [root],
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
    const path_value = "ffx/event/obj_ps3/ev001/ev001.bin";
    const key = (locale: string, text: string, pair?: readonly [string, string]): string =>
      format_gtk1({
        title: "FFX",
        version: "ffx",
        platform: "steam",
        part: "",
        locale,
        path: path_value,
        variant: "",
        order: 0,
        xxh64: xxh64_hex(text),
        raw: "",
        ...(pair === undefined ? {} : { src: pair[0], dst: pair[1] }),
      });
    const us = key("us", "Hello", ["us", "br"]);
    const jp = key("jp", "こんにちは");
    const source = Buffer.from(
      [
        "/*key=ev001 row_count=1 version=4 source=us target=br*/",
        `ev001:k=${us}:0:us║$${xxh64_hex("Hello")} = Hello`,
        `ev001:k=${jp}:0:jp║$${xxh64_hex("こんにちは")} = こんにちは`,
      ].join("\n"),
      "utf8",
    );
    const parsed = await service.parse_asset("resources.strings", source);
    expect(parsed.file_type).toBe("FFX_STRINGS");
    expect(parsed.items).toHaveLength(1);
    expect(parsed.items[0]).toMatchObject({ src: "Hello", tag: "ev001", row: 0 });
    expect(JSON.parse(parsed.items[0]!.extra_field as string)).toMatchObject({
      ffx_compact: true,
      ffx_block: 0,
    });
    await service.write_items([{ ...parsed.items[0]!, dst: "Oi", status: "PROCESSED" }], {
      paths: { translated_path: temp.path, bilingual_path: temp.path },
      source_files: [{ path: "resources.strings", file_type: "FFX_STRINGS" }],
      asset_reader: () => source,
    });
    const output = fs.readFileSync(path.join(temp.path, "resources.strings"), "utf8");
    const br = key("br", "Hello", ["us", "br"]);
    expect(output).toContain("/*key=ev001 row_count=1 version=4 source=us target=br*/");
    expect(output).toContain(`ev001:k=${us}:0:us║$${xxh64_hex("Hello")} = Hello`);
    expect(output).toContain(`ev001:k=${jp}:0:jp║$${xxh64_hex("こんにちは")} = こんにちは`);
    expect(output).toContain(`ev001:k=${br}:0:br║$${xxh64_hex("Oi")} = Oi`);
    await plugins.dispose();
  }, 60_000);

  it("importa PO explícito aceito pelo plugin", async () => {
    using temp = fs.mkdtempDisposableSync(path.join(os.tmpdir(), "lg-ffx-po-plugin-"));
    const plugins = new FormatPluginService({
      plugins_roots: [root],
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
    const source = [
      'msgid ""',
      'msgstr ""',
      '"Language: pt-BR\\n"',
      '"X-Source-Language: us\\n"',
      '"X-Target-Language: br\\n"',
      "",
      '#. import: {"file":"part1/txtres/battle","name":"battle","index":0,"lang":"us","hash":"$abc"}',
      "#: part1/txtres/battle:0",
      'msgctxt "battle|0"',
      'msgid "Hello"',
      'msgstr "Olá"',
      "",
    ].join("\n");
    const file = path.join(temp.path, "battle.po");
    fs.writeFileSync(file, source);

    const [entry] = await service.discover_import_sources([
      { source_path: file, file_path: "battle.po" },
    ]);
    expect(entry!.source.kind).toBe("file");
    const parsed = await service.parse_asset(
      entry!.file_path,
      fs.readFileSync(entry!.source_path),
      entry!.file_type,
    );
    expect(parsed).toMatchObject({ file_type: "FFX_PO", items: [{ src: "Hello" }] });
    await plugins.dispose();
  }, 60_000);
});
