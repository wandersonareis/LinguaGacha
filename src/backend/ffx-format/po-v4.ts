import { strip_hash_prefix } from "./ffx-common";
import { FfxJsonTool } from "./json-tool";
import { parse_gtk1 } from "./textkey";
import { create_ffx_item, read_ffx_translation, type FfxItem } from "./types";

/** Identidade do artefato PO do FFX Resources. */
const FFX_PO_FILE_TYPE = "FFX_PO";

const IMPORT_PREFIX = "import:";
const REFERENCE_PREFIX = "ref[";
const BYTE_LF = 0x0a;
const BYTE_CR = 0x0d;
const utf8_decoder = new TextDecoder("utf-8");
const utf8_encoder = new TextEncoder();

type PoImportMeta = Readonly<{
  file?: string;
  name?: string;
  index?: number;
  field?: string;
  lang?: string;
  hash?: string;
  key?: string;
}>;

type LineSpan = {
  start: number;
  end: number;
  next: number;
};

type PoBlockEntry = {
  msgctxt: string;
  msgid: string;
  plural: boolean;
  has_import: boolean;
  import_meta: PoImportMeta | null;
  first_ref: string;
  has_ref: boolean;
  references: Record<string, string>;
};

function next_line(bytes: Uint8Array, from: number): LineSpan {
  const lf = bytes.indexOf(BYTE_LF, from);
  if (lf < 0) return { start: from, end: bytes.length, next: bytes.length };
  let end = lf;
  if (end > from && bytes[end - 1] === BYTE_CR) end -= 1;
  return { start: from, end, next: lf + 1 };
}

function trim_range(bytes: Uint8Array, start: number, end: number): [number, number] {
  let left = start;
  let right = end;
  while (left < right && (bytes[left] === 0x20 || bytes[left] === 0x09)) left += 1;
  while (right > left && (bytes[right - 1] === 0x20 || bytes[right - 1] === 0x09)) right -= 1;
  return [left, right];
}

function decode_text(bytes: Uint8Array, start: number, end: number): string {
  return utf8_decoder.decode(bytes.subarray(start, end));
}

function starts_with_bytes(bytes: Uint8Array, start: number, end: number, text: string): boolean {
  if (end - start < text.length) return false;
  for (let index = 0; index < text.length; index += 1) {
    if (bytes[start + index] !== text.charCodeAt(index)) return false;
  }
  return true;
}

function has_bom(bytes: Uint8Array): boolean {
  return bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
}

function first_block_text(bytes: Uint8Array): { text: string; next: number } {
  const start = has_bom(bytes) ? 3 : 0;
  let from = start;
  while (from < bytes.length) {
    const span = next_line(bytes, from);
    const [left, right] = trim_range(bytes, span.start, span.end);
    if (left >= right) return { text: decode_text(bytes, start, span.start), next: span.next };
    from = span.next;
  }
  return { text: decode_text(bytes, start, bytes.length), next: bytes.length };
}

export function is_po_v4_bytes(content: Uint8Array): boolean {
  const { text } = first_block_text(content);
  const version = /X-Format-Version:\s*(\d+)/u.exec(text)?.[1];
  return version !== undefined && Number.parseInt(version, 10) === 4;
}

function strip_po_quotes(value: string): string {
  const text = value.trim();
  if (text.length >= 2 && text.startsWith('"') && text.endsWith('"')) return text.slice(1, -1);
  return text.replace(/^"|"$/gu, "");
}

function unescape_po(value: string): string {
  let result = "";
  for (let at = 0; at < value.length; at += 1) {
    const char = value[at]!;
    if (char !== "\\") {
      result += char;
      continue;
    }
    const next = value[at + 1];
    if (next === undefined) {
      result += "\\";
      break;
    }
    at += 1;
    switch (next) {
      case "n":
        result += "\n";
        break;
      case "r":
        result += "\r";
        break;
      case "t":
        result += "\t";
        break;
      case "\\":
        result += "\\";
        break;
      case '"':
        result += '"';
        break;
      default:
        result += "\\" + next;
    }
  }
  return result;
}

function escape_po(value: string): string {
  return value
    .replaceAll("\\", "\\\\")
    .replaceAll('"', '\\"')
    .replaceAll("\n", "\\n")
    .replaceAll("\r", "\\r")
    .replaceAll("\t", "\\t");
}

