import { xxh64_hex } from "./hash";
import { FfxJsonTool } from "./json-tool";
import {
  FFX_STRINGS_FILE_TYPE,
  STRINGS_DELIMITER,
  escape_strings_value,
  read_strings_extra,
  read_strings_metadata,
  unescape_strings_value,
  type StringsExtra,
  type StringsMetadata,
  type StringsTranslation,
} from "./strings-common";
import { canonical_locale, format_gtk1, parse_gtk1 } from "./textkey";
import { create_ffx_item, type FfxItem } from "./types";

/**
 * Strings v4 do ff-resources: leitura e escrita em baixa memória.
 *
 * Arquivos v4 reais chegam a centenas de milhares de linhas (144 MB no export
 * completo). O item guarda só a identidade compacta da row (bloco + índice +
 * nome); as demais linhas e o header são preservados do asset original na
 * escrita, sem carregar todas as traduções em cada item.
 */

const BYTE_LF = 0x0a;
const BYTE_CR = 0x0d;
const BYTE_SPACE = 0x20;
const BYTE_EQUALS = 0x3d;
const BYTE_COLON = 0x3a;
const BYTE_DOLLAR = 0x24;
const BYTE_VERTICAL = 0x7c;
const utf8_decoder = new TextDecoder("utf-8");
const utf8_encoder = new TextEncoder();

type V4LineParts = {
  id: string;
  name: string;
  index: number;
  lang: string;
  /** Bytes da chave gtk1 (sem o prefixo `k=`). */
  row_key_start: number;
  row_key_end: number;
  /** Bytes do hash da linha, sem o `$` inicial. */
  hash_start: number;
  hash_end: number;
  value_start: number;
  value_end: number;
  /** Posição do delimitador `║` (3 bytes UTF-8) no conteúdo. */
  delimiter: number;
  ref: boolean;
};

type LineSpan = {
  start: number;
  end: number;
  next: number;
  has_newline: boolean;
};

type PendingItem = {
  item: FfxItem;
  source_hash: string;
  source_lang: string;
  extra: StringsExtra;
  translations: Record<string, StringsTranslation>;
};

type V4RowLine = {
  value_start: number;
  value_end: number;
  hash: string;
  ref: boolean;
};

type V4Row = {
  id: string;
  name: string;
  index: number;
  src?: string | undefined;
  source_hash?: string | undefined;
  source_key?: string;
  lines: Map<string, V4RowLine>;
};

function next_line(bytes: Uint8Array, from: number): LineSpan {
  const lf = bytes.indexOf(BYTE_LF, from);
  if (lf < 0) return { start: from, end: bytes.length, next: bytes.length, has_newline: false };
  let end = lf;
  if (end > from && bytes[end - 1] === BYTE_CR) end -= 1;
  return { start: from, end, next: lf + 1, has_newline: true };
}

function has_bom(bytes: Uint8Array): boolean {
  return bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
}

function decode_utf8(bytes: Uint8Array, start: number, end: number): string {
  return utf8_decoder.decode(bytes.subarray(start, end));
}

function decode_ascii_or_utf8(bytes: Uint8Array, start: number, end: number): string {
  let value = "";
  for (let at = start; at < end; at += 1) {
    const byte = bytes[at]!;
    if (byte >= 0x80) return decode_utf8(bytes, start, end);
    value += String.fromCharCode(byte);
  }
  return value;
}

function decode_value(bytes: Uint8Array, start: number, end: number): string {
  const raw = decode_utf8(bytes, start, end);
  return raw.includes("\\") ? unescape_strings_value(raw) : raw;
}

function starts_with(bytes: Uint8Array, start: number, end: number, text: string): boolean {
  if (end - start < text.length) return false;
  for (let index = 0; index < text.length; index += 1) {
    if (bytes[start + index] !== text.charCodeAt(index)) return false;
  }
  return true;
}

