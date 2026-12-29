import { xxh64_hex } from "./hash";
import { FfxJsonTool } from "./json-tool";
import { parse_gtk1 } from "./textkey";
import { create_ffx_item, read_ffx_translation, type FfxItem } from "./types";

const FFX_JSON_FILE_TYPE = "FFX_JSON";
const BYTE_LF = 0x0a;
const BYTE_CR = 0x0d;
const utf8_decoder = new TextDecoder("utf-8");
const utf8_encoder = new TextEncoder();

type JsonV4Format = { version: 4; source: string; target: string };

type JsonMetadata = {
  version: number;
  source: string;
  target: string;
};

function has_bom(bytes: Uint8Array): boolean {
  return bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
}

function skip_ws(bytes: Uint8Array, position: number, end = bytes.length): number {
  let at = position;
  while (at < end) {
    const byte = bytes[at]!;
    if (byte === 0x20 || byte === 0x09 || byte === 0x0a || byte === 0x0d) at += 1;
    else break;
  }
  return at;
}

function string_end(bytes: Uint8Array, quote: number, end = bytes.length): number {
  let search = quote + 1;
  for (;;) {
    const found = bytes.indexOf(0x22, search);
    if (found < 0 || found >= end) return -1;
    let backslashes = 0;
    for (let at = found - 1; at > quote && bytes[at] === 0x5c; at -= 1) backslashes += 1;
    if (backslashes % 2 === 0) return found + 1;
    search = found + 1;
  }
}

function skip_balanced(bytes: Uint8Array, position: number, end = bytes.length): number {
  let depth = 0;
  let at = position;
  while (at < end) {
    const byte = bytes[at]!;
    if (byte === 0x22) {
      const next = string_end(bytes, at, end);
      if (next < 0) throw new Error("FFX JSON v4: string não fechada");
      at = next;
      continue;
    }
    if (byte === 0x7b || byte === 0x5b) depth += 1;
    else if (byte === 0x7d || byte === 0x5d) {
      depth -= 1;
      if (depth === 0) return at + 1;
    }
    at += 1;
  }
  throw new Error("FFX JSON v4: objeto/array não fechado");
}

function skip_value(bytes: Uint8Array, position: number, end = bytes.length): number {
  let at = skip_ws(bytes, position, end);
  if (at >= end) throw new Error("FFX JSON v4: valor ausente");
  const byte = bytes[at]!;
  if (byte === 0x22) {
    const next = string_end(bytes, at, end);
    if (next < 0) throw new Error("FFX JSON v4: string não fechada");
    return next;
  }
  if (byte === 0x7b || byte === 0x5b) return skip_balanced(bytes, at, end);
  while (at < end) {
    const current = bytes[at]!;
    if (
      current === 0x2c ||
      current === 0x7d ||
      current === 0x5d ||
      current === 0x20 ||
      current === 0x09 ||
      current === 0x0a ||
      current === 0x0d
    ) {
      break;
    }
    at += 1;
  }
  return at;
}

function decode_json_string(bytes: Uint8Array, start: number, end: number): string {
  const raw = utf8_decoder.decode(bytes.subarray(start, end));
  return JSON.parse(raw) as string;
}

function decode_string_token(bytes: Uint8Array, start: number, end: number): string {
  if (bytes[start] !== 0x22) throw new Error("FFX JSON v4: esperado string JSON");
  return decode_json_string(bytes, start, end);
}

function expect_byte(bytes: Uint8Array, position: number, byte: number): number {
  const at = skip_ws(bytes, position);
  if (bytes[at] !== byte) {
    throw new Error(`FFX JSON v4: esperado ${JSON.stringify(String.fromCharCode(byte))}`);
  }
  return at + 1;
}

function raw_token_equals(bytes: Uint8Array, start: number, end: number, text: string): boolean {
  if (end - start !== text.length) return false;
  for (let index = 0; index < text.length; index += 1) {
    if (bytes[start + index] !== text.charCodeAt(index)) return false;
  }
  return true;
}

function parse_number_token(bytes: Uint8Array, start: number, end: number): number | undefined {
  const raw = utf8_decoder.decode(bytes.subarray(start, end));
  if (!/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/u.test(raw)) return undefined;
  const value = Number(raw);
  return Number.isFinite(value) ? value : undefined;
}

function read_language(raw: string): string {
  return raw.trim().toLowerCase();
}

