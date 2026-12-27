import { xxh64_hex } from "./hash";
import { FfxJsonTool } from "./json-tool";
import { add_hash_prefix, read_ffx_extra, strip_hash_prefix } from "./ffx-common";
import { create_ffx_item, read_ffx_translation, type FfxItem } from "./types";

export type TabularVersion = 1 | 2 | 3;
export type TabularDetectedVersion = TabularVersion | 4;
export type TabularRecord = string[];

export type TabularDocument = {
  version: TabularVersion;
  legacy: boolean;
  header: string[];
  rows: TabularRecord[];
};

type TabularFormat = {
  version: TabularVersion;
  source: string;
  target: string;
  sourceColumn: number;
  targetColumn: number;
  divergentColumn: number;
};

type TabularGroup = {
  key: string;
  id: string;
  name: string;
  index: number;
  row_key: string;
  divergent: boolean;
  translations: Map<
    string,
    { text: string; hash: string; divergent: boolean; source?: string; target?: string }
  >;
};

type TabularRowLookup = Map<string, TabularRecord[]>;

const COL_KEY = 0;
const COL_ID = 1;
const COL_NAME = 2;
const COL_INDEX = 3;
const COL_LANG = 4;
const COL_HASH = 5;
const COL_TEXT = 6;

export const HEADER_V1 = [
  "key",
  "id",
  "name",
  "index",
  "lang",
  "hash",
  "text",
  "source",
  "target",
  "divergent",
];
export const HEADER_V2 = [
  "key",
  "id",
  "name",
  "index",
  "lang",
  "hash",
  "text",
  "divergent",
  "source",
  "target",
];
export const HEADER_V3 = [...HEADER_V2, "row_key"];
const HEADER_OLD = ["key", "id", "name", "index", "lang", "hash", "text", "divergent"];
const HEADER_V4 = ["key", "text", "divergent"];
export const COL_ROW_KEY = 10;

function normalized_header(header: readonly string[]): string[] {
  return header.map((cell) => cell.trim().toLowerCase());
}

/** Detecta a gramática pelo header (nomes e ordem), inclusive a v4. */
export function detect_tabular_version(header: readonly string[]): TabularDetectedVersion {
  const normalized = normalized_header(header);
  if (normalized.length >= 2 && normalized[0] === "key" && normalized[1] === "text") {
    if (normalized.length < 3 || normalized[2] === HEADER_V4[2]) return 4;
    throw new Error(`FFX tabular: header v4 inválido (esperado ${HEADER_V4.join(",")})`);
  }
  if (normalized.length < 8) {
    throw new Error(
      `FFX tabular: header inválido (esperado v1, v2, v3 ou v4; mínimo 8 colunas, veio ${normalized.length})`,
    );
  }
  if (normalized.length >= HEADER_V3.length && matches_header(normalized, HEADER_V3)) return 3;
  if (matches_header(normalized, HEADER_V2)) return 2;
  if (matches_header(normalized, HEADER_V1)) return 1;
  if (matches_header(normalized, HEADER_OLD)) return 1;
  throw new Error("FFX tabular: header inválido (esperado v1, v2, v3 ou v4)");
}

/** CSV/XLSX legado: escolhe a gramática pelo header. */
export function read_tabular_document(records: readonly TabularRecord[]): TabularDocument {
  const header = (records[0] ?? []).map((cell) => cell.trim());
  const version = detect_tabular_version(header);
  if (version === 4) {
    throw new Error("FFX tabular: v4 exige leitura por chave gtk1");
  }
  if (version === 3) {
    return { version: 3, legacy: false, header, rows: records.slice(1).map((row) => [...row]) };
  }
  if (version === 2) {
    return { version: 2, legacy: false, header, rows: records.slice(1).map((row) => [...row]) };
  }
  return {
    version: 1,
    legacy: matches_header(normalized_header(header), HEADER_OLD),
    header,
    rows: records.slice(1).map((row) => [...row]),
  };
}