function trim_range(bytes: Uint8Array, start: number, end: number): [number, number] {
  let left = start;
  let right = end;
  while (left < right && (bytes[left] === 0x20 || bytes[left] === 0x09)) left += 1;
  while (right > left && (bytes[right - 1] === 0x20 || bytes[right - 1] === 0x09)) right -= 1;
  return [left, right];
}

function header_line(bytes: Uint8Array, span: LineSpan): string | null {
  const [start, end] = trim_range(bytes, span.start, span.end);
  if (!starts_with(bytes, start, end, "/*key=")) return null;
  if (end - start < 4 || bytes[end - 2] !== 0x2a || bytes[end - 1] !== 0x2f) return null;
  return decode_utf8(bytes, start, end);
}

function find_delimiter(bytes: Uint8Array, start: number, end: number): number {
  let at = bytes.indexOf(0xe2, start);
  while (at >= 0 && at + 2 < end) {
    if (bytes[at + 1] === 0x95 && bytes[at + 2] === 0x91) return at;
    at = bytes.indexOf(0xe2, at + 1);
  }
  return -1;
}

function parse_v4_line(bytes: Uint8Array, span: LineSpan): V4LineParts | null {
  const delimiter = find_delimiter(bytes, span.start, span.end);
  if (delimiter < 0) return null;

  // A chave termina em ...:k=<gtk1>:<index>:<lang>.
  let colon_index = -1;
  let colon_lang = -1;
  for (let at = delimiter - 1; at >= span.start; at -= 1) {
    if (bytes[at] !== BYTE_COLON) continue;
    if (colon_lang < 0) colon_lang = at;
    else {
      colon_index = at;
      break;
    }
  }
  if (colon_index < 0 || colon_lang < 0) return null;
  if (colon_lang === colon_index + 1 || delimiter === colon_lang + 1) return null;

  let index = 0;
  for (let at = colon_index + 1; at < colon_lang; at += 1) {
    const byte = bytes[at]!;
    if (byte < 0x30 || byte > 0x39) return null;
    index = index * 10 + (byte - 0x30);
    if (!Number.isSafeInteger(index)) return null;
  }

  const fields: Array<[number, number]> = [];
  let field_start = span.start;
  for (let at = span.start; at < colon_index; at += 1) {
    if (bytes[at] !== BYTE_COLON) continue;
    fields.push([field_start, at]);
    field_start = at + 1;
  }
  fields.push([field_start, colon_index]);
  if (fields.length < 2) return null;

  const last_field = fields[fields.length - 1]!;
  const row_key_start = last_field[0];
  if (
    row_key_start + 2 > last_field[1] ||
    bytes[row_key_start] !== 0x6b || // k
    bytes[row_key_start + 1] !== BYTE_EQUALS
  ) {
    return null;
  }
  const gtk_start = row_key_start + 2;
  if (!starts_with(bytes, gtk_start, last_field[1], "gtk1|")) return null;
  let pipes = 0;
  for (let at = gtk_start; at < last_field[1]; at += 1) {
    if (bytes[at] === BYTE_VERTICAL) pipes += 1;
  }
  if (pipes !== 10 && pipes !== 12) return null;

  const left = fields.slice(0, -1);
  const name_range = left.length > 1 ? left[left.length - 1]! : null;
  const id_range = left.length > 1 ? left[left.length - 2]! : left[0]!;
  if (id_range[0] === id_range[1]) return null;

  const lang = decode_ascii_or_utf8(bytes, colon_lang + 1, delimiter);
  if (lang === "") return null;

  let hash_start = delimiter + 3;
  if (hash_start >= span.end) return null;
  if (bytes[hash_start] === BYTE_DOLLAR) hash_start += 1;
  const separator = bytes.indexOf(BYTE_SPACE, hash_start);
  if (
    separator < 0 ||
    separator >= span.end ||
    bytes[separator + 1] !== BYTE_EQUALS ||
    bytes[separator + 2] !== BYTE_SPACE ||
    separator <= hash_start
  ) {
    return null;
  }

  const value_start = separator + 3;
  const value_end = span.end;
  let ref = false;
  if (value_start < value_end && bytes[value_start] === BYTE_DOLLAR) {
    const value_length = value_end - value_start - 1;
    const hash_length = separator - hash_start;
    if (value_length === hash_length) {
      ref = true;
      for (let offset = 0; offset < hash_length; offset += 1) {
        if (bytes[value_start + 1 + offset] !== bytes[hash_start + offset]) {
          ref = false;
          break;
        }
      }
    }
  }

  return {
    id: decode_ascii_or_utf8(bytes, id_range[0], id_range[1]),
    name: name_range === null ? "" : decode_ascii_or_utf8(bytes, name_range[0], name_range[1]),
    index,
    lang,
    row_key_start: gtk_start,
    row_key_end: last_field[1],
    hash_start,
    hash_end: separator,
    value_start,
    value_end,
    delimiter,
    ref,
  };
}