export function is_json_v4_bytes(content: Uint8Array): boolean {
  const head = utf8_decoder.decode(content.subarray(0, Math.min(content.length, 65536)));
  return /"format_version"\s*:\s*4\b/u.test(head);
}

function parse_metadata(
  bytes: Uint8Array,
  position: number,
): { metadata: JsonMetadata; next: number } {
  let at = expect_byte(bytes, position, 0x7b);
  let version: number | undefined;
  let source = "";
  let target = "";
  for (;;) {
    at = skip_ws(bytes, at);
    if (bytes[at] === 0x7d)
      return { metadata: { version: version ?? 0, source, target }, next: at + 1 };
    const key_start = at;
    const key_end = string_end(bytes, at);
    if (key_end < 0) throw new Error("FFX JSON v4: chave de metadata inválida");
    const key = decode_json_string(bytes, key_start, key_end);
    at = expect_byte(bytes, key_end, 0x3a);
    at = skip_ws(bytes, at);
    if (key === "format_version") {
      const value_end = skip_value(bytes, at);
      const value = parse_number_token(bytes, at, value_end);
      if (value === 2 || value === 3 || value === 4) version = value;
      else {
        throw new Error(
          `FFX JSON: versão de formato ${JSON.stringify(value ?? null)} não suportada (máximo 4)`,
        );
      }
      at = value_end;
    } else if (key === "source_lang" || key === "target_lang") {
      const value_end = skip_value(bytes, at);
      const value = bytes[at] === 0x22 ? decode_string_token(bytes, at, value_end) : "";
      if (key === "source_lang") source = read_language(value);
      else target = read_language(value);
      at = value_end;
    } else {
      at = skip_value(bytes, at);
    }
    at = skip_ws(bytes, at);
    if (bytes[at] === 0x2c) {
      at += 1;
      continue;
    }
    if (bytes[at] === 0x7d)
      return { metadata: { version: version ?? 0, source, target }, next: at + 1 };
    throw new Error("FFX JSON v4: metadata inválido");
  }
}

function read_text_object(
  bytes: Uint8Array,
  position: number,
  format: JsonV4Format,
): { source: string; references: Record<string, string> } {
  let at = expect_byte(bytes, position, 0x7b);
  let source = "";
  const references: Record<string, string> = {};
  for (;;) {
    at = skip_ws(bytes, at);
    if (bytes[at] === 0x7d) break;
    const lang_start = at;
    const lang_end = string_end(bytes, at);
    if (lang_end < 0) throw new Error("FFX JSON v4: text inválido");
    const lang = decode_json_string(bytes, lang_start, lang_end);
    at = expect_byte(bytes, lang_end, 0x3a);
    at = skip_ws(bytes, at);
    const value_end = skip_value(bytes, at);
    const is_empty_string = bytes[at] === 0x22 && value_end === at + 2; // ""
    if (!is_empty_string) {
      const text = bytes[at] === 0x22 ? decode_string_token(bytes, at, value_end) : "";
      if (text !== "") {
        if (lang === format.source) source = text;
        else if (lang !== format.target) references[lang] = text;
      }
    }
    at = value_end;
    at = skip_ws(bytes, at);
    if (bytes[at] === 0x2c) {
      at += 1;
      continue;
    }
    if (bytes[at] === 0x7d) break;
    throw new Error("FFX JSON v4: text inválido");
  }
  return { source, references };
}

function validate_format_consistency(
  global: JsonV4Format | undefined,
  metadata: JsonMetadata,
): JsonV4Format {
  if (metadata.version !== 4) {
    if (metadata.version === 2 || metadata.version === 3) {
      throw new Error(`FFX JSON: entradas v${metadata.version} e v4 misturadas`);
    }
    throw new Error("FFX JSON: entradas v1 e v4 misturadas");
  }
  if (metadata.source === "" || metadata.target === "") {
    throw new Error("FFX JSON v4 sem source_lang/target_lang no metadata");
  }
  if (metadata.source === metadata.target) {
    throw new Error(`FFX JSON: source_lang e target_lang são iguais (${metadata.source})`);
  }
  if (
    global !== undefined &&
    (global.source !== metadata.source || global.target !== metadata.target)
  ) {
    throw new Error("FFX JSON: declaração source_lang/target_lang inconsistente entre entradas");
  }
  return global ?? { version: 4, source: metadata.source, target: metadata.target };
}

