import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { spreadsheet_fixture, spreadsheet_values } from "../../test/spreadsheet-fixture";
import { FFXFormat } from "./format";
import { read_ffx_xlsx } from "./xlsx";
import type { FfxFormatPorts } from "./ports";
import { create_ffx_item } from "./types";

describe("FFXFormat", () => {
  it("读取 FFX JSON 并保留条目身份", async () => {
    const format = new FFXFormat("PT", create_ports());
    const content = Buffer.from(
      JSON.stringify({
        battle: {
          metadata: { key: "battle", id: "battle" },
          rows: [
            {
              index: 0,
              name: "Potion",
              hash: { us: "$abc" },
              text: { us: "Potion", pt: "Poção" },
            },
          ],
        },
      }),
      "utf8",
    );

    const result = await format.read_from_stream(content, "resources.json");

    expect(result).toMatchObject({
      file_type: "FFX_JSON",
      items: [{ src: "Potion", dst: "", row: 0, tag: "battle", status: "NONE" }],
    });
  });

  it("lê JSON v2 declarado, preserva br/gr e pula row sem idioma-fonte", async () => {
    const format = new FFXFormat("PT", create_ports());
    const content = Buffer.from(
      JSON.stringify({
        battle: {
          metadata: {
            key: "part1/txtres/battle",
            id: "battle",
            format_version: 2,
            source_lang: "us",
            target_lang: "br",
          },
          rows: [
            {
              index: 0,
              key: "$row0",
              name: "$row0",
              hash: { us: "$abc", br: "$def", gr: "$123" },
              text: { us: "Hello", br: "Olá", gr: "Hallo" },
            },
            {
              index: 1,
              key: "$row1",
              name: "$row1",
              hash: { us: "$456", br: "$789" },
              text: { us: "", br: "Traduzido" },
            },
          ],
        },
      }),
      "utf8",
    );

    const result = await format.read_from_stream(content, "resources.json");

    expect(result.file_type).toBe("FFX_JSON");
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({ src: "Hello", row: 0, tag: "battle" });
    const extra = JSON.parse(String(result.items[0]!.extra_field));
    expect(extra).toMatchObject({
      ffx_name: "$row0",
      ffx_row_key: "$row0",
      ffx_format_version: 2,
      ffx_source_lang: "us",
      ffx_target_lang: "br",
      ffx_translations: {
        us: { text: "Hello", hash: "abc" },
        br: { text: "Olá", hash: "def" },
        gr: { text: "Hallo", hash: "123" },
      },
    });
  });

  it("rejeita versão JSON futura e mistura v1/v2", async () => {
    const format = new FFXFormat("PT", create_ports());
    const future = Buffer.from(
      JSON.stringify({
        battle: {
          metadata: { format_version: 5, source_lang: "us", target_lang: "br" },
          rows: [],
        },
      }),
      "utf8",
    );
    await expect(format.read_from_stream(future, "future.json")).rejects.toThrow(
      "versão de formato 5 não suportada",
    );

    const mixed = Buffer.from(
      JSON.stringify({
        legacy: { metadata: { key: "ffx/legacy" }, rows: [] },
        current: {
          metadata: { format_version: 2, source_lang: "us", target_lang: "br" },
          rows: [],
        },
      }),
      "utf8",
    );
    await expect(format.read_from_stream(mixed, "mixed.json")).rejects.toThrow(
      "entradas v1 e v2 misturadas",
    );
  });

  it("grava JSON v2 no idioma declarado sem reintroduzir source/target", async () => {
    using dir = fs.mkdtempDisposableSync(path.join(os.tmpdir(), "lg-ffx-json-v2-"));
    const original = Buffer.from(
      JSON.stringify({
        battle: {
          metadata: {
            key: "part1/txtres/battle",
            id: "battle",
            format_version: 2,
            source_lang: "us",
            target_lang: "br",
          },
          rows: [
            {
              index: 0,
              key: "$row0",
              name: "$row0",
              hash: { us: "$abc", br: "$def" },
              text: { us: "Hello", br: "Olá" },
            },
          ],
        },
      }),
      "utf8",
    );
    const format = new FFXFormat("PT", create_ports());
    const read = await format.read_from_stream(original, "resources.json");
    read.items[0]!.dst = "Nova tradução";
    read.items[0]!.status = "PROCESSED";

    await format.write_to_path(
      read.items,
      { translated_path: dir.path, bilingual_path: dir.path },
      () => original,
    );

    const output = JSON.parse(fs.readFileSync(path.join(dir.path, "resources.json"), "utf8"));
    const row = output.battle.rows[0];
    expect(row.text).toMatchObject({ us: "Hello", br: "Nova tradução" });
    expect(row.hash.br).toMatch(/^\$[0-9a-f]{16}$/u);
    expect(row.hash.br).not.toBe("$abc");
    expect(row).not.toHaveProperty("source");
    expect(row).not.toHaveProperty("target");
  });

  it("usa a projeção inline do JSON v1 como fonte quando text.us está vazio", async () => {
    const content = Buffer.from(
      JSON.stringify({
        battle: {
          metadata: { key: "ffx/battle", id: "battle" },
          rows: [
            {
              index: 0,
              name: "Potion",
              hash: { us: "$abc", jp: "$123" },
              text: { us: "", jp: "ポーション" },
              source: "Potion",
              target: "Poção",
            },
          ],
        },
      }),
      "utf8",
    );

    const result = await new FFXFormat("PT", create_ports()).read_from_stream(
      content,
      "resources.json",
    );

    expect(result.file_type).toBe("FFX_JSON");
    expect(result.items[0]).toMatchObject({ src: "Potion" });
  });

  it("grava JSON v1 no par source/target e não cria coluna pt", async () => {
    using dir = fs.mkdtempDisposableSync(path.join(os.tmpdir(), "lg-ffx-json-v1-"));
    const original = Buffer.from(
      JSON.stringify({
        battle: {
          metadata: { key: "ffx/battle", id: "battle" },
          rows: [
            {
              index: 0,
              name: "Potion",
              hash: { us: "$abc" },
              text: { us: "Potion" },
              source: "Potion",
              target: "Poção",
            },
          ],
        },
      }),
      "utf8",
    );
    const format = new FFXFormat("PT", create_ports());
    const read = await format.read_from_stream(original, "resources.json");
    read.items[0]!.dst = "Elixir";
    read.items[0]!.status = "PROCESSED";

    await format.write_to_path(
      read.items,
      { translated_path: dir.path, bilingual_path: dir.path },
      () => original,
    );

    const output = JSON.parse(fs.readFileSync(path.join(dir.path, "resources.json"), "utf8"));
    expect(output.battle.rows[0]).toMatchObject({
      text: { us: "Potion" },
      source: "Potion",
      target: "Elixir",
    });
    expect(output.battle.rows[0].text).not.toHaveProperty("pt");
  });

  it("读取 FFX CSV 并按 key 与 index 合并语言行", async () => {
    const format = new FFXFormat("PT", create_ports());
    const content = Buffer.from(
      [
        "key,id,name,index,lang,hash,text,divergent",
        "battle,1,Potion,0,us,abc,Potion,false",
        "battle,1,Potion,0,pt,def,Poção,false",
      ].join("\n"),
      "utf8",
    );

    const result = await format.read_from_stream(content, "resources.csv");

    expect(result).toMatchObject({
      file_type: "FFX_CSV",
      items: [{ src: "Potion", dst: "", row: 0, tag: "battle", status: "NONE" }],
    });
  });

  it("lê e grava CSV v2 pelo header, preservando declarações e referências", async () => {
    using dir = fs.mkdtempDisposableSync(path.join(os.tmpdir(), "lg-ffx-csv-v2-"));
    const original = Buffer.from(
      [
        "key,id,name,index,lang,hash,text,divergent,source,target",
        "part1/txtres/battle,battle,$row0,0,gr,$123,Hallo,false,false,false",
        "part1/txtres/battle,battle,$row0,0,us,$abc,Hello,false,true,false",
        "part1/txtres/battle,battle,$row0,0,br,$def,Olá,false,false,true",
        "part1/txtres/battle,battle,$row1,1,us,$456,,false,false,false",
        "part1/txtres/battle,battle,$row1,1,br,$789,Traduzido,false,false,false",
      ].join("\n"),
      "utf8",
    );
    const format = new FFXFormat("PT", create_ports());
    const read = await format.read_from_stream(original, "resources.csv");

    expect(read.file_type).toBe("FFX_CSV");
    expect(read.items).toHaveLength(1);
    expect(read.items[0]).toMatchObject({ src: "Hello", row: 0, tag: "part1/txtres/battle" });
    const extra = JSON.parse(String(read.items[0]!.extra_field));
    expect(extra).toMatchObject({
      ffx_name: "$row0",
      ffx_format_version: 2,
      ffx_source_lang: "us",
      ffx_target_lang: "br",
      ffx_translations: {
        us: { text: "Hello", hash: "abc" },
        br: { text: "Olá", hash: "def" },
        gr: { text: "Hallo", hash: "123" },
      },
    });

    read.items[0]!.dst = "Nova tradução";
    read.items[0]!.status = "PROCESSED";
    await format.write_to_path(
      read.items,
      { translated_path: dir.path, bilingual_path: dir.path },
      () => original,
    );

    const output = fs.readFileSync(path.join(dir.path, "resources.csv"), "utf8");
    expect(output.split(/\r?\n/u)[0]).toBe(
      "key,id,name,index,lang,hash,text,divergent,source,target",
    );
    expect(output).toContain("part1/txtres/battle,battle,$row0,0,us,$abc,Hello,false,true,false");
    expect(output).toMatch(
      /part1\/txtres\/battle,battle,\$row0,0,br,\$[0-9a-f]{16},Nova tradução,false,false,true/u,
    );
    expect(output).toContain("part1/txtres/battle,battle,$row0,0,gr,$123,Hallo,false,false,false");
    expect(output).toContain(
      "part1/txtres/battle,battle,$row1,1,br,$789,Traduzido,false,false,false",
    );
  });

  it("grava CSV v1 no par source/target e preserva o header", async () => {
    using dir = fs.mkdtempDisposableSync(path.join(os.tmpdir(), "lg-ffx-csv-v1-"));
    const original = Buffer.from(
      [
        "key,id,name,index,lang,hash,text,source,target,divergent",
        "ffx/battle,battle,Potion,0,us,$abc,Potion,Potion,Poção,false",
        "ffx/battle,battle,Potion,0,jp,$123,ポーション,,,false",
      ].join("\n"),
      "utf8",
    );
    const format = new FFXFormat("PT", create_ports());
    const read = await format.read_from_stream(original, "resources.csv");
    read.items[0]!.dst = "Elixir";
    read.items[0]!.status = "PROCESSED";

    await format.write_to_path(
      read.items,
      { translated_path: dir.path, bilingual_path: dir.path },
      () => original,
    );

    const output = fs.readFileSync(path.join(dir.path, "resources.csv"), "utf8");
    expect(output.split(/\r?\n/u)[0]).toBe(
      "key,id,name,index,lang,hash,text,source,target,divergent",
    );
    expect(output).toContain("ffx/battle,battle,Potion,0,us,$abc,Potion,Potion,Elixir,false");
    expect(output).toContain("ffx/battle,battle,Potion,0,jp,$123,ポーション,,,false");
  });

  it("preserva CSV v2 multilinha e acrescenta a linha alvo ausente", async () => {
    using dir = fs.mkdtempDisposableSync(path.join(os.tmpdir(), "lg-ffx-csv-multiline-"));
    const original = Buffer.from(
      [
        "key,id,name,index,lang,hash,text,divergent,source,target,note",
        'part1/txtres/battle,battle,$row0,0,us,$abc,"Line 1\nLine 2",false,true,false,keep',
      ].join("\n"),
      "utf8",
    );
    const format = new FFXFormat("PT", create_ports());
    const read = await format.read_from_stream(original, "resources.csv");
    expect(read.items[0]!.src).toBe("Line 1\nLine 2");
    read.items[0]!.dst = "Linha 1\nLinha 2";
    read.items[0]!.status = "PROCESSED";

    await format.write_to_path(
      read.items,
      { translated_path: dir.path, bilingual_path: dir.path },
      () => original,
    );

    const output = fs.readFileSync(path.join(dir.path, "resources.csv"), "utf8");
    expect(output).toContain('"Line 1\nLine 2",false,true,false,keep');
    expect(output).toMatch(
      /part1\/txtres\/battle,battle,\$row0,0,br,\$[0-9a-f]{16},"Linha 1\nLinha 2",false,false,true,/u,
    );
  });

  it("读取 FFX XLSX 并按 key 与 index 合并语言行", async () => {
    const format = new FFXFormat("PT", create_ports());
    const content = await spreadsheet_fixture({
      A1: "key",
      B1: "id",
      C1: "name",
      D1: "index",
      E1: "lang",
      F1: "hash",
      G1: "text",
      H1: "source",
      I1: "target",
      J1: "divergent",
      A2: "battle",
      B2: "1",
      C2: "Potion",
      D2: "0",
      E2: "us",
      F2: "abc",
      G2: "Potion",
      H2: "",
      I2: "",
      J2: "false",
      A3: "battle",
      B3: "1",
      C3: "Potion",
      D3: "0",
      E3: "pt",
      F3: "def",
      G3: "Poção",
      H3: "",
      I3: "",
      J3: "false",
    });

    const result = await format.read_from_stream(content, "resources.xlsx");

    expect(result).toMatchObject({
      file_type: "FFX_XLSX",
      items: [{ src: "Potion", dst: "", row: 0, tag: "battle", status: "NONE" }],
    });
  });

  it("读取 FFX XLSX antigo (8 colunas, sem source/target)", async () => {
    const content = await spreadsheet_fixture({
      A1: "key",
      B1: "id",
      C1: "name",
      D1: "index",
      E1: "lang",
      F1: "hash",
      G1: "text",
      H1: "divergent",
      A2: "battle",
      B2: "1",
      C2: "Potion",
      D2: "0",
      E2: "us",
      F2: "abc",
      G2: "Potion",
      H2: "false",
      A3: "battle",
      B3: "1",
      C3: "Potion",
      D3: "0",
      E3: "pt",
      F3: "def",
      G3: "Poção",
      H3: "false",
    });

    const result = await new FFXFormat("PT", create_ports()).read_from_stream(
      content,
      "resources.xlsx",
    );

    expect(result).toMatchObject({
      file_type: "FFX_XLSX",
      items: [{ src: "Potion", dst: "", row: 0, tag: "battle", status: "NONE" }],
    });
  });

  it("mantém 10 colunas ao gravar XLSX v1 legado de 8 colunas", async () => {
    using dir = fs.mkdtempDisposableSync(path.join(os.tmpdir(), "lg-ffx-xlsx-old8-"));
    const original = await spreadsheet_fixture({
      A1: "key",
      B1: "id",
      C1: "name",
      D1: "index",
      E1: "lang",
      F1: "hash",
      G1: "text",
      H1: "divergent",
      A2: "battle",
      B2: "battle",
      C2: "Potion",
      D2: 0,
      E2: "us",
      F2: "$abc",
      G2: "Potion",
      H2: "false",
    });
    const format = new FFXFormat("PT", create_ports());
    const read = await format.read_from_stream(original, "resources.xlsx");
    read.items[0]!.dst = "Elixir";
    read.items[0]!.status = "PROCESSED";

    await format.write_to_path(
      read.items,
      { translated_path: dir.path, bilingual_path: dir.path },
      () => original,
    );

    const values = await spreadsheet_values(fs.readFileSync(path.join(dir.path, "resources.xlsx")));
    expect(values["H1"]).toBe("source");
    expect(values["I1"]).toBe("target");
    expect(values["J1"]).toBe("divergent");
    expect(values["K1"]).toBeUndefined();
    expect(values["I2"]).toBe("Elixir");
  });

  it("aceita header XLSX em maiúsculas", async () => {
    const original = await spreadsheet_fixture({
      A1: "KEY",
      B1: "ID",
      C1: "NAME",
      D1: "INDEX",
      E1: "LANG",
      F1: "HASH",
      G1: "TEXT",
      H1: "DIVERGENT",
      I1: "SOURCE",
      J1: "TARGET",
      A2: "battle",
      B2: "battle",
      C2: "Potion",
      D2: 0,
      E2: "us",
      F2: "$abc",
      G2: "Potion",
      H2: "false",
      I2: "true",
      J2: "false",
    });

    const result = await new FFXFormat("PT", create_ports()).read_from_stream(
      original,
      "resources.xlsx",
    );

    expect(result.file_type).toBe("FFX_XLSX");
    expect(result.items).toMatchObject([{ src: "Potion", row: 0, tag: "battle" }]);
  });

  it("devolve lista vazia para XLSX com header desconhecido", async () => {
    const original = await spreadsheet_fixture({
      A1: "alpha",
      B1: "beta",
      A2: "value",
      B2: "other",
    });

    const result = await new FFXFormat("PT", create_ports()).read_from_stream(
      original,
      "resources.xlsx",
    );

    expect(result).toEqual({ items: [], file_type: "NONE" });
    await expect(read_ffx_xlsx(original, "resources.xlsx")).resolves.toEqual([]);
  });

  it("grava XLSX v1 no par source/target e preserva as referências", async () => {
    using dir = fs.mkdtempDisposableSync(path.join(os.tmpdir(), "lg-ffx-xlsx-v1-"));
    const original = await spreadsheet_fixture({
      A1: "key",
      B1: "id",
      C1: "name",
      D1: "index",
      E1: "lang",
      F1: "hash",
      G1: "text",
      H1: "source",
      I1: "target",
      J1: "divergent",
      A2: "ffx/battle",
      B2: "battle",
      C2: "Potion",
      D2: 0,
      E2: "us",
      F2: "$abc",
      G2: "Potion",
      H2: "Potion",
      I2: "Poção",
      J2: "false",
      A3: "ffx/battle",
      B3: "battle",
      C3: "Potion",
      D3: 0,
      E3: "jp",
      F3: "$123",
      G3: "ポーション",
      H3: "",
      I3: "",
      J3: "false",
    });
    const format = new FFXFormat("PT", create_ports());
    const read = await format.read_from_stream(original, "resources.xlsx");
    read.items[0]!.dst = "Elixir";
    read.items[0]!.status = "PROCESSED";

    await format.write_to_path(
      read.items,
      { translated_path: dir.path, bilingual_path: dir.path },
      () => original,
    );

    const values = await spreadsheet_values(fs.readFileSync(path.join(dir.path, "resources.xlsx")));
    expect(values["G2"]).toBe("Potion");
    expect(values["H2"]).toBe("Potion");
    expect(values["I2"]).toBe("Elixir");
    expect(values["G3"]).toBe("ポーション");
  });

  it("lê e grava XLSX v2 sem sobrescrever a linha fonte", async () => {
    using dir = fs.mkdtempDisposableSync(path.join(os.tmpdir(), "lg-ffx-xlsx-v2-"));
    const original = await spreadsheet_fixture({
      A1: "key",
      B1: "id",
      C1: "name",
      D1: "index",
      E1: "lang",
      F1: "hash",
      G1: "text",
      H1: "divergent",
      I1: "source",
      J1: "target",
      A2: "part1/txtres/battle",
      B2: "battle",
      C2: "$row0",
      D2: 0,
      E2: "us",
      F2: "$abc",
      G2: "Hello",
      H2: "false",
      I2: "true",
      J2: "false",
      A3: "part1/txtres/battle",
      B3: "battle",
      C3: "$row0",
      D3: 0,
      E3: "br",
      F3: "$def",
      G3: "Olá",
      H3: "false",
      I3: "false",
      J3: "true",
      A4: "part1/txtres/battle",
      B4: "battle",
      C4: "$row0",
      D4: 0,
      E4: "gr",
      F4: "$123",
      G4: "Hallo",
      H4: "false",
      I4: "false",
      J4: "false",
    });
    const format = new FFXFormat("PT", create_ports());
    const read = await format.read_from_stream(original, "resources.xlsx");

    expect(read.file_type).toBe("FFX_XLSX");
    expect(read.items).toHaveLength(1);
    expect(read.items[0]).toMatchObject({ src: "Hello", row: 0 });
    const extra = JSON.parse(String(read.items[0]!.extra_field));
    expect(extra).toMatchObject({
      ffx_format_version: 2,
      ffx_source_lang: "us",
      ffx_target_lang: "br",
      ffx_translations: {
        us: { text: "Hello", hash: "abc" },
        br: { text: "Olá", hash: "def" },
        gr: { text: "Hallo", hash: "123" },
      },
    });

    read.items[0]!.dst = "Nova tradução";
    read.items[0]!.status = "PROCESSED";
    await format.write_to_path(
      read.items,
      { translated_path: dir.path, bilingual_path: dir.path },
      () => original,
    );

    const values = await spreadsheet_values(fs.readFileSync(path.join(dir.path, "resources.xlsx")));
    expect(values["G2"]).toBe("Hello");
    expect(values["I2"]).toBe("true");
    expect(values["J2"]).toBe("false");
    expect(values["E3"]).toBe("br");
    expect(values["G3"]).toBe("Nova tradução");
    expect(values["F3"]).toMatch(/^\$[0-9a-f]{16}$/u);
    expect(values["I3"]).toBe("false");
    expect(values["J3"]).toBe("true");
    expect(values["G4"]).toBe("Hallo");
  });

  it("读取 FFX Strings 并保留文件键与行号", async () => {
    const format = new FFXFormat("PT", create_ports());
    const content = Buffer.from(
      ["/*key=battle row_count=1*/", "battle:0:us║$abc = Potion"].join("\n"),
      "utf8",
    );

    const result = await format.read_from_stream(content, "resources.strings");

    expect(result).toMatchObject({
      file_type: "FFX_STRINGS",
      items: [{ src: "Potion", dst: "", row: 0, tag: "battle", status: "NONE" }],
    });
  });

  it("读取 FFX Strings v2 并按行语言还原 source/target", async () => {
    const format = new FFXFormat("PT", create_ports());
    const content = Buffer.from(
      [
        "/*key=part1/zone/z002/txtres row_count=2 version=2 source=us target=br*/",
        "zone/z002/txtres:$row0:0:us║$0000000000000001 = Hello",
        "zone/z002/txtres:$row0:0:br║$0000000000000002 = Olá",
        "zone/z002/txtres:$row0:0:jp║$0000000000000003 = こんにちは",
        "zone/z002/txtres:$row1:1:us║$0000000000000001 = $0000000000000001",
        "zone/z002/txtres:$row1:1:jp║$0000000000000003 = こんにちは",
      ].join("\n"),
      "utf8",
    );

    const result = await format.read_from_stream(content, "ac.strings");

    expect(result.file_type).toBe("FFX_STRINGS");
    expect(result.items).toHaveLength(2);
    const [first, second] = result.items;
    expect(first).toMatchObject({
      src: "Hello",
      dst: "",
      row: 0,
      tag: "zone/z002/txtres",
      status: "NONE",
    });

    const extra = JSON.parse(String(first!.extra_field));
    expect(extra).toMatchObject({
      ffx_key: "zone/z002/txtres",
      ffx_name: "$row0",
      ffx_metadata: {
        key: "part1/zone/z002/txtres",
        rowCount: 2,
        version: 2,
        source: "us",
        target: "br",
      },
    });
    expect(extra.ffx_translations).toMatchObject({
      us: { text: "Hello", hash: "0000000000000001" },
      br: { text: "Olá", hash: "0000000000000002" },
      jp: { text: "こんにちは", hash: "0000000000000003" },
    });
    // A ref "$hash" é resolvida pela tabela do próprio arquivo.
    expect(second).toMatchObject({ src: "Hello", row: 1, tag: "zone/z002/txtres" });
  });

  it("读取 FFX Strings v2 时 desfaz o escape do valor", async () => {
    const format = new FFXFormat("PT", create_ports());
    const content = Buffer.from(
      [
        "/*key=zone/z004/txtres row_count=1 version=2 source=us target=br*/",
        "zone/z004/txtres:0:us║$0000000000000001 = Line 1\\nLine 2\\║tail",
      ].join("\n"),
      "utf8",
    );

    const result = await format.read_from_stream(content, "resources.strings");

    expect(result.items[0]!.src).toBe("Line 1\nLine 2║tail");
  });

  it("写回 FFX Strings 时保持 v2 e preserva as referências", async () => {
    using dir = fs.mkdtempDisposableSync(path.join(os.tmpdir(), "lg-ffx-strings-"));
    const original = Buffer.from(
      [
        "/*key=part1/zone/z002/txtres row_count=1 version=2 source=us target=br*/",
        "zone/z002/txtres:$row0:0:us║$0000000000000001 = Hello",
        "zone/z002/txtres:$row0:0:br║$0000000000000002 = Olá",
        "zone/z002/txtres:$row0:0:jp║$0000000000000003 = こんにちは",
        "/*key=part1/zone/z003/txtres row_count=1 version=2 source=us target=br*/",
        "zone/z003/txtres:$row0:0:us║$0000000000000004 = Bye",
        "zone/z003/txtres:$row0:0:br║$0000000000000005 = Tchau",
      ].join("\n"),
      "utf8",
    );
    const format = new FFXFormat("PT", create_ports());
    const read = await format.read_from_stream(original, "resources.strings");
    read.items[0]!.dst = "Olá, mundo";
    read.items[0]!.status = "PROCESSED";

    await format.write_to_path(
      read.items,
      { translated_path: dir.path, bilingual_path: dir.path },
      () => original,
    );

    const written = fs.readFileSync(path.join(dir.path, "resources.strings"), "utf8");
    expect(written).toContain(
      "/*key=part1/zone/z002/txtres row_count=1 version=2 source=us target=br*/",
    );
    expect(written).toContain("zone/z002/txtres:$row0:0:us║$0000000000000001 = Hello");
    expect(written).toContain("zone/z002/txtres:$row0:0:br║$0000000000000002 = Olá, mundo");
    expect(written).toContain("zone/z002/txtres:$row0:0:jp║$0000000000000003 = こんにちは");
    expect(written).not.toContain("║source = ");
    expect(written).not.toContain("║target = ");

    // Cada header acompanha o seu bloco: o segundo header vem antes das linhas dele.
    const secondHeader = written.indexOf("/*key=part1/zone/z003/txtres");
    expect(secondHeader).toBeGreaterThan(0);
    expect(written.slice(secondHeader)).toMatch(
      /^\/\*key=part1\/zone\/z003\/txtres row_count=1 version=2 source=us target=br\*\/\nzone\/z003\/txtres:\$row0:0:us/u,
    );
  });

  it("读取 FFX Strings v1 e preserva a projeção inline ao escrever", async () => {
    using dir = fs.mkdtempDisposableSync(path.join(os.tmpdir(), "lg-ffx-strings-v1-"));
    const original = Buffer.from(
      [
        "/*key=battle row_count=1*/",
        "battle:0:us║$0000000000000001 = Potion║source = Potion║target = Poção",
        "battle:0:jp║$0000000000000002 = ポーション",
      ].join("\n"),
      "utf8",
    );
    const format = new FFXFormat("PT", create_ports());
    const read = await format.read_from_stream(original, "resources.strings");

    expect(read.items).toHaveLength(1);
    expect(read.items[0]!.src).toBe("Potion");
    const extra = JSON.parse(String(read.items[0]!.extra_field));
    expect(extra.ffx_translations.us.target).toBe("Poção");

    await format.write_to_path(
      read.items,
      { translated_path: dir.path, bilingual_path: dir.path },
      () => original,
    );

    const written = fs.readFileSync(path.join(dir.path, "resources.strings"), "utf8");
    expect(written).toContain("/*key=battle row_count=1*/");
    expect(written).toContain(
      "battle:0:us║$0000000000000001 = Potion║source = Potion║target = Poção",
    );
    expect(written).toContain("battle:0:jp║$0000000000000002 = ポーション");
  });

  it("写回 FFX CSV 时保留公式样式与分隔符译文原文", async () => {
    using dir = fs.mkdtempDisposableSync(path.join(os.tmpdir(), "lg-ffx-csv-"));
    const original = Buffer.from(
      [
        "key,id,name,index,lang,hash,text,divergent",
        "menu,1,=SUM(A1:A2),0,us,$abc,=SUM(A1:A2),false",
        "menu,1,=SUM(A1:A2),0,pt,$def,=SUM(A1:A2),false",
      ].join("\n"),
      "utf8",
    );

    await new FFXFormat("PT", create_ports()).write_to_path(
      [
        create_ffx_item({
          src: "=SUM(A1:A2)",
          dst: "=SUM(A1:A2)",
          status: "PROCESSED",
          file_type: "FFX_CSV",
          file_path: "resources.csv",
          tag: "menu",
          extra_field: JSON.stringify({
            ffx_key: "menu",
            ffx_id: "1",
            ffx_name: "=SUM(A1:A2)",
            ffx_hash: "def",
            ffx_divergent: false,
            ffx_translations: { us: { text: "=SUM(A1:A2)", hash: "abc" } },
          }),
        }),
        create_ffx_item({
          src: "- Auto -",
          dst: "- Auto -",
          status: "PROCESSED",
          file_type: "FFX_CSV",
          file_path: "resources.csv",
          tag: "menu",
          row: 1,
          extra_field: JSON.stringify({
            ffx_key: "menu",
            ffx_id: "2",
            ffx_name: "- Auto -",
            ffx_hash: "def2",
            ffx_divergent: false,
            ffx_translations: { us: { text: "- Auto -", hash: "abc2" } },
          }),
        }),
      ],
      { translated_path: dir.path, bilingual_path: dir.path },
      () => original,
    );

    const written = fs.readFileSync(path.join(dir.path, "resources.csv"), "utf8");
    expect(written).toContain(",=SUM(A1:A2),");
    expect(written).toContain(",- Auto -,");
  });
});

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
