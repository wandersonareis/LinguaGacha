import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { spreadsheet_fixture, spreadsheet_values } from "../../test/spreadsheet-fixture";
import { FFXFormat } from "./format";
import { xxh64_hex } from "./hash";
import { read_po_items, render_po } from "./po";
import type { FfxFormatPorts } from "./ports";
import { read_ffx_strings, write_ffx_strings } from "./strings";
import { format_gtk1 } from "./textkey";
import { create_ffx_item } from "./types";

function gtk(
  locale: string,
  order: number,
  hash: string,
  raw = "",
  pair?: readonly [string, string],
  file_path = "ffx/event/obj_ps3/ev001/ev001.bin",
): string {
  return format_gtk1({
    title: "FFX",
    version: "ffx",
    platform: "steam",
    part: "",
    locale,
    path: file_path,
    variant: "",
    order,
    xxh64: hash,
    raw,
    ...(pair === undefined ? {} : { src: pair[0], dst: pair[1] }),
  });
}

function create_ports(): FfxFormatPorts {
  return {
    decode_text: async (content) => new TextDecoder("utf-8").decode(content),
    write_text: async (file, content) => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, content, "utf-8");
    },
    write_binary: async (file, content) => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, content);
    },
  };
}

describe("FFX format v3", () => {
  it("lê e grava JSON v3 pela chave SourceKey legada", async () => {
    using dir = fs.mkdtempDisposableSync(path.join(os.tmpdir(), "lg-ffx-json-v3-"));
    const original = Buffer.from(
      JSON.stringify({
        dome0100: {
          metadata: {
            key: "ffx/event/obj_ps3/dome0100/dome0100.bin",
            id: "dome0100",
            format_version: 3,
            source_lang: "us",
            target_lang: "br",
            platform: "steam",
          },
          rows: [
            {
              index: 2,
              key: `${xxh64_hex("Are the Trials ahead?")}#0`,
              source: "Are the Trials ahead?",
              target: "O Teste está à frente?",
            },
            {
              index: 3,
              key: `${xxh64_hex("Sensor")}#0|desc`,
              name: "desc",
              source: "Sensor",
              target: "Sensor (PT)",
              text: { jp: "センサー" },
              character: "Tidus",
              kind: "weapon",
            },
          ],
        },
      }),
      "utf8",
    );
    const format = new FFXFormat("PT", create_ports());
    const read = await format.read_from_stream(original, "resources.json");
    expect(read.file_type).toBe("FFX_JSON");
    expect(read.items).toHaveLength(2);
    expect(read.items[0]).toMatchObject({ src: "Are the Trials ahead?", row: 2 });
    const extra = JSON.parse(String(read.items[1]!.extra_field));
    expect(extra).toMatchObject({
      ffx_format_version: 3,
      ffx_row_key: `${xxh64_hex("Sensor")}#0|desc`,
      ffx_character: "Tidus",
      ffx_kind: "weapon",
      ffx_translations: { jp: { text: "センサー" } },
    });

    read.items[0]!.dst = "Novo teste";
    read.items[0]!.status = "PROCESSED";
    await format.write_to_path(
      read.items,
      { translated_path: dir.path, bilingual_path: dir.path },
      () => original,
    );
    const output = JSON.parse(fs.readFileSync(path.join(dir.path, "resources.json"), "utf8"));
    expect(output.dome0100.metadata.format_version).toBe(3);
    expect(output.dome0100.rows[0]).toMatchObject({
      index: 2,
      key: `${xxh64_hex("Are the Trials ahead?")}#0`,
      source: "Are the Trials ahead?",
      target: "Novo teste",
    });
    expect(output.dome0100.rows[1].text.jp).toBe("センサー");
  });

  it("lê e grava CSV v3 preservando row_key", async () => {
    using dir = fs.mkdtempDisposableSync(path.join(os.tmpdir(), "lg-ffx-csv-v3-"));
    const original = Buffer.from(
      [
        "key,id,name,index,lang,hash,text,divergent,source,target,row_key",
        "ffx/events/ev001/ev001.bin,ev001,,0,us,$abc,Hello,false,true,false,0a75a91375b27d44#1|ev001",
        "ffx/events/ev001/ev001.bin,ev001,,0,br,$def,Ola,false,false,true,0a75a91375b27d44#1|ev001",
      ].join("\n"),
      "utf8",
    );
    const format = new FFXFormat("PT", create_ports());
    const read = await format.read_from_stream(original, "resources.csv");
    expect(read.file_type).toBe("FFX_CSV");
    expect(read.items[0]).toMatchObject({ src: "Hello", row: 0 });
    expect(JSON.parse(String(read.items[0]!.extra_field))).toMatchObject({
      ffx_format_version: 3,
      ffx_row_key: "0a75a91375b27d44#1|ev001",
    });

    read.items[0]!.dst = "Olá";
    read.items[0]!.status = "PROCESSED";
    await format.write_to_path(
      read.items,
      { translated_path: dir.path, bilingual_path: dir.path },
      () => original,
    );
    const output = fs.readFileSync(path.join(dir.path, "resources.csv"), "utf8");
    expect(output.split(/\r?\n/u)[0]).toBe(
      "key,id,name,index,lang,hash,text,divergent,source,target,row_key",
    );
    expect(output).toMatch(
      /ffx\/events\/ev001\/ev001\.bin,ev001,,0,br,\$[0-9a-f]{16},Olá,false,false,true,0a75a91375b27d44#1\|ev001/u,
    );
  });

  it("lê e grava Strings v3 com k=<SourceKey>", async () => {
    using dir = fs.mkdtempDisposableSync(path.join(os.tmpdir(), "lg-ffx-strings-v3-"));
    const legacy = "0a75a91375b27d44#1|ev001";
    const content = [
      "/*key=ev001 row_count=1 version=3 source=us target=br*/",
      `ev001:k=${legacy}:0:us║$0000000000000001 = Hello`,
      `ev001:k=${legacy}:0:br║$0000000000000002 = Olá`,
      `ev001:k=${legacy}:0:jp║$0000000000000003 = こんにちは`,
    ].join("\n");
    const items = read_ffx_strings(content, "resources.strings");
    expect(items).toHaveLength(1);
    expect(items[0]!.src).toBe("Hello");
    expect(JSON.parse(String(items[0]!.extra_field))).toMatchObject({
      ffx_row_key: legacy,
      ffx_metadata: { version: 3 },
    });

    items[0]!.dst = "Oi";
    items[0]!.status = "PROCESSED";
    await write_ffx_strings(items, "resources.strings", dir.path, create_ports());
    const written = fs.readFileSync(path.join(dir.path, "resources.strings"), "utf8");
    expect(written).toContain("version=3 source=us target=br");
    expect(written).toContain(`ev001:k=${legacy}:0:us║$0000000000000001 = Hello`);
    expect(written).toContain(`ev001:k=${legacy}:0:jp║$0000000000000003 = こんにちは`);
    expect(written).toContain(`ev001:k=${legacy}:0:br║$${xxh64_hex("Oi")} = Oi`);
  });

  it("lê e grava PO v3 com key no metadata de import", async () => {
    const legacy = "0a75a91375b27d44#1|bika00_10";
    const source = [
      'msgid ""',
      'msgstr ""',
      '"Language: pt-BR\\n"',
      '"X-Format-Version: 3\\n"',
      '"X-Source-Language: us\\n"',
      '"X-Target-Language: br\\n"',
      "",
      `#. import: {"file":"ffx/a.bin","name":"a","index":0,"lang":"us","hash":"$abc","key":"${legacy}"}`,
      "#: ffx/a.bin:0",
      'msgctxt "a|0"',
      'msgid "Hello"',
      'msgstr "Olá"',
      "",
    ].join("\n");
    const read = read_po_items(source, "a.po");
    expect(read).toHaveLength(1);
    expect(read[0]).toMatchObject({ src: "Hello" });
    expect(JSON.parse(String(read[0]!.extra_field))).toMatchObject({
      ffx_format_version: 3,
      ffx_row_key: legacy,
    });
    const output = render_po([{ ...read[0]!, status: "PROCESSED", dst: "Oi" }], "pt-BR");
    expect(output).toContain('"X-Format-Version: 3\\n"');
    expect(output).toContain(`"key":"${legacy}"`);
    expect(output).toContain('msgstr "Oi"');
  });
});