function parse_rows_array(
  bytes: Uint8Array,
  position: number,
  entry_key: string,
  entry_ordinal: number,
  format: JsonV4Format,
  rel_path: string,
  items: FfxItem[],
): number {
  let at = expect_byte(bytes, position, 0x5b);
  let row_ordinal = 0;
  for (;;) {
    at = skip_ws(bytes, at);
    if (bytes[at] === 0x5d) return at + 1;
    if (bytes[at] !== 0x7b) throw new Error("FFX JSON v4: row esperada como objeto");
    at += 1;
    let row_key = "";
    let index = 0;
    let source: string | undefined;
    let text_start = -1;
    for (;;) {
      at = skip_ws(bytes, at);
      if (bytes[at] === 0x7d) {
        at += 1;
        break;
      }
      const field_start = at;
      const field_end = string_end(bytes, at);
      if (field_end < 0) throw new Error("FFX JSON v4: campo de row inválido");
      at = expect_byte(bytes, field_end, 0x3a);
      at = skip_ws(bytes, at);
      const value_end = skip_value(bytes, at);
      if (raw_token_equals(bytes, field_start, field_end, '"key"')) {
        row_key = bytes[at] === 0x22 ? decode_string_token(bytes, at, value_end) : "";
      } else if (raw_token_equals(bytes, field_start, field_end, '"index"')) {
        const value = parse_number_token(bytes, at, value_end);
        index = value !== undefined && Number.isInteger(value) ? value : 0;
      } else if (raw_token_equals(bytes, field_start, field_end, '"source"')) {
        source = bytes[at] === 0x22 ? decode_string_token(bytes, at, value_end) : "";
      } else if (raw_token_equals(bytes, field_start, field_end, '"text"')) {
        text_start = at;
      }
      at = value_end;
      at = skip_ws(bytes, at);
      if (bytes[at] === 0x2c) {
        at += 1;
        continue;
      }
      if (bytes[at] === 0x7d) {
        at += 1;
        break;
      }
      throw new Error("FFX JSON v4: row inválida");
    }
    if (row_key.trim() !== "") {
      try {
        parse_gtk1(row_key.trim());
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        throw new Error(`FFX JSON: chave da row ${entry_key}[${index}] não é gtk1 (v4): ${detail}`);
      }
    }
    let src = source ?? "";
    let references: Record<string, string> = {};
    if (text_start >= 0) {
      const parsed_text = read_text_object(bytes, text_start, format);
      if (src === "") src = parsed_text.source;
      references = parsed_text.references;
    }
    if (src !== "") {
      const translations: Record<string, { text: string; hash: string }> = {
        [format.source]: { text: src, hash: xxh64_hex(src) },
      };
      for (const [lang, text] of Object.entries(references)) {
        translations[lang] = { text, hash: xxh64_hex(text) };
      }
      const extra = {
        ffx_compact: true,
        ffx_json_entry: entry_ordinal,
        ffx_json_row: row_ordinal,
        ...(row_key.trim() === "" ? {} : { ffx_row_key: row_key.trim() }),
        ffx_translations: translations,
      };
      items.push(
        create_ffx_item({
          src,
          dst: "",
          row: index,
          file_type: FFX_JSON_FILE_TYPE,
          file_path: rel_path,
          tag: entry_key,
          extra_field: FfxJsonTool.stringifyStrict(extra),
          status: "NONE",
        }),
      );
    }
    row_ordinal += 1;
    at = skip_ws(bytes, at);
    if (bytes[at] === 0x2c) {
      at += 1;
      continue;
    }
    if (bytes[at] === 0x5d) return at + 1;
    throw new Error("FFX JSON v4: rows inválidas");
  }
}