function read_po_value_from_bytes(
  bytes: Uint8Array,
  span: LineSpan,
  keyword: string,
): { text: string; next: number } {
  const line = decode_text(bytes, span.start, span.end).trim();
  const rest = line.slice(keyword.length).trim();
  if (!rest.startsWith('"')) throw new Error(`FFX PO requires a quoted ${keyword} value`);
  let text = unescape_po(strip_po_quotes(rest));
  let from = span.next;
  while (from < bytes.length) {
    const next = next_line(bytes, from);
    const [left, right] = trim_range(bytes, next.start, next.end);
    if (left >= right || bytes[left] !== 0x22) break;
    const next_line_text = decode_text(bytes, left, right);
    text += unescape_po(strip_po_quotes(next_line_text));
    from = next.next;
  }
  return { text, next: from };
}

function skip_po_continuations(bytes: Uint8Array, from: number): number {
  let at = from;
  while (at < bytes.length) {
    const next = next_line(bytes, at);
    const [left, right] = trim_range(bytes, next.start, next.end);
    if (left >= right || bytes[left] !== 0x22) break;
    at = next.next;
  }
  return at;
}

function is_keyword_line(text: string, keyword: string): boolean {
  return text === keyword || text.startsWith(keyword + " ");
}

function read_import_meta_raw(raw: string): PoImportMeta | null {
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
    const record = value as Record<string, unknown>;
    const file = read_text(record["file"]);
    const name = read_text(record["name"]);
    const index = read_index(record["index"]);
    const field = read_text(record["field"]);
    const lang = read_text(record["lang"]);
    const hash = read_text(record["hash"]);
    const rowKey = read_text(record["key"]);
    return {
      ...(file === undefined ? {} : { file }),
      ...(name === undefined ? {} : { name }),
      ...(index === undefined ? {} : { index }),
      ...(field === undefined ? {} : { field }),
      ...(lang === undefined ? {} : { lang }),
      ...(hash === undefined ? {} : { hash }),
      ...(rowKey === undefined ? {} : { key: rowKey }),
    };
  } catch {
    return null;
  }
}