export function read_tabular_items(records: readonly TabularRecord[], rel_path: string): FfxItem[] {
  const document = read_tabular_document(records);
  const format = tabular_format(document);
  const groups = new Map<string, TabularGroup>();

  for (const row of document.rows) {
    const minimum = document.version === 1 ? 8 : 10;
    if (row.length < minimum) continue;
    const key = row[COL_KEY] ?? "";
    if (key === "") continue;
    const id = row[COL_ID] ?? "";
    const name = row[COL_NAME] ?? "";
    const index = read_index(row[COL_INDEX]);
    const lang = (row[COL_LANG] ?? "").trim().toLowerCase();
    if (lang === "") continue;
    const hash = strip_hash_prefix(row[COL_HASH] ?? "");
    const text = row[COL_TEXT] ?? "";
    const divergent = row[format.divergentColumn] === "true";
    const source =
      format.version === 1 && format.sourceColumn >= 0 ? (row[format.sourceColumn] ?? "") : "";
    const target =
      format.version === 1 && format.targetColumn >= 0 ? (row[format.targetColumn] ?? "") : "";
    const rowKey =
      document.version === 3 && row.length > COL_ROW_KEY ? (row[COL_ROW_KEY] ?? "").trim() : "";
    const identity = group_identity(key, id, name, index);
    let group = groups.get(identity);
    if (group === undefined) {
      group = { key, id, name, index, row_key: rowKey, divergent, translations: new Map() };
      groups.set(identity, group);
    } else if (group.row_key === "" && rowKey !== "") {
      group.row_key = rowKey;
    }
    group.divergent ||= divergent;
    group.translations.set(lang, { text, hash, divergent, source, target });
  }

  const items: FfxItem[] = [];
  for (const group of groups.values()) {
    const sourceEntry = group.translations.get(format.source);
    let src = (format.version === 1 ? sourceEntry?.source : "") || sourceEntry?.text || "";
    if (src === "") {
      for (const [lang, translation] of group.translations) {
        if (lang !== format.target && translation.text !== "") {
          src = translation.text;
          break;
        }
      }
    }
    const translations: Record<
      string,
      { text: string; hash: string; divergent: boolean; source?: string; target?: string }
    > = {};
    for (const [lang, translation] of group.translations) translations[lang] = translation;
    if (Object.keys(translations).length === 0) continue;

    const extraField = {
      ffx_key: group.key,
      ffx_id: group.id,
      ffx_name: group.name,
      ffx_row_key: group.row_key,
      ffx_metadata: { key: group.key, id: group.id },
      ffx_format_version: format.version,
      ffx_source_lang: format.source,
      ffx_target_lang: format.target,
      ffx_translations: translations,
      ffx_divergent: group.divergent,
    };
    items.push(
      create_ffx_item({
        src,
        dst: "",
        row: group.index,
        file_type: "",
        file_path: rel_path,
        tag: group.key,
        extra_field: FfxJsonTool.stringifyStrict(extraField),
        status: "NONE",
      }),
    );
  }
  return items;
}

/** Atualiza o documento tabular preservando versão, declarações e referências. */
export function render_tabular_document(
  document: TabularDocument,
  items: readonly FfxItem[],
): TabularDocument {
  const output = upgrade_old_header(document);
  const format = tabular_format(output);
  const rowLookup = index_tabular_rows(output.rows);

  for (const item of items) {
    const translation = read_ffx_translation(item);
    if (translation === undefined) continue;
    const extra = read_ffx_extra(item.extra_field);
    const translations = extra.ffx_translations ?? {};
    const sourceLang = extra.ffx_source_lang ?? format.source;
    const targetLang = extra.ffx_target_lang ?? format.target;
    const sourceEntry = translations[sourceLang];
    const source =
      (format.version === 1 ? sourceEntry?.source : "") || sourceEntry?.text || item.src;
    const identity = item_identity(item, extra);
    const rowKey = extra.ffx_row_key ?? "";

    if (format.version === 1) {
      let row = find_language_row(rowLookup, identity, sourceLang);
      if (row === undefined) {
        row = append_row(
          output.rows,
          rowLookup,
          identity,
          sourceLang,
          source,
          source_hash(translations, sourceLang, source),
        );
        row[format.divergentColumn] = extra.ffx_divergent ? "true" : "false";
      }
      row[format.sourceColumn] = source;
      row[format.targetColumn] = translation;
      continue;
    }

    let targetRow = find_language_row(rowLookup, identity, targetLang);
    if (targetRow === undefined && translation !== "") {
      targetRow = append_row(
        output.rows,
        rowLookup,
        identity,
        targetLang,
        translation,
        xxh64_hex(translation),
        format.version === 3 ? rowKey : "",
      );
      targetRow[format.divergentColumn] = "false";
    }
    if (targetRow !== undefined) {
      targetRow[COL_TEXT] = translation;
      targetRow[COL_HASH] = translation === "" ? "" : add_hash_prefix(xxh64_hex(translation));
      if (format.version === 3 && targetRow.length > COL_ROW_KEY && targetRow[COL_ROW_KEY] === "") {
        targetRow[COL_ROW_KEY] = rowKey;
      }
    }

    const sourceRow = find_language_row(rowLookup, identity, sourceLang);
    if (sourceRow === undefined) {
      const appended = append_row(
        output.rows,
        rowLookup,
        identity,
        sourceLang,
        source,
        source_hash(translations, sourceLang, source),
        format.version === 3 ? rowKey : "",
      );
      appended[format.divergentColumn] = extra.ffx_divergent ? "true" : "false";
    }
  }

  for (const row of output.rows) {
    if (row.length < output.header.length) {
      row.push(...Array.from<string>({ length: output.header.length - row.length }).fill(""));
    }
  }
  declare_language_rows(output, format);
  return output;
}

