import { xxh64_hex } from "./hash";
import { FfxJsonTool } from "./json-tool";
import { is_json_v4_compact_extra, merge_json_v4 } from "./json-v4";
import type { FfxFormatPorts } from "./ports";
import { parse_gtk1 } from "./textkey";
import { create_ffx_item, read_ffx_translation, type FfxItem } from "./types";
import { add_hash_prefix, read_ffx_extra, strip_hash_prefix } from "./ffx-common";

/** Identidade do artefato JSON do FFX Resources. */
export const FFX_JSON_FILE_TYPE = "FFX_JSON";

type JsonFormatVersion = 1 | 2 | 3 | 4;

type JsonRow = {
  index: number;
  key?: string;
  name?: string;
  character?: string;
  kind?: string;
  hash?: Record<string, string>;
  text?: Record<string, string>;
  original?: Record<string, string>;
  missingInOriginal?: boolean;
  missingInTranslated?: boolean;
  divergent?: boolean;
  source?: string;
  target?: string;
};

type JsonEntry = {
  metadata?: Record<string, unknown>;
  rows?: JsonRow[];
};

type JsonDocument = Record<string, JsonEntry>;

type JsonFormat = {
  version: JsonFormatVersion;
  source: string;
  target: string;
};

type JsonRowLookup = {
  byIdentity: Map<string, JsonRow>;
  byIndex: Map<string, JsonRow[]>;
};

/** FFX JSON tem metadata/rows por file_key. */
export function is_ffx_json(data: unknown): boolean {
  if (typeof data !== "object" || data === null || Array.isArray(data)) return false;
  const obj = data as Record<string, unknown>;
  const firstKey = Object.keys(obj)[0];
  if (!firstKey) return false;
  const entry = obj[firstKey];
  return typeof entry === "object" && entry !== null && "metadata" in entry && "rows" in entry;
}

/** v1 não declara versão; v2/v3/v4 declaram versão e par source/target no metadata. */
function detect_json_format(data: JsonDocument): JsonFormat {
  let source = "us";
  let target = "br";
  let sawV1 = false;
  let saw_declared = false;
  const versions = new Set<Exclude<JsonFormatVersion, 1>>();

  for (const entry of Object.values(data)) {
    const metadata = entry.metadata ?? {};
    const rawVersion = metadata["format_version"];
    if (rawVersion === undefined) {
      sawV1 = true;
      continue;
    }
    if (rawVersion !== 2 && rawVersion !== 3 && rawVersion !== 4) {
      throw new Error(
        `FFX JSON: versão de formato ${typeof rawVersion === "number" ? rawVersion : JSON.stringify(rawVersion)} não suportada (máximo 4)`,
      );
    }
    const entrySource = read_language(metadata["source_lang"]);
    const entryTarget = read_language(metadata["target_lang"]);
    if (entrySource === "" || entryTarget === "") {
      throw new Error(`FFX JSON v${rawVersion} sem source_lang/target_lang no metadata`);
    }
    if (entrySource === entryTarget) {
      throw new Error(`FFX JSON: source_lang e target_lang são iguais (${entrySource})`);
    }
    versions.add(rawVersion);
    if (!saw_declared) {
      source = entrySource;
      target = entryTarget;
      saw_declared = true;
    } else if (source !== entrySource || target !== entryTarget) {
      throw new Error("FFX JSON: declaração source_lang/target_lang inconsistente entre entradas");
    }
  }

  if (versions.size === 0) return { version: 1, source, target };
  const sorted_versions = [...versions].sort((left, right) => left - right);
  if (sorted_versions.length > 1) {
    throw new Error(
      `FFX JSON: entradas v${sorted_versions[0]} e v${sorted_versions[1]} misturadas`,
    );
  }
  const [version] = sorted_versions;
  if (sawV1) throw new Error(`FFX JSON: entradas v1 e v${version} misturadas`);
  return { version: version!, source, target };
}