export function read_json_v4_bytes(content: Uint8Array, rel_path: string): FfxItem[] {
  const items: FfxItem[] = [];
  let at = skip_ws(content, has_bom(content) ? 3 : 0);
  at = expect_byte(content, at, 0x7b);
  let entry_ordinal = 0;
  let global_format: JsonV4Format | undefined;

  for (;;) {
    at = skip_ws(content, at);
    if (content[at] === 0x7d) break;
    const key_start = at;
    const key_end = string_end(content, at);
    if (key_end < 0) throw new Error("FFX JSON v4: chave de entrada inválida");
    const entry_key = decode_json_string(content, key_start, key_end);
    at = expect_byte(content, key_end, 0x3a);
    at = expect_byte(content, at, 0x7b);

    let metadata: JsonMetadata | undefined;
    let rows_start = -1;
    for (;;) {
      at = skip_ws(content, at);
      if (content[at] === 0x7d) {
        at += 1;
        break;
      }
      const field_start = at;
      const field_end = string_end(content, at);
      if (field_end < 0) throw new Error("FFX JSON v4: campo de entrada inválido");
      at = expect_byte(content, field_end, 0x3a);
      at = skip_ws(content, at);
      if (raw_token_equals(content, field_start, field_end, '"metadata"')) {
        const parsed = parse_metadata(content, at);
        metadata = parsed.metadata;
        at = parsed.next;
      } else if (raw_token_equals(content, field_start, field_end, '"rows"')) {
        if (metadata === undefined) {
          rows_start = at;
          at = skip_value(content, at);
        } else {
          const format = validate_format_consistency(global_format, metadata);
          global_format = format;
          at = parse_rows_array(content, at, entry_key, entry_ordinal, format, rel_path, items);
        }
      } else {
        at = skip_value(content, at);
      }
      at = skip_ws(content, at);
      if (content[at] === 0x2c) {
        at += 1;
        continue;
      }
      if (content[at] === 0x7d) {
        at += 1;
        break;
      }
      throw new Error("FFX JSON v4: entrada inválida");
    }
    if (metadata === undefined) {
      throw new Error("FFX JSON: entradas v1 e v4 misturadas");
    }
    const format = validate_format_consistency(global_format, metadata);
    global_format = format;
    if (rows_start >= 0) {
      parse_rows_array(content, rows_start, entry_key, entry_ordinal, format, rel_path, items);
    }
    entry_ordinal += 1;
    at = skip_ws(content, at);
    if (content[at] === 0x2c) {
      at += 1;
      continue;
    }
    if (content[at] === 0x7d) break;
    throw new Error("FFX JSON v4: documento inválido");
  }
  return items;
}

export function is_json_v4_compact_extra(extra: {
  ffx_compact?: boolean;
  ffx_json_entry?: number;
  ffx_json_row?: number;
}): extra is { ffx_compact: true; ffx_json_entry: number; ffx_json_row: number } {
  return (
    extra.ffx_compact === true &&
    typeof extra.ffx_json_entry === "number" &&
    typeof extra.ffx_json_row === "number"
  );
}

function newline_text(bytes: Uint8Array): string {
  const start = has_bom(bytes) ? 3 : 0;
  const lf = bytes.indexOf(BYTE_LF, start);
  if (lf > start && bytes[lf - 1] === BYTE_CR) return "\r\n";
  return "\n";
}