function tabular_format(document: TabularDocument): TabularFormat {
  if (document.version === 1) {
    return {
      version: 1,
      source: "us",
      target: "br",
      sourceColumn: document.legacy ? -1 : 7,
      targetColumn: document.legacy ? -1 : 8,
      divergentColumn: document.legacy ? 7 : 9,
    };
  }

  let source = "";
  let target = "";
  let sourceCount = 0;
  let targetCount = 0;
  for (const row of document.rows) {
    if (row[8] === "true") {
      sourceCount += 1;
      source ||= row[4] ?? "";
    }
    if (row[9] === "true") {
      targetCount += 1;
      target ||= row[4] ?? "";
    }
  }
  if (sourceCount > 1 || targetCount > 1) {
    throw new Error(
      `FFX tabular v${document.version}: mais de uma declaração source=true ou target=true`,
    );
  }
  source ||= "us";
  target ||= "br";
  if (source === target) {
    throw new Error(`FFX tabular v${document.version}: source e target são iguais (${source})`);
  }
  return {
    version: document.version,
    source,
    target,
    sourceColumn: 8,
    targetColumn: 9,
    divergentColumn: 7,
  };
}

function upgrade_old_header(document: TabularDocument): TabularDocument {
  if (document.version !== 1 || !document.legacy) return document;
  return {
    version: 1,
    legacy: false,
    header: [...HEADER_V1, ...document.header.slice(HEADER_OLD.length)],
    rows: document.rows.map((row) => [...row.slice(0, 7), "", "", row[7] ?? "", ...row.slice(8)]),
  };
}

function declare_language_rows(document: TabularDocument, format: TabularFormat): void {
  if (format.version === 1) return;
  let sourceDeclared = false;
  let targetDeclared = false;
  for (const row of document.rows) {
    if (row.length < 10) continue;
    const isSource: boolean = row[4] === format.source && !sourceDeclared;
    const isTarget: boolean = row[4] === format.target && !targetDeclared;
    row[8] = isSource ? "true" : "false";
    row[9] = isTarget ? "true" : "false";
    sourceDeclared ||= isSource;
    targetDeclared ||= isTarget;
  }
}

function source_hash(
  translations: Record<string, { hash?: string } | undefined>,
  language: string,
  source: string,
): string {
  return translations[language]?.hash || (source === "" ? "" : xxh64_hex(source));
}

function item_identity(
  item: FfxItem,
  extra: ReturnType<typeof read_ffx_extra>,
): [string, string, string, number] {
  return [extra.ffx_key ?? item.tag, extra.ffx_id ?? "", extra.ffx_name ?? "", item.row];
}

function index_tabular_rows(rows: readonly TabularRecord[]): TabularRowLookup {
  const lookup: TabularRowLookup = new Map();
  for (const row of rows) {
    add_row_to_lookup(lookup, row);
  }
  return lookup;
}

function find_language_row(
  lookup: TabularRowLookup,
  identity: [string, string, string, number],
  language: string,
): TabularRecord | undefined {
  const exact = lookup.get(group_identity(...identity));
  const loose = lookup.get(group_identity(identity[0], "", identity[2], identity[3]));
  return exact?.find((row) => row[4] === language) ?? loose?.find((row) => row[4] === language);
}

function append_row(
  rows: TabularRecord[],
  lookup: TabularRowLookup,
  identity: [string, string, string, number],
  language: string,
  text: string,
  hash: string,
  row_key = "",
): TabularRecord {
  const width = Math.max(10, rows[0]?.length ?? 10, row_key === "" ? 0 : 11);
  const row = Array.from<string>({ length: width }).fill("");
  row[0] = identity[0];
  row[1] = identity[1];
  row[2] = identity[2];
  row[3] = String(identity[3]);
  row[4] = language;
  row[5] = hash === "" ? "" : add_hash_prefix(hash);
  row[6] = text;
  if (row_key !== "") row[COL_ROW_KEY] = row_key;
  rows.push(row);
  add_row_to_lookup(lookup, row);
  return row;
}

function add_row_to_lookup(lookup: TabularRowLookup, row: TabularRecord): void {
  const key = row[0] ?? "";
  const id = row[1] ?? "";
  const name = row[2] ?? "";
  const index = read_index(row[3]);
  const identities =
    id === ""
      ? [group_identity(key, "", name, index)]
      : [group_identity(key, id, name, index), group_identity(key, "", name, index)];
  for (const identity of identities) {
    const group = lookup.get(identity) ?? [];
    group.push(row);
    lookup.set(identity, group);
  }
}

function group_identity(key: string, id: string, name: string, index: number): string {
  return JSON.stringify([key, id, name, index]);
}

function read_index(value: string | undefined): number {
  return /^\d+$/u.test(value ?? "") ? Number.parseInt(value!, 10) : 0;
}

function matches_header(header: readonly string[], expected: readonly string[]): boolean {
  return expected.every((cell, index) => header[index]?.trim().toLowerCase() === cell);
}