function read_text(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

function read_index(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : undefined;
}

function read_context(context: string): { id: string; index: number; field: string } {
  const parts = context.split("|");
  const index = /^\d+$/u.test((parts[1] ?? "").trim()) ? Number(parts[1]!.trim()) : -1;
  return {
    id: (parts[0] ?? "").trim(),
    index,
    field: parts.slice(2).join("|").trim(),
  };
}

function split_reference(reference: string): { file: string; index: number } {
  if (reference === "") return { file: "", index: -1 };
  const separator = reference.lastIndexOf(":");
  if (separator < 0) return { file: reference.trim(), index: -1 };
  const suffix = reference.slice(separator + 1).trim();
  if (!/^\d+$/u.test(suffix)) return { file: reference.trim(), index: -1 };
  return { file: reference.slice(0, separator).trim(), index: Number(suffix) };
}

function stem_of(path: string): string {
  const normalized = path.trim().replaceAll("\\", "/");
  if (normalized === "") return "";
  const name = normalized.slice(normalized.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
}

function empty_block_entry(): PoBlockEntry {
  return {
    msgctxt: "",
    msgid: "",
    plural: false,
    has_import: false,
    import_meta: null,
    first_ref: "",
    has_ref: false,
    references: {},
  };
}

/** Lê PO v4 em bytes gerando itens compactos (bloco ordinal + identidade). */
export function read_po_v4_bytes(content: Uint8Array, rel_path: string): FfxItem[] {
  const header = first_block_text(content);
  const version_text = /X-Format-Version:\s*(\d+)/u.exec(header.text)?.[1];
  if (version_text === undefined || Number.parseInt(version_text, 10) !== 4) {
    throw new Error(`FFX PO v4: header sem X-Format-Version 4 em ${rel_path}`);
  }
  const header_source =
    /X-Source-Language:\s*([A-Za-z0-9-]+)/u.exec(header.text)?.[1]?.toLowerCase() ?? "us";

  const items: FfxItem[] = [];
  let block_index = 0;
  let in_block = false;
  let entry = empty_block_entry();
  let from = header.next;

  const flush_block = (): void => {
    if (!in_block) return;
    in_block = false;
    if (entry.plural) {
      entry = empty_block_entry();
      return;
    }
    if (entry.msgctxt === "" && entry.msgid === "") {
      entry = empty_block_entry();
      return;
    }
    if (entry.msgid === "") {
      entry = empty_block_entry(); // sem o idioma-fonte a row não existe no artefato
      return;
    }
    const meta = entry.import_meta;
    const context = read_context(entry.msgctxt);
    const reference = split_reference(entry.first_ref);
    const key = meta?.file ?? reference.file;
    if (key === "") {
      entry = empty_block_entry();
      return;
    }
    const name = meta?.name ?? (context.id !== "" ? context.id : stem_of(key));
    if (name === "") {
      entry = empty_block_entry();
      return;
    }
    const index =
      meta?.index ??
      (context.index >= 0 ? context.index : reference.index >= 0 ? reference.index : 0);
    const rowKey = meta?.key ?? "";
    if (rowKey !== "") {
      try {
        parse_gtk1(rowKey.trim());
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        throw new Error(`FFX PO: chave da row ${key}[${index}] não é gtk1 (v4): ${detail}`);
      }
    }
    const sourceLang = meta?.lang ?? header_source;
    const translations: Record<string, { text: string; hash: string }> = {
      [sourceLang]: {
        text: entry.msgid,
        hash: strip_hash_prefix(meta?.hash ?? ""),
      },
    };
    for (const [lang, text] of Object.entries(entry.references)) {
      if (lang !== sourceLang && text !== "") translations[lang] = { text, hash: "" };
    }
    const extra = {
      ffx_compact: true,
      ffx_po_block: block_index,
      ...(rowKey === "" ? {} : { ffx_row_key: rowKey }),
      ffx_translations: translations,
    };
    items.push(
      create_ffx_item({
        src: entry.msgid,
        dst: "",
        row: index,
        file_type: FFX_PO_FILE_TYPE,
        file_path: rel_path,
        tag: key,
        extra_field: FfxJsonTool.stringifyStrict(extra),
        status: "NONE",
      }),
    );
    entry = empty_block_entry();
  };

  while (from < content.length) {
    const span = next_line(content, from);
    from = span.next;
    const [left, right] = trim_range(content, span.start, span.end);
    if (left >= right) {
      flush_block();
      continue;
    }
    if (starts_with_bytes(content, left, right, "#~")) continue;

    if (!in_block) {
      in_block = true;
      block_index += 1;
      entry = empty_block_entry();
    }

    if (bytes_start_char(content, left, right) === "#") {
      if (starts_with_bytes(content, left, right, "#.")) {
        let at = left + 2;
        while (at < right && (content[at] === 0x20 || content[at] === 0x09)) at += 1;
        if (starts_with_bytes(content, at, right, IMPORT_PREFIX)) {
          if (!entry.has_import) {
            entry.has_import = true;
            const raw = decode_text(content, at + IMPORT_PREFIX.length, right).trim();
            entry.import_meta = read_import_meta_raw(raw);
          }
        } else if (starts_with_bytes(content, at, right, REFERENCE_PREFIX)) {
          const raw = decode_text(content, at + REFERENCE_PREFIX.length, right);
          const end = raw.indexOf("]:");
          if (end >= 0) {
            const lang = raw.slice(0, end).trim();
            const text = unescape_po(raw.slice(end + 2).trim());
            if (lang !== "" && text !== "") entry.references[lang] = text;
          }
        }
        continue;
      }
      if (starts_with_bytes(content, left, right, "#:")) {
        if (!entry.has_ref) {
          entry.has_ref = true;
          entry.first_ref = decode_text(content, left + 2, right).trim();
        }
        continue;
      }
      continue;
    }

    const first = content[left]!;
    if (first === 0x22) {
      // Continuação de valor já consumida pelo parser do campo anterior.
      continue;
    }
    const line_text = decode_text(content, left, right).trim();
    if (is_keyword_line(line_text, "msgctxt")) {
      const value = read_po_value_from_bytes(
        content,
        { start: left, end: right, next: from },
        "msgctxt",
      );
      entry.msgctxt = value.text;
      from = value.next;
      continue;
    }
    if (is_keyword_line(line_text, "msgid_plural")) {
      entry.plural = true;
      from = skip_po_continuations(content, from);
      continue;
    }
    if (is_keyword_line(line_text, "msgid")) {
      const value = read_po_value_from_bytes(
        content,
        { start: left, end: right, next: from },
        "msgid",
      );
      entry.msgid = value.text;
      from = value.next;
      continue;
    }
    if (/^msgstr\[\d+\]/u.test(line_text)) {
      entry.plural = true;
      from = skip_po_continuations(content, from);
      continue;
    }
    if (is_keyword_line(line_text, "msgstr")) {
      from = skip_po_continuations(content, from);
    }
  }
  flush_block();
  return items;
}

function bytes_start_char(bytes: Uint8Array, start: number, end: number): string {
  if (start >= end) return "";
  return String.fromCharCode(bytes[start]!);
}

export function is_po_v4_compact_extra(extra: unknown): extra is {
  ffx_compact: true;
  ffx_po_block: number;
} {
  if (typeof extra !== "object" || extra === null) return false;
  const record = extra as { ffx_compact?: unknown; ffx_po_block?: unknown };
  return record.ffx_compact === true && typeof record.ffx_po_block === "number";
}

/** Mescla traduções processadas no PO v4 original, preservando o restante. */
export function merge_po_v4(
  asset: Uint8Array,
  items: readonly FfxItem[],
  language: string,
  rel_path: string,
): Uint8Array {
  const translations = new Map<number, string>();
  for (const item of items) {
    const extra =
      typeof item.extra_field === "string" && item.extra_field !== ""
        ? (FfxJsonTool.parseStrict(item.extra_field) as {
            ffx_compact?: boolean;
            ffx_po_block?: number;
          })
        : {};
    if (!is_po_v4_compact_extra(extra)) {
      throw new Error(`FFX PO v4: item sem identidade compacta em ${rel_path}`);
    }
    const translation = read_ffx_translation(item);
    if (translation === undefined) continue;
    translations.set(extra.ffx_po_block, translation);
  }

  const chunks: Uint8Array[] = [];
  let pending_start = 0;
  const flush_until = (position: number): void => {
    if (position <= pending_start) return;
    chunks.push(asset.subarray(pending_start, position));
    pending_start = position;
  };
  const newline = newline_text(asset);
  const ends_with_newline = asset.length > 0 && asset[asset.length - 1] === BYTE_LF;

  let block_index = -1;
  let in_block = false;
  let block_processed = false;
  let block_has_msgstr = false;
  let from = has_bom(asset) ? 3 : 0;

  const append_inserted_msgstr = (position: number, translation: string): void => {
    flush_until(position);
    const line = `msgstr "${escape_po(translation)}"`;
    if (position === asset.length && !ends_with_newline) {
      chunks.push(utf8_encoder.encode(newline));
      chunks.push(utf8_encoder.encode(line));
    } else {
      chunks.push(utf8_encoder.encode(`${line}${newline}`));
    }
  };

  while (from < asset.length) {
    const span = next_line(asset, from);
    const [left, right] = trim_range(asset, span.start, span.end);
    if (left >= right) {
      if (in_block) {
        if (block_processed && !block_has_msgstr) {
          const translation = translations.get(block_index);
          if (translation !== undefined) append_inserted_msgstr(span.start, translation);
        }
        in_block = false;
      }
      from = span.next;
      continue;
    }
    if (!starts_with_bytes(asset, left, right, "#~") && !in_block) {
      in_block = true;
      block_index += 1;
      block_processed = translations.has(block_index);
      block_has_msgstr = false;
    }

    if (in_block && block_index === 0 && starts_with_bytes(asset, left, right, '"Language:')) {
      const newline_bytes = asset.subarray(span.end, span.next);
      flush_until(span.start);
      chunks.push(asset.subarray(span.start, left));
      chunks.push(utf8_encoder.encode(`"Language: ${escape_po(language)}\\n"`));
      chunks.push(newline_bytes);
      pending_start = span.next;
      from = span.next;
      continue;
    }

    if (in_block && block_index > 0 && starts_with_bytes(asset, left, right, "msgstr")) {
      const after = left + 6;
      const next_byte = after < right ? asset[after]! : 0x20;
      if (next_byte !== 0x5b) {
        block_has_msgstr = true;
        if (block_processed) {
          const translation = translations.get(block_index) ?? "";
          let skip_end = span.next;
          while (skip_end < asset.length) {
            const next = next_line(asset, skip_end);
            const [nl, nr] = trim_range(asset, next.start, next.end);
            if (nl >= nr || asset[nl] !== 0x22) break;
            skip_end = next.next;
          }
          const newline_bytes = asset.subarray(span.end, span.next);
          flush_until(span.start);
          chunks.push(asset.subarray(span.start, left));
          chunks.push(utf8_encoder.encode(`msgstr "${escape_po(translation)}"`));
          chunks.push(newline_bytes);
          pending_start = skip_end;
          from = skip_end;
          continue;
        }
      }
    }
    from = span.next;
  }

  if (in_block && block_processed && !block_has_msgstr) {
    const translation = translations.get(block_index);
    if (translation !== undefined) append_inserted_msgstr(asset.length, translation);
  }
  flush_until(asset.length);
  return Buffer.concat(chunks);
}

function newline_text(bytes: Uint8Array): string {
  const start = has_bom(bytes) ? 3 : 0;
  const lf = bytes.indexOf(BYTE_LF, start);
  if (lf > start && bytes[lf - 1] === BYTE_CR) return "\r\n";
  return "\n";
}