function intern(pool: Map<string, string>, value: string): string {
  const existing = pool.get(value);
  if (existing !== undefined) return existing;
  pool.set(value, value);
  return value;
}

function is_valid_header_metadata(metadata: StringsMetadata): boolean {
  return (
    metadata.version === 4 &&
    metadata.source !== undefined &&
    metadata.source !== "" &&
    metadata.target !== undefined &&
    metadata.target !== ""
  );
}

function resolve_hash_values(bytes: Uint8Array, needed: ReadonlySet<string>): Map<string, string> {
  const resolved = new Map<string, string>();
  if (needed.size === 0) return resolved;
  let from = has_bom(bytes) ? 3 : 0;
  while (from < bytes.length && resolved.size < needed.size) {
    const span = next_line(bytes, from);
    from = span.next;
    if (span.start === span.end) continue;
    if (header_line(bytes, span) !== null) continue;
    const delimiter = find_delimiter(bytes, span.start, span.end);
    if (delimiter < 0) continue;
    let hash_start = delimiter + 3;
    if (hash_start >= span.end) continue;
    if (bytes[hash_start] === BYTE_DOLLAR) hash_start += 1;
    const separator = bytes.indexOf(BYTE_SPACE, hash_start);
    if (
      separator < 0 ||
      separator >= span.end ||
      bytes[separator + 1] !== BYTE_EQUALS ||
      bytes[separator + 2] !== BYTE_SPACE ||
      separator <= hash_start
    ) {
      continue;
    }
    const hash = decode_ascii_or_utf8(bytes, hash_start, separator);
    if (!needed.has(hash) || resolved.has(hash)) continue;
    const value_start = separator + 3;
    if (value_start < span.end && bytes[value_start] === BYTE_DOLLAR) {
      const value_length = span.end - value_start - 1;
      const hash_length = separator - hash_start;
      if (value_length === hash_length) {
        let ref = true;
        for (let offset = 0; offset < hash_length; offset += 1) {
          if (bytes[value_start + 1 + offset] !== bytes[hash_start + offset]) {
            ref = false;
            break;
          }
        }
        if (ref) continue;
      }
    }
    resolved.set(hash, decode_value(bytes, value_start, span.end));
  }
  return resolved;
}

function compact_extra(
  block: number,
  name: string,
  row_key: string,
  translations: Record<string, StringsTranslation>,
): StringsExtra {
  return {
    ffx_compact: true,
    ffx_block: block,
    ...(name === "" ? {} : { ffx_name: name }),
    ...(row_key === "" ? {} : { ffx_row_key: row_key }),
    ffx_translations: translations,
  };
}