/** Lê o JSON do FFX Resources para itens do projeto. */
export function read_ffx_json(data: unknown, rel_path: string): FfxItem[] {
  const document = data as JsonDocument;
  const format = detect_json_format(document);
  const source_table = build_source_table(document, format.source);
  const items: FfxItem[] = [];

  for (const [fileKey, entry] of Object.entries(document)) {
    if (!entry.rows) continue;
    for (const row of entry.rows) {
      if (format.version >= 3) {
        const item = read_portable_row(fileKey, entry, row, format, rel_path);
        if (item !== null) items.push(item);
        continue;
      }
      const textMap = row.text ?? {};
      const hashMap = row.hash ?? {};
      const src = read_source_text(row, format, source_table);
      if (src === "") continue; // sem o idioma-fonte a row não existe no artefato
      const translations: Record<
        string,
        { text: string; hash: string; source?: string; target?: string }
      > = {};
      const languages = new Set([
        ...Object.keys(textMap),
        ...Object.keys(hashMap),
        format.source,
        format.target,
      ]);
      for (const lang of languages) {
        const raw = textMap[lang] ?? "";
        const text =
          lang === format.source
            ? src
            : lang === format.target && format.version === 1
              ? (row.target ?? raw)
              : raw;
        const hash = strip_hash_prefix(hashMap[lang] ?? "");
        if (text === "" && hash === "" && lang !== format.source && lang !== format.target)
          continue;
        translations[lang] = {
          text,
          hash,
          ...(lang === format.source && row.source !== undefined ? { source: row.source } : {}),
          ...(lang === format.source && row.target !== undefined ? { target: row.target } : {}),
        };
      }

      const extraField = {
        ffx_key: fileKey,
        ffx_name: row.name ?? "",
        ffx_row_key: row.key ?? "",
        ffx_metadata: entry.metadata ?? {},
        ffx_format_version: format.version,
        ffx_source_lang: format.source,
        ffx_target_lang: format.target,
        ffx_translations: translations,
        ffx_original: row.original,
        ffx_missingInOriginal: row.missingInOriginal,
        ffx_missingInTranslated: row.missingInTranslated,
        ffx_divergent: row.divergent,
        ffx_character: row.character,
        ffx_kind: row.kind,
      };

      items.push(
        create_ffx_item({
          src,
          dst: "",
          row: row.index,
          file_type: FFX_JSON_FILE_TYPE,
          file_path: rel_path,
          tag: fileKey,
          extra_field: FfxJsonTool.stringifyStrict(extraField),
          status: "NONE",
        }),
      );
    }
  }

  return items;
}

function read_portable_row(
  fileKey: string,
  entry: JsonEntry,
  row: JsonRow,
  format: JsonFormat,
  rel_path: string,
): FfxItem | null {
  const rowKey = typeof row.key === "string" ? row.key : "";
  if (format.version === 4 && rowKey.trim() !== "") {
    try {
      parse_gtk1(rowKey.trim());
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(`FFX JSON: chave da row ${fileKey}[${row.index}] não é gtk1 (v4): ${detail}`);
    }
  }

  const textMap = row.text ?? {};
  const inlineSource = typeof row.source === "string" ? row.source : "";
  let src = inlineSource;
  if (src === "") {
    src = textMap[format.source] ?? "";
  }
  // Sem o idioma-fonte (vazio ou ausente), a row não existe: referências não
  // viram fonte emprestada.
  if (src === "") return null;
  const targetText = typeof row.target === "string" ? row.target : "";

  const translations: Record<
    string,
    { text: string; hash: string; source?: string; target?: string }
  > = {};
  translations[format.source] = {
    text: src,
    hash: src === "" ? "" : xxh64_hex(src),
  };
  translations[format.target] = {
    text: targetText,
    hash: targetText === "" ? "" : xxh64_hex(targetText),
  };
  for (const [lang, text] of Object.entries(textMap)) {
    if (lang === format.source || lang === format.target || text === "") continue;
    translations[lang] = { text, hash: xxh64_hex(text) };
  }

  const extraField = {
    ffx_key: fileKey,
    ffx_name: row.name ?? "",
    ffx_row_key: rowKey,
    ffx_metadata: entry.metadata ?? {},
    ffx_format_version: format.version,
    ffx_source_lang: format.source,
    ffx_target_lang: format.target,
    ffx_translations: translations,
    ffx_original: row.original,
    ffx_missingInOriginal: row.missingInOriginal,
    ffx_missingInTranslated: row.missingInTranslated,
    ffx_divergent: row.divergent,
    ffx_character: row.character,
    ffx_kind: row.kind,
  };

  return create_ffx_item({
    src,
    dst: "",
    row: Number.isInteger(row.index) ? row.index : 0,
    file_type: FFX_JSON_FILE_TYPE,
    file_path: rel_path,
    tag: fileKey,
    extra_field: FfxJsonTool.stringifyStrict(extraField),
    status: "NONE",
  });
}

/** Atualiza as traduções do JSON original, preservando o restante do arquivo. */
export function render_ffx_json(items: readonly FfxItem[], original_text: string): string {
  const originalData = FfxJsonTool.parseStrict(original_text) as JsonDocument;
  const format = detect_json_format(originalData);
  const rowLookup = build_json_row_lookup(originalData);

  for (const item of items) {
    const translation = read_ffx_translation(item);
    if (translation === undefined) continue;
    const entry = originalData[item.tag];
    if (!entry?.rows) continue;

    const extra = read_ffx_extra(item.extra_field);
    const sourceLang = extra.ffx_source_lang ?? format.source;
    const targetLang = extra.ffx_target_lang ?? format.target;
    const row = find_json_row(rowLookup, item, extra.ffx_row_key, extra.ffx_name);
    if (row === undefined) continue;

    if (format.version >= 3) {
      if (translation === "") delete row.target;
      else row.target = translation;
      continue;
    }

    const translations = extra.ffx_translations ?? {};
    const source = translations[sourceLang]?.text ?? item.src;

    if (format.version === 1) {
      row.source = source;
      row.target = translation;
      row.hash ??= {};
      if (row.hash[sourceLang] === undefined && source !== "") {
        row.hash[sourceLang] = add_hash_prefix(xxh64_hex(source));
      }
      continue;
    }

    row.text ??= {};
    row.hash ??= {};
    if (translation === "") {
      delete row.text[targetLang];
      delete row.hash[targetLang];
    } else {
      row.text[targetLang] = translation;
      row.hash[targetLang] = add_hash_prefix(xxh64_hex(translation));
    }
  }

  return FfxJsonTool.stringifyStrict(originalData, { indent: 2 });
}