/** Mescla o campo target das rows processadas no JSON v4 original. */
export function merge_json_v4(
  asset: Uint8Array,
  items: readonly FfxItem[],
  rel_path: string,
): Uint8Array {
  const translations = new Map<string, string>();
  for (const item of items) {
    const extra =
      typeof item.extra_field === "string" && item.extra_field !== ""
        ? (FfxJsonTool.parseStrict(item.extra_field) as {
            ffx_compact?: boolean;
            ffx_json_entry?: number;
            ffx_json_row?: number;
          })
        : {};
    if (!is_json_v4_compact_extra(extra)) {
      throw new Error(`FFX JSON v4: item sem identidade compacta em ${rel_path}`);
    }
    const translation = read_ffx_translation(item);
    if (translation === undefined) continue;
    translations.set(`${extra.ffx_json_entry}\u0000${extra.ffx_json_row}`, translation);
  }
  if (translations.size === 0) return new Uint8Array(asset);

  const chunks: Uint8Array[] = [];
  let pending_start = 0;
  const flush_until = (position: number): void => {
    if (position <= pending_start) return;
    chunks.push(asset.subarray(pending_start, position));
    pending_start = position;
  };
  const newline = newline_text(asset);

  const process_row = (row_start: number, entry_ordinal: number, row_ordinal: number): number => {
    const key = `${entry_ordinal}\u0000${row_ordinal}`;
    const translation = translations.get(key);
    if (translation === undefined) return skip_value(asset, row_start);
    if (translation === "") return skip_value(asset, row_start);

    let at = row_start + 1;
    let target_start = -1;
    let target_end = -1;
    let closing_brace = -1;
    let first_field_start = -1;
    let first_field_space_start = row_start + 1;
    for (;;) {
      const space_start = at;
      at = skip_ws(asset, at);
      if (asset[at] === 0x7d) {
        closing_brace = at;
        break;
      }
      if (first_field_start < 0) {
        first_field_start = at;
        first_field_space_start = space_start;
      }
      const field_start = at;
      const field_end = string_end(asset, at);
      if (field_end < 0) throw new Error("FFX JSON v4: campo de row inválido");
      at = expect_byte(asset, field_end, 0x3a);
      at = skip_ws(asset, at);
      const value_end = skip_value(asset, at);
      if (raw_token_equals(asset, field_start, field_end, '"target"')) {
        target_start = at;
        target_end = value_end;
      }
      at = value_end;
      at = skip_ws(asset, at);
      if (asset[at] === 0x2c) {
        at += 1;
        continue;
      }
      if (asset[at] === 0x7d) {
        closing_brace = at;
        break;
      }
      throw new Error("FFX JSON v4: row inválida");
    }
    if (target_start >= 0) {
      flush_until(target_start);
      chunks.push(utf8_encoder.encode(JSON.stringify(translation)));
      pending_start = target_end;
      return closing_brace + 1;
    }
    if (closing_brace < 0) throw new Error("FFX JSON v4: row sem fechamento");
    let last_value = closing_brace - 1;
    while (
      last_value > row_start &&
      (asset[last_value] === 0x20 ||
        asset[last_value] === 0x09 ||
        asset[last_value] === 0x0a ||
        asset[last_value] === 0x0d)
    ) {
      last_value -= 1;
    }
    const insert_at = last_value + 1;
    let property_prefix = `, "target": ${JSON.stringify(translation)}`;
    if (first_field_start > 0) {
      const leading = asset.subarray(first_field_space_start, first_field_start);
      let last_newline = -1;
      for (let index = 0; index < leading.length; index += 1) {
        if (leading[index] === BYTE_LF) last_newline = index;
      }
      if (last_newline >= 0) {
        const indent = utf8_decoder.decode(leading.subarray(last_newline + 1));
        property_prefix = `,${newline}${indent}"target": ${JSON.stringify(translation)}`;
      }
    }
    flush_until(insert_at);
    chunks.push(utf8_encoder.encode(property_prefix));
    pending_start = insert_at;
    return closing_brace + 1;
  };

  let at = skip_ws(asset, has_bom(asset) ? 3 : 0);
  at = expect_byte(asset, at, 0x7b);
  let entry_ordinal = 0;
  for (;;) {
    at = skip_ws(asset, at);
    if (asset[at] === 0x7d) break;
    at = string_end(asset, at);
    if (at < 0) throw new Error("FFX JSON v4: chave de entrada inválida");
    at = expect_byte(asset, at, 0x3a);
    at = expect_byte(asset, at, 0x7b);
    for (;;) {
      at = skip_ws(asset, at);
      if (asset[at] === 0x7d) {
        at += 1;
        break;
      }
      const field_start = at;
      const field_end = string_end(asset, at);
      if (field_end < 0) throw new Error("FFX JSON v4: campo de entrada inválido");
      at = expect_byte(asset, field_end, 0x3a);
      at = skip_ws(asset, at);
      if (raw_token_equals(asset, field_start, field_end, '"rows"')) {
        at = expect_byte(asset, at, 0x5b);
        let row_ordinal = 0;
        for (;;) {
          at = skip_ws(asset, at);
          if (asset[at] === 0x5d) {
            at += 1;
            break;
          }
          if (asset[at] !== 0x7b) throw new Error("FFX JSON v4: row esperada como objeto");
          at = process_row(at, entry_ordinal, row_ordinal);
          row_ordinal += 1;
          at = skip_ws(asset, at);
          if (asset[at] === 0x2c) {
            at += 1;
            continue;
          }
          if (asset[at] === 0x5d) {
            at += 1;
            break;
          }
          throw new Error("FFX JSON v4: rows inválidas");
        }
      } else {
        at = skip_value(asset, at);
      }
      at = skip_ws(asset, at);
      if (asset[at] === 0x2c) {
        at += 1;
        continue;
      }
      if (asset[at] === 0x7d) {
        at += 1;
        break;
      }
      throw new Error("FFX JSON v4: entrada inválida");
    }
    entry_ordinal += 1;
    at = skip_ws(asset, at);
    if (asset[at] === 0x2c) {
      at += 1;
      continue;
    }
    if (asset[at] === 0x7d) break;
    throw new Error("FFX JSON v4: documento inválido");
  }
  flush_until(asset.length);
  return Buffer.concat(chunks);
}