/** Lê um arquivo Strings v4 inteiro gerando itens compactos. */
export function read_strings_v4(content: Uint8Array, rel_path: string): FfxItem[] {
  const items: FfxItem[] = [];
  const pending: PendingItem[] = [];
  const needed_hashes = new Set<string>();
  const pools = new Map<string, Map<string, string>>();
  const pool = (kind: string): Map<string, string> => {
    let value = pools.get(kind);
    if (value === undefined) {
      value = new Map();
      pools.set(kind, value);
    }
    return value;
  };
  const id_pool = pool("id");
  const name_pool = pool("name");
  const lang_pool = pool("lang");

  let metadata: StringsMetadata | null = null;
  let block_index = -1;
  let rows = new Map<string, V4Row>();

  const flush_block = (): void => {
    if (metadata === null) return;
    for (const row of rows.values()) {
      let src = "";
      let source_hash: string | undefined;
      if (row.source_hash !== undefined) {
        src = `$${row.source_hash}`;
        source_hash = row.source_hash;
      } else if (row.src !== undefined) {
        src = row.src;
      }
      // Row sem o idioma-fonte declarado não existe no artefato: as linhas de
      // referência (ch/fr/……) não podem virar itens nem "fonte" emprestada.
      if (source_hash === undefined && src === "") continue;

      const translations: Record<string, StringsTranslation> = {};
      for (const [lang, line] of row.lines) {
        translations[lang] = line.ref
          ? { text: `$${line.hash}`, hash: line.hash }
          : {
              text: decode_value(content, line.value_start, line.value_end),
              hash: line.hash,
            };
      }
      const extra = compact_extra(block_index, row.name, row.source_key ?? "", translations);
      const item = create_ffx_item({
        src,
        dst: "",
        row: row.index,
        file_type: FFX_STRINGS_FILE_TYPE,
        file_path: rel_path,
        tag: row.id,
        extra_field: source_hash === undefined ? FfxJsonTool.stringifyStrict(extra) : "",
        status: "NONE",
      });
      items.push(item);
      if (source_hash !== undefined) {
        needed_hashes.add(source_hash);
        pending.push({
          item,
          source_hash,
          source_lang: metadata.source ?? "",
          extra,
          translations,
        });
      }
    }
    rows = new Map();
  };

  let from = has_bom(content) ? 3 : 0;
  while (from < content.length) {
    const span = next_line(content, from);
    from = span.next;
    if (span.start === span.end) continue;

    const header = header_line(content, span);
    if (header !== null) {
      flush_block();
      const parsed = read_strings_metadata(header);
      if (!is_valid_header_metadata(parsed)) {
        throw new Error(`FFX Strings v4 inválido no header (version/source/target): ${rel_path}`);
      }
      metadata = parsed;
      block_index += 1;
      continue;
    }

    if (metadata === null) {
      throw new Error(`FFX Strings v4: conteúdo antes do header em ${rel_path}`);
    }

    const line = parse_v4_line(content, span);
    if (line === null) {
      const preview = decode_utf8(content, span.start, Math.min(span.end, span.start + 200));
      throw new Error(`FFX Strings v4: linha inválida sem k=<gtk1>: ${JSON.stringify(preview)}`);
    }

    const id = intern(id_pool, line.id);
    const name = intern(name_pool, line.name);
    const lang = intern(lang_pool, line.lang);
    const row_key = `${id}\u0000${name}\u0000${line.index}`;
    let row = rows.get(row_key);
    if (row === undefined) {
      row = { id, name, index: line.index, lines: new Map() };
      rows.set(row_key, row);
    }

    const hash = decode_ascii_or_utf8(content, line.hash_start, line.hash_end);
    row.lines.set(
      lang,
      line.ref
        ? { value_start: 0, value_end: 0, hash, ref: true }
        : { value_start: line.value_start, value_end: line.value_end, hash, ref: false },
    );
    if (lang !== metadata.source) continue;
    row.source_key = decode_ascii_or_utf8(content, line.row_key_start, line.row_key_end);
    if (line.ref) {
      row.src = undefined;
      row.source_hash = hash;
    } else {
      row.source_hash = undefined;
      row.src = decode_value(content, line.value_start, line.value_end);
    }
  }
  flush_block();

  if (needed_hashes.size > 0) {
    const resolved = resolve_hash_values(content, needed_hashes);
    for (const entry of pending) {
      const source = resolved.get(entry.source_hash) ?? `$${entry.source_hash}`;
      entry.item.src = source;
      entry.translations[entry.source_lang] = {
        text: source,
        hash: entry.source_hash,
      };
      entry.item.extra_field = FfxJsonTool.stringifyStrict(entry.extra);
    }
  }

  return items;
}