/** Grava o JSON no diretório de tradução; o plugin usa render_ffx_json. */
export function render_ffx_json_for_asset(
  original: Uint8Array | string,
  items: readonly FfxItem[],
  rel_path: string,
): Uint8Array | string {
  let compact_count = 0;
  for (const item of items) {
    const extra = read_ffx_extra(item.extra_field);
    if (is_json_v4_compact_extra(extra)) compact_count += 1;
  }
  if (compact_count > 0) {
    if (compact_count !== items.length) {
      throw new Error(`FFX JSON v4: itens compactos e legados misturados em ${rel_path}`);
    }
    const asset = typeof original === "string" ? new TextEncoder().encode(original) : original;
    return merge_json_v4(asset, items, rel_path);
  }
  const text = typeof original === "string" ? original : new TextDecoder("utf-8").decode(original);
  return render_ffx_json(items, text);
}

export async function write_ffx_json(
  items: readonly FfxItem[],
  rel_path: string,
  translated_path: string,
  original_text: string,
  ports: FfxFormatPorts,
): Promise<void> {
  await ports.write_text(`${translated_path}/${rel_path}`, render_ffx_json(items, original_text));
}

export async function write_ffx_json_for_asset(
  items: readonly FfxItem[],
  rel_path: string,
  translated_path: string,
  original: Uint8Array | string,
  ports: FfxFormatPorts,
): Promise<void> {
  const output = render_ffx_json_for_asset(original, items, rel_path);
  if (typeof output === "string") {
    await ports.write_text(`${translated_path}/${rel_path}`, output);
  } else {
    await ports.write_binary(`${translated_path}/${rel_path}`, output);
  }
}

function read_language(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function build_source_table(document: JsonDocument, sourceLang: string): Map<string, string> {
  const table = new Map<string, string>();
  for (const entry of Object.values(document)) {
    for (const row of entry.rows ?? []) {
      const hash = strip_hash_prefix(row.hash?.[sourceLang] ?? "");
      const value = source_text_of_row(row, sourceLang);
      if (value === "" || hash === "" || is_source_ref(value, hash)) continue;
      if (!table.has(hash)) table.set(hash, value);
    }
  }
  return table;
}

function read_source_text(
  row: JsonRow,
  format: JsonFormat,
  sourceTable: ReadonlyMap<string, string>,
): string {
  const direct = source_text_of_row(row, format.source);
  const hash = strip_hash_prefix(row.hash?.[format.source] ?? "");
  if (is_source_ref(direct, hash)) return sourceTable.get(hash) ?? direct;
  return direct;
}

function source_text_of_row(row: JsonRow, language: string): string {
  const inline = row.source ?? "";
  const literal = row.text?.[language] ?? "";
  if (is_source_ref(inline, strip_hash_prefix(row.hash?.[language] ?? ""))) return literal;
  return inline !== "" ? inline : literal;
}

function is_source_ref(value: string, hash: string): boolean {
  return value.startsWith("$") && hash !== "" && value.slice(1) === hash;
}

function build_json_row_lookup(document: JsonDocument): JsonRowLookup {
  const byIdentity = new Map<string, JsonRow>();
  const byIndex = new Map<string, JsonRow[]>();
  for (const [fileKey, entry] of Object.entries(document)) {
    for (const row of entry.rows ?? []) {
      byIdentity.set(json_row_identity(fileKey, row.index, row.key, row.name), row);
      const indexKey = JSON.stringify([fileKey, row.index]);
      const candidates = byIndex.get(indexKey) ?? [];
      candidates.push(row);
      byIndex.set(indexKey, candidates);
    }
  }
  return { byIdentity, byIndex };
}

function find_json_row(
  lookup: JsonRowLookup,
  item: FfxItem,
  rowKey: string | undefined,
  name: string | undefined,
): JsonRow | undefined {
  if (rowKey !== undefined && rowKey !== "") {
    return lookup.byIdentity.get(json_row_identity(item.tag, item.row, rowKey, name));
  }
  if (name !== undefined) {
    return lookup.byIdentity.get(json_row_identity(item.tag, item.row, "", name));
  }
  const candidates = lookup.byIndex.get(JSON.stringify([item.tag, item.row])) ?? [];
  return candidates.length === 1 ? candidates[0] : undefined;
}

function json_row_identity(
  fileKey: string,
  index: number,
  rowKey: string | undefined,
  name: string | undefined,
): string {
  return JSON.stringify([fileKey, index, rowKey ?? "", name ?? ""]);
}