describe("FFX format v4", () => {
  it("lê e grava JSON v4 com gtk1 e rejeita chave inválida", async () => {
    using dir = fs.mkdtempDisposableSync(path.join(os.tmpdir(), "lg-ffx-json-v4-"));
    const us = gtk("us", 0, xxh64_hex("Hello"), "", ["us", "br"]);
    const original = Buffer.from(
      JSON.stringify({
        ev001: {
          metadata: {
            key: "ffx/event/obj_ps3/ev001/ev001.bin",
            id: "ev001",
            format_version: 4,
            source_lang: "us",
            target_lang: "br",
            platform: "steam",
          },
          rows: [
            {
              index: 0,
              key: us,
              source: "Hello",
              target: "Olá",
              text: { jp: "こんにちは" },
            },
          ],
        },
      }),
      "utf8",
    );
    const format = new FFXFormat("PT", create_ports());
    const read = await format.read_from_stream(original, "resources.json");
    expect(read.file_type).toBe("FFX_JSON");
    expect(read.items[0]).toMatchObject({ src: "Hello", row: 0 });
    expect(JSON.parse(String(read.items[0]!.extra_field))).toMatchObject({
      ffx_format_version: 4,
      ffx_row_key: us,
      ffx_translations: { br: { text: "Olá" }, jp: { text: "こんにちは" } },
    });

    read.items[0]!.dst = "Oi";
    read.items[0]!.status = "PROCESSED";
    await format.write_to_path(
      read.items,
      { translated_path: dir.path, bilingual_path: dir.path },
      () => original,
    );
    const output = JSON.parse(fs.readFileSync(path.join(dir.path, "resources.json"), "utf8"));
    expect(output.ev001.metadata.format_version).toBe(4);
    expect(output.ev001.rows[0]).toMatchObject({
      key: us,
      source: "Hello",
      target: "Oi",
      text: { jp: "こんにちは" },
    });

    const bad = Buffer.from(
      JSON.stringify({
        ev001: {
          metadata: {
            format_version: 4,
            source_lang: "us",
            target_lang: "br",
          },
          rows: [{ index: 0, key: "0a75a91375b27d44#1", source: "Hello" }],
        },
      }),
      "utf8",
    );
    await expect(format.read_from_stream(bad, "bad.json")).rejects.toThrow(/gtk1/u);
  });

  it("lê e grava CSV v4 atualizando alvo e acrescentando a linha alvo ausente", async () => {
    using dir = fs.mkdtempDisposableSync(path.join(os.tmpdir(), "lg-ffx-csv-v4-"));
    const path_value = "ffx/event/obj_ps3/ev001/ev001.bin";
    const us0 = gtk("us", 0, xxh64_hex("Hello"), "", ["us", "br"], path_value);
    const jp0 = gtk("jp", 0, xxh64_hex("こんにちは"), "", undefined, path_value);
    const br0 = gtk("br", 0, xxh64_hex("Hello"), "", ["us", "br"], path_value);
    const us1 = gtk("us", 1, xxh64_hex("Bye"), "next", ["us", "br"], path_value);
    const original = Buffer.from(
      [
        "key,text,divergent",
        `${us0},Hello,false`,
        `${jp0},こんにちは,false`,
        `${br0},Olá,false`,
        `${us1},Bye,false`,
      ].join("\n"),
      "utf8",
    );
    const format = new FFXFormat("PT", create_ports());
    const read = await format.read_from_stream(original, "resources.csv");
    expect(read.file_type).toBe("FFX_CSV");
    expect(read.items).toHaveLength(2);
    expect(read.items[0]).toMatchObject({ src: "Hello", row: 0 });
    expect(read.items[1]).toMatchObject({ src: "Bye", row: 1 });
    const extra0 = JSON.parse(String(read.items[0]!.extra_field));
    expect(extra0).toMatchObject({
      ffx_format_version: 4,
      ffx_key: path_value,
      ffx_id: "ev001",
      ffx_row_key: us0,
      ffx_line_keys: { us: us0, jp: jp0, br: br0 },
    });

    read.items[0]!.dst = "Oi";
    read.items[0]!.status = "PROCESSED";
    read.items[1]!.dst = "Tchau";
    read.items[1]!.status = "PROCESSED";
    await format.write_to_path(
      read.items,
      { translated_path: dir.path, bilingual_path: dir.path },
      () => original,
    );
    const output = fs.readFileSync(path.join(dir.path, "resources.csv"), "utf8");
    const lines = output.split(/\r?\n/u);
    expect(lines[0]).toBe("key,text,divergent");
    expect(output).toContain(`${us0},Hello,false`);
    expect(output).toContain(`${jp0},こんにちは,false`);
    expect(output).toContain(`${br0},Oi,false`);
    const expected_br1 = gtk("br", 1, xxh64_hex("Bye"), "next", ["us", "br"], path_value);
    expect(output).toContain(`${us1},Bye,false`);
    expect(output).toContain(`${expected_br1},Tchau,false`);

    const reread = await format.read_from_stream(Buffer.from(output, "utf8"), "resources.csv");
    expect(reread.items).toHaveLength(2);
    const r0 = JSON.parse(String(reread.items[0]!.extra_field));
    expect(r0.ffx_translations.br.text).toBe("Oi");
    const r1 = JSON.parse(String(reread.items[1]!.extra_field));
    expect(r1.ffx_translations.br.text).toBe("Tchau");

    const bad = Buffer.from(
      ["key,text,divergent", "0a75a91375b27d44#1|ev001,Hello,false"].join("\n"),
      "utf8",
    );
    await expect(format.read_from_stream(bad, "bad.csv")).rejects.toThrow(/gtk1/u);
  });

  it("lê e grava XLSX v4", async () => {
    using dir = fs.mkdtempDisposableSync(path.join(os.tmpdir(), "lg-ffx-xlsx-v4-"));
    const path_value = "part1/txtres/ev001/txtres";
    const us = gtk("us", 0, xxh64_hex("Hello"), "", ["us", "br"], path_value);
    const br = gtk("br", 0, xxh64_hex("Hello"), "", ["us", "br"], path_value);
    const original = await spreadsheet_fixture({
      A1: "key",
      B1: "text",
      C1: "divergent",
      A2: us,
      B2: "Hello",
      C2: "false",
      A3: br,
      B3: "Olá",
      C3: "false",
    });
    const format = new FFXFormat("PT", create_ports());
    const read = await format.read_from_stream(original, "resources.xlsx");
    expect(read.file_type).toBe("FFX_XLSX");
    expect(read.items).toHaveLength(1);
    expect(read.items[0]).toMatchObject({ src: "Hello", row: 0, tag: path_value });

    read.items[0]!.dst = "Oi";
    read.items[0]!.status = "PROCESSED";
    await format.write_to_path(
      read.items,
      { translated_path: dir.path, bilingual_path: dir.path },
      () => original,
    );
    const values = await spreadsheet_values(fs.readFileSync(path.join(dir.path, "resources.xlsx")));
    expect(values["A1"]).toBe("key");
    expect(values["B1"]).toBe("text");
    expect(values["C1"]).toBe("divergent");
    expect(values["A2"]).toBe(us);
    expect(values["B2"]).toBe("Hello");
    expect(values["A3"]).toBe(br);
    expect(values["B3"]).toBe("Oi");
  });

  it("lê e grava Strings v4 com gtk1 por linha e valida k=", async () => {
    using dir = fs.mkdtempDisposableSync(path.join(os.tmpdir(), "lg-ffx-strings-v4-"));
    const path_value = "ffx/event/obj_ps3/ev001/ev001.bin";
    const us = gtk("us", 0, xxh64_hex("Hello"), "", ["us", "br"], path_value);
    const jp = gtk("jp", 0, xxh64_hex("こんにちは"), "", undefined, path_value);
    const content = [
      "/*key=ev001 row_count=1 version=4 source=us target=br*/",
      `ev001:k=${us}:0:us║$${xxh64_hex("Hello")} = Hello`,
      `ev001:k=${jp}:0:jp║$${xxh64_hex("こんにちは")} = こんにちは`,
    ].join("\n");
    const items = read_ffx_strings(content, "resources.strings");
    expect(items).toHaveLength(1);
    expect(items[0]!.src).toBe("Hello");
    const extra = JSON.parse(String(items[0]!.extra_field));
    expect(extra).toMatchObject({
      ffx_row_key: us,
      ffx_line_keys: { us, jp },
      ffx_metadata: { version: 4 },
    });

    items[0]!.dst = "Oi";
    items[0]!.status = "PROCESSED";
    await write_ffx_strings(items, "resources.strings", dir.path, create_ports());
    const written = fs.readFileSync(path.join(dir.path, "resources.strings"), "utf8");
    const br = gtk("br", 0, xxh64_hex("Hello"), "", ["us", "br"], path_value);
    expect(written).toContain("/*key=ev001 row_count=1 version=4 source=us target=br*/");
    expect(written).toContain(`ev001:k=${us}:0:us║$${xxh64_hex("Hello")} = Hello`);
    expect(written).toContain(`ev001:k=${jp}:0:jp║$${xxh64_hex("こんにちは")} = こんにちは`);
    expect(written).toContain(`ev001:k=${br}:0:br║$${xxh64_hex("Oi")} = Oi`);

    const reread = read_ffx_strings(written, "resources.strings");
    expect(reread).toHaveLength(1);
    const reread_extra = JSON.parse(String(reread[0]!.extra_field));
    expect(reread_extra.ffx_translations.br.text).toBe("Oi");

    expect(() =>
      read_ffx_strings(
        [
          "/*key=ev001 row_count=1 version=4 source=us target=br*/",
          `ev001:0:us║$${xxh64_hex("Hello")} = Hello`,
        ].join("\n"),
        "bad.strings",
      ),
    ).toThrow(/gtk1|k=/u);
    expect(() =>
      read_ffx_strings(
        [
          "/*key=ev001 row_count=1 version=4 source=us target=br*/",
          `ev001:k=0a75a91375b27d44#1:0:us║$${xxh64_hex("Hello")} = Hello`,
        ].join("\n"),
        "bad.strings",
      ),
    ).toThrow(/gtk1/u);
  });

  it("lê e grava PO v4 com gtk1 e rejeita chave inválida", async () => {
    const us = gtk("us", 0, xxh64_hex("Hello"), "", ["us", "br"]);
    const source = [
      'msgid ""',
      'msgstr ""',
      '"Language: pt-BR\\n"',
      '"X-Format-Version: 4\\n"',
      '"X-Source-Language: us\\n"',
      '"X-Target-Language: br\\n"',
      "",
      `#. import: {"file":"ffx/a.bin","name":"a","index":0,"lang":"us","hash":"$${xxh64_hex("Hello")}","key":"${us}"}`,
      "#: ffx/a.bin:0",
      'msgctxt "a|0"',
      'msgid "Hello"',
      'msgstr "Olá"',
      "",
    ].join("\n");
    const read = read_po_items(source, "a.po");
    expect(read).toHaveLength(1);
    expect(JSON.parse(String(read[0]!.extra_field))).toMatchObject({
      ffx_format_version: 4,
      ffx_row_key: us,
    });
    const output = render_po([{ ...read[0]!, status: "PROCESSED", dst: "Oi" }], "pt-BR");
    expect(output).toContain('"X-Format-Version: 4\\n"');
    expect(output).toContain(`"key":"${us}"`);
    expect(output).toContain('msgstr "Oi"');
    const roundtrip = read_po_items(output, "a.po");
    expect(roundtrip).toHaveLength(1);
    expect(roundtrip[0]!.src).toBe("Hello");

    const bad = source.replace(us, "0a75a91375b27d44#1");
    expect(() => read_po_items(bad, "bad.po")).toThrow(/gtk1/u);
  });

  it("mantém compatibilidade com itens criados manualmente no formato v4", async () => {
    using dir = fs.mkdtempDisposableSync(path.join(os.tmpdir(), "lg-ffx-strings-v4-new-"));
    const us = gtk("us", 0, xxh64_hex("Hello"), "", ["us", "br"]);
    const item = create_ffx_item({
      src: "Hello",
      dst: "Oi",
      status: "PROCESSED",
      file_type: "FFX_STRINGS",
      file_path: "new.strings",
      tag: "ev001",
      row: 0,
      extra_field: JSON.stringify({
        ffx_key: "ev001",
        ffx_row_key: us,
        ffx_metadata: { key: "ev001", rowCount: 1, version: 4, source: "us", target: "br" },
        ffx_translations: {
          us: { text: "Hello", hash: xxh64_hex("Hello") },
        },
      }),
    });
    await write_ffx_strings([item], "new.strings", dir.path, create_ports());
    const written = fs.readFileSync(path.join(dir.path, "new.strings"), "utf8");
    const br = gtk("br", 0, xxh64_hex("Hello"), "", ["us", "br"]);
    expect(written).toContain(`ev001:k=${us}:0:us`);
    expect(written).toContain(`ev001:k=${br}:0:br║$${xxh64_hex("Oi")} = Oi`);
  });
});