export function is_compact_v4_extra(extra: StringsExtra): extra is StringsExtra & {
  ffx_compact: true;
  ffx_block: number;
} {
  return extra.ffx_compact === true && typeof extra.ffx_block === "number";
}

function derive_target_row_key(
  row_key: string,
  source_lang: string,
  target_lang: string,
  source_text: string,
): string {
  const parsed = parse_gtk1(row_key);
  const target_locale = canonical_locale(target_lang);
  const source_locale = canonical_locale(source_lang);
  if (parsed.locale === target_locale) return format_gtk1(parsed);
  if (parsed.src !== undefined && parsed.dst !== undefined) {
    if (target_locale === parsed.src || target_locale === parsed.dst) {
      return format_gtk1({ ...parsed, locale: target_locale });
    }
    const { src: _src, dst: _dst, ...unpaired } = parsed;
    return format_gtk1({ ...unpaired, locale: target_locale });
  }
  if (source_locale !== target_locale) {
    const derived = { ...parsed, locale: target_locale, src: source_locale, dst: target_locale };
    if (source_text === "") derived.xxh64 = xxh64_hex(source_text);
    return format_gtk1(derived);
  }
  return format_gtk1({ ...parsed, locale: target_locale });
}

function newline_text(bytes: Uint8Array, scan_start: number): string {
  const lf = bytes.indexOf(BYTE_LF, scan_start);
  if (lf > scan_start && bytes[lf - 1] === BYTE_CR) return "\r\n";
  return "\n";
}

/** Mescla as traduções processadas no asset v4 original, preservando o resto. */
export function merge_strings_v4(
  asset: Uint8Array,
  items: readonly FfxItem[],
  rel_path: string,
): Uint8Array {
  const translations = new Map<string, string>();
  for (const item of items) {
    const extra = read_strings_extra(item.extra_field);
    if (!is_compact_v4_extra(extra)) {
      throw new Error(`FFX Strings v4: item sem identidade compacta em ${rel_path}`);
    }
    if (item.status !== "PROCESSED" || item.dst === "") continue;
    const key = `${extra.ffx_block}\u0000${item.tag}\u0000${extra.ffx_name ?? ""}\u0000${item.row}`;
    translations.set(key, item.dst);
  }

  if (translations.size === 0) return new Uint8Array(asset);

  const chunks: Uint8Array[] = [];
  let pending_start = 0;
  const flush_until = (position: number): void => {
    if (position <= pending_start) return;
    chunks.push(asset.subarray(pending_start, position));
    pending_start = position;
  };

  const scan_start = has_bom(asset) ? 3 : 0;
  const newline = newline_text(asset, scan_start);
  const ends_with_newline = asset.length > 0 && asset[asset.length - 1] === BYTE_LF;

  let block_index = -1;
  let metadata: StringsMetadata | null = null;
  let current_row_key = "";
  let current_translation: string | undefined;
  let current_id = "";
  let current_name = "";
  let current_index = 0;
  let row_had_target = false;
  let row_source_key: [number, number] | undefined;
  let row_any_key: [number, number] | undefined;
  let row_source_text = "";
  const inserted = new Set<string>();
  const target_seen = new Set<string>();
  const matched = new Set<string>();

  const flush_row_end = (insert_pos: number): void => {
    if (metadata === null) return;
    if (
      current_translation !== undefined &&
      !row_had_target &&
      !target_seen.has(current_row_key) &&
      !inserted.has(current_row_key)
    ) {
      if (current_row_key !== "") inserted.add(current_row_key);
      const key_range = row_source_key ?? row_any_key;
      if (key_range === undefined) return;
      const row_key = decode_ascii_or_utf8(asset, key_range[0], key_range[1]);
      let target_key: string;
      try {
        target_key = derive_target_row_key(
          row_key,
          metadata.source ?? "",
          metadata.target ?? "",
          row_source_text,
        );
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        throw new Error(`FFX Strings v4: chave de linha inválida em ${rel_path}: ${detail}`);
      }
      const suffix = current_name === "" ? "" : `:${current_name}`;
      const escaped = escape_strings_value(current_translation);
      const line = `${current_id}${suffix}:k=${target_key}:${current_index}:${metadata.target}${STRINGS_DELIMITER}$${xxh64_hex(current_translation)} = ${escaped}`;
      flush_until(insert_pos);
      if (insert_pos === asset.length && !ends_with_newline) {
        chunks.push(utf8_encoder.encode(newline));
        chunks.push(utf8_encoder.encode(line));
      } else {
        chunks.push(utf8_encoder.encode(`${line}${newline}`));
      }
    }
    current_row_key = "";
    current_translation = undefined;
    current_id = "";
    current_name = "";
    current_index = 0;
    row_had_target = false;
    row_source_key = undefined;
    row_any_key = undefined;
    row_source_text = "";
  };

  let from = scan_start;
  while (from < asset.length) {
    const span = next_line(asset, from);
    from = span.next;
    if (span.start === span.end) continue;

    const header = header_line(asset, span);
    if (header !== null) {
      flush_row_end(span.start);
      const parsed = read_strings_metadata(header);
      if (!is_valid_header_metadata(parsed)) {
        throw new Error(
          `FFX Strings v4: asset original não é v4 válido (version/source/target): ${rel_path}`,
        );
      }
      metadata = parsed;
      block_index += 1;
      continue;
    }

    if (metadata === null) {
      throw new Error(`FFX Strings v4: conteúdo antes do header em ${rel_path}`);
    }

    const line = parse_v4_line(asset, span);
    if (line === null) {
      const preview = decode_utf8(asset, span.start, Math.min(span.end, span.start + 200));
      throw new Error(`FFX Strings v4: linha inválida sem k=<gtk1>: ${JSON.stringify(preview)}`);
    }

    const row_key = `${block_index}\u0000${line.id}\u0000${line.name}\u0000${line.index}`;
    if (row_key !== current_row_key) {
      flush_row_end(span.start);
      current_row_key = row_key;
      current_translation = translations.get(row_key);
      if (current_translation !== undefined) matched.add(row_key);
      current_id = line.id;
      current_name = line.name;
      current_index = line.index;
    } else if (current_translation !== undefined) {
      matched.add(row_key);
    }

    if (line.lang === metadata.source) {
      if (row_source_key === undefined) {
        row_source_key = [line.row_key_start, line.row_key_end];
      }
      if (current_translation !== undefined) {
        row_source_text = line.ref ? "" : decode_value(asset, line.value_start, line.value_end);
      }
    }
    if (row_any_key === undefined) row_any_key = [line.row_key_start, line.row_key_end];

    if (line.lang === metadata.target) {
      row_had_target = true;
      target_seen.add(row_key);
      if (current_translation !== undefined) {
        flush_until(span.start);
        chunks.push(asset.subarray(span.start, line.delimiter + 3));
        chunks.push(
          utf8_encoder.encode(
            `$${xxh64_hex(current_translation)} = ${escape_strings_value(current_translation)}`,
          ),
        );
        if (span.next > span.end) chunks.push(asset.subarray(span.end, span.next));
        pending_start = span.next;
      }
    }
  }
  flush_row_end(asset.length);

  flush_until(asset.length);

  for (const key of translations.keys()) {
    if (!matched.has(key)) {
      throw new Error(`FFX Strings v4: linha não encontrada para tradução ${key} em ${rel_path}`);
    }
  }

  return Buffer.concat(chunks);
}
