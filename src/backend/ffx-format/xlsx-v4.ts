import zlib from "node:zlib";
import { Readable } from "node:stream";

import { detect_tabular_version } from "./tabular";
import {
  TabularV4CompactReader,
  derive_tabular_target_key,
  read_tabular_v4_compact_translations,
  validate_tabular_v4_header,
} from "./tabular-v4-compact";
import { canonical_locale, format_gtk1, gtk1_coord_key, parse_gtk1, type Gtk1Key } from "./textkey";
import type { FfxItem } from "./types";

const FFX_XLSX_FILE_TYPE = "FFX_XLSX";
const utf8_decoder = new TextDecoder("utf-8");
const utf8_encoder = new TextEncoder();

type ZipEntry = {
  path: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  local_header_offset: number;
};

type ZipReader = Map<string, ZipEntry>;

function read_u16(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8);
}

function read_u32(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] ?? 0) |
      ((bytes[offset + 1] ?? 0) << 8) |
      ((bytes[offset + 2] ?? 0) << 16) |
      ((bytes[offset + 3] ?? 0) << 24)) >>>
    0
  );
}

function parse_zip_entries(bytes: Uint8Array): ZipReader | null {
  if (bytes.length < 22 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) return null;
  let eocd = -1;
  const min = Math.max(0, bytes.length - 65557);
  for (let at = bytes.length - 22; at >= min; at -= 1) {
    if (
      bytes[at] === 0x50 &&
      bytes[at + 1] === 0x4b &&
      bytes[at + 2] === 0x05 &&
      bytes[at + 3] === 0x06
    ) {
      eocd = at;
      break;
    }
  }
  if (eocd < 0) return null;
  const count = read_u16(bytes, eocd + 10);
  const cd_offset = read_u32(bytes, eocd + 16);
  const entries: ZipReader = new Map();
  let at = cd_offset;
  for (let index = 0; index < count; index += 1) {
    if (read_u32(bytes, at) !== 0x02014b50) return null;
    const method = read_u16(bytes, at + 10);
    const compressed_size = read_u32(bytes, at + 20);
    const uncompressed_size = read_u32(bytes, at + 24);
    const name_len = read_u16(bytes, at + 28);
    const extra_len = read_u16(bytes, at + 30);
    const comment_len = read_u16(bytes, at + 32);
    const local_header_offset = read_u32(bytes, at + 42);
    const name = utf8_decoder.decode(bytes.subarray(at + 46, at + 46 + name_len));
    entries.set(name, {
      path: name,
      method,
      compressedSize: compressed_size,
      uncompressedSize: uncompressed_size,
      local_header_offset,
    });
    at += 46 + name_len + extra_len + comment_len;
  }
  return entries;
}

function entry_data_offset(bytes: Uint8Array, entry: ZipEntry): number | null {
  const at = entry.local_header_offset;
  if (read_u32(bytes, at) !== 0x04034b50) return null;
  const name_len = read_u16(bytes, at + 26);
  const extra_len = read_u16(bytes, at + 28);
  return at + 30 + name_len + extra_len;
}

function open_zip_entry(bytes: Uint8Array, entry: ZipEntry): Readable {
  const offset = entry_data_offset(bytes, entry);
  if (offset === null) throw new Error("FFX XLSX: cabeçalho ZIP inválido");
  const compressed = bytes.subarray(offset, offset + entry.compressedSize);
  const chunk = Buffer.from(compressed.buffer, compressed.byteOffset, compressed.byteLength);
  const source = Readable.from([chunk]);
  if (entry.method === 0) return source;
  if (entry.method === 8) return source.pipe(zlib.createInflateRaw());
  throw new Error(`FFX XLSX: método de compressão ${entry.method} não suportado`);
}

function first_sheet_entry(entries: ZipReader): ZipEntry | null {
  const candidates = [...entries.keys()]
    .filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/u.test(name))
    .sort((left, right) => {
      const left_number = Number.parseInt(/\d+/u.exec(left)?.[0] ?? "0", 10);
      const right_number = Number.parseInt(/\d+/u.exec(right)?.[0] ?? "0", 10);
      return left_number - right_number;
    });
  return candidates.length > 0 ? entries.get(candidates[0]!)! : null;
}

function xml_unescape(value: string): string {
  return value.replace(
    /&(#x[0-9a-fA-F]+|#\d+|lt|gt|amp|quot|apos);/gu,
    (_match, entity: string) => {
      if (entity === "lt") return "<";
      if (entity === "gt") return ">";
      if (entity === "amp") return "&";
      if (entity === "quot") return '"';
      if (entity === "apos") return "'";
      if (entity.startsWith("#x")) return String.fromCodePoint(Number.parseInt(entity.slice(2), 16));
      if (entity.startsWith("#")) return String.fromCodePoint(Number.parseInt(entity.slice(1), 10));
      return _match;
    },
  );
}

function xml_escape(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("\r", "&#13;")
    .replaceAll("\n", "&#10;")
    .replaceAll("\t", "&#9;");
}

function column_index(ref: string): number {
  const letters = /^([A-Z]+)/u.exec(ref)?.[1] ?? "A";
  let value = 0;
  for (const char of letters) value = value * 26 + (char.charCodeAt(0) - 64);
  return value - 1;
}

function column_letters(index: number): string {
  let value = index + 1;
  let letters = "";
  while (value > 0) {
    value -= 1;
    letters = String.fromCharCode(65 + (value % 26)) + letters;
    value = Math.floor(value / 26);
  }
  return letters;
}

type HeaderCell = { column: number; shared?: number; text?: string };

function parse_row_cells(row_xml: string): HeaderCell[] {
  const cells: HeaderCell[] = [];
  const cell_regex = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/gu;
  let match: RegExpExecArray | null;
  while ((match = cell_regex.exec(row_xml)) !== null) {
    const attrs = match[1] ?? "";
    const body = match[2] ?? "";
    const ref = /\br="([^"]+)"/u.exec(attrs)?.[1] ?? "A1";
    const type = /\bt="([^"]+)"/u.exec(attrs)?.[1] ?? "";
    const column = column_index(ref);
    if (type === "s") {
      const index = /<v>\s*(\d+)\s*<\/v>/u.exec(body)?.[1];
      if (index !== undefined) cells.push({ column, shared: Number.parseInt(index, 10) });
      continue;
    }
    const text_parts: string[] = [];
    const text_regex = /<t\b[^>]*>([\s\S]*?)<\/t>/gu;
    let text_match: RegExpExecArray | null;
    while ((text_match = text_regex.exec(body)) !== null) {
      text_parts.push(xml_unescape(text_match[1] ?? ""));
    }
    if (text_parts.length === 0) {
      const value = /<v>([\s\S]*?)<\/v>/u.exec(body)?.[1];
      cells.push({ column, text: value === undefined ? "" : xml_unescape(value) });
    } else {
      cells.push({ column, text: text_parts.join("") });
    }
  }
  cells.sort((left, right) => left.column - right.column);
  return cells;
}

async function read_first_row_row_xml(bytes: Uint8Array, entry: ZipEntry): Promise<string> {
  const stream = open_zip_entry(bytes, entry);
  const decoder = new TextDecoder("utf-8");
  let text = "";
  try {
    for await (const chunk of stream) {
      text += decoder.decode(chunk as Uint8Array, { stream: true });
      if (text.includes("</row>")) break;
      if (text.length > 1_000_000) break;
    }
  } finally {
    stream.destroy();
  }
  const match = /<row\b[^>]*>([\s\S]*?)<\/row>/u.exec(text);
  if (match === null) throw new Error("FFX XLSX: primeira linha ausente");
  return match[1] ?? "";
}

async function read_shared_strings_prefix(
  bytes: Uint8Array,
  entry: ZipEntry,
  max_index: number,
): Promise<string[]> {
  const stream = open_zip_entry(bytes, entry);
  const decoder = new TextDecoder("utf-8");
  let text = "";
  let closed = 0;
  try {
    for await (const chunk of stream) {
      text += decoder.decode(chunk as Uint8Array, { stream: true });
      closed = text.split("</si>").length - 1;
      if (closed > max_index) break;
    }
  } finally {
    stream.destroy();
  }
  const values: string[] = [];
  const si_regex = /<si\b[^>]*>([\s\S]*?)<\/si>/gu;
  let match: RegExpExecArray | null;
  while ((match = si_regex.exec(text)) !== null && values.length <= max_index) {
    values.push(extract_si_text(match[1] ?? ""));
  }
  return values;
}

function extract_si_text(body: string): string {
  const parts: string[] = [];
  const text_regex = /<t\b[^>]*>([\s\S]*?)<\/t>/gu;
  let text_match: RegExpExecArray | null;
  while ((text_match = text_regex.exec(body)) !== null) {
    parts.push(xml_unescape(text_match[1] ?? ""));
  }
  return parts.join("");
}

/** Lê apenas o header do primeiro sheet para detectar a versão tabular. */
export async function detect_xlsx_tabular_version(content: Uint8Array): Promise<number | null> {
  try {
    const entries = parse_zip_entries(content);
    if (entries === null) return null;
    const sheet = first_sheet_entry(entries);
    if (sheet === null) return null;
    const row_xml = await read_first_row_row_xml(content, sheet);
    const cells = parse_row_cells(row_xml);
    if (cells.length === 0) return null;
    let max_shared = -1;
    for (const cell of cells) {
      if (cell.shared !== undefined && cell.shared > max_shared) max_shared = cell.shared;
    }
    let shared: string[] = [];
    if (max_shared >= 0) {
      const shared_entry = entries.get("xl/sharedStrings.xml");
      if (shared_entry === undefined) return null;
      shared = await read_shared_strings_prefix(content, shared_entry, max_shared);
    }
    const fields: string[] = [];
    for (const cell of cells) {
      fields[cell.column] =
        cell.shared !== undefined ? (shared[cell.shared] ?? "") : (cell.text ?? "");
    }
    for (let index = 0; index < fields.length; index += 1) fields[index] ??= "";
    return detect_tabular_version(fields);
  } catch {
    return null;
  }
}

export async function is_ffx_xlsx_bytes(content: Uint8Array): Promise<boolean> {
  return (await detect_xlsx_tabular_version(content)) !== null;
}

export async function is_xlsx_v4_bytes(content: Uint8Array): Promise<boolean> {
  return (await detect_xlsx_tabular_version(content)) === 4;
}

async function read_all_shared_strings(
  bytes: Uint8Array,
  entry: ZipEntry,
): Promise<string[]> {
  const stream = open_zip_entry(bytes, entry);
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  const strings: string[] = [];
  const process = (): void => {
    let at = 0;
    for (;;) {
      const start = buffer.indexOf("<si>", at);
      if (start < 0) {
        if (at > 0) buffer = buffer.slice(at);
        break;
      }
      const end = buffer.indexOf("</si>", start);
      if (end < 0) {
        buffer = buffer.slice(start);
        break;
      }
      strings.push(extract_si_text(buffer.slice(start + 4, end)));
      at = end + 5;
    }
  };
  try {
    for await (const chunk of stream) {
      buffer += decoder.decode(chunk as Uint8Array, { stream: true });
      process();
    }
    buffer += decoder.decode();
    process();
  } finally {
    stream.destroy();
  }
  return strings;
}

type SheetRow = { row_number: number; fields: string[] };

function parse_sheet_row(row_xml: string, shared: readonly string[], row_number: number): SheetRow {
  const cells = parse_row_cells(row_xml);
  const fields: string[] = [];
  for (const cell of cells) {
    fields[cell.column] =
      cell.shared !== undefined ? (shared[cell.shared] ?? "") : (cell.text ?? "");
  }
  for (let index = 0; index < fields.length; index += 1) fields[index] ??= "";
  return { row_number, fields };
}

async function* iter_sheet_rows(
  bytes: Uint8Array,
  entry: ZipEntry,
  shared: readonly string[],
): AsyncGenerator<SheetRow> {
  const stream = open_zip_entry(bytes, entry);
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  let row_counter = 0;
  const process = (): SheetRow[] => {
    const rows: SheetRow[] = [];
    let at = 0;
    for (;;) {
      const start = buffer.indexOf("<row", at);
      if (start < 0) {
        if (at > 0) buffer = buffer.slice(at);
        break;
      }
      const end = buffer.indexOf("</row>", start);
      if (end < 0) {
        buffer = buffer.slice(start);
        break;
      }
      const xml = buffer.slice(start, end + 6);
      const ref = /\br="(\d+)"/u.exec(xml.slice(0, xml.indexOf(">") + 1))?.[1];
      row_counter = ref !== undefined ? Number.parseInt(ref, 10) : row_counter + 1;
      rows.push(parse_sheet_row(xml, shared, row_counter));
      at = end + 6;
    }
    return rows;
  };
  try {
    for await (const chunk of stream) {
      buffer += decoder.decode(chunk as Uint8Array, { stream: true });
      for (const row of process()) yield row;
    }
    buffer += decoder.decode();
    for (const row of process()) yield row;
  } finally {
    stream.destroy();
  }
}

function open_first_sheet(
  content: Uint8Array,
): { sheet: ZipEntry; shared: string[]; entries: ZipReader } | null {
  const entries = parse_zip_entries(content);
  if (entries === null) return null;
  const sheet = first_sheet_entry(entries);
  if (sheet === null) return null;
  return { sheet, shared: [], entries };
}

export async function read_xlsx_v4_bytes(
  content: Uint8Array,
  rel_path: string,
): Promise<FfxItem[]> {
  const opened = open_first_sheet(content);
  if (opened === null) throw new Error("FFX XLSX v4: ZIP/planilha inválido");
  const shared_entry = opened.entries.get("xl/sharedStrings.xml");
  const shared =
    shared_entry === undefined ? [] : await read_all_shared_strings(content, shared_entry);
  const builder = new TabularV4CompactReader(rel_path);
  let header_seen = false;
  for await (const row of iter_sheet_rows(content, opened.sheet, shared)) {
    if (!header_seen) {
      validate_tabular_v4_header(row.fields);
      header_seen = true;
      continue;
    }
    builder.add_row(row.fields, row.row_number);
  }
  if (!header_seen) throw new Error("FFX XLSX v4: planilha vazia");
  return builder.finish().map((item) => ({ ...item, file_type: FFX_XLSX_FILE_TYPE }));
}

type XlsxGroupPlan = {
  ordinal: number;
  coord_key: string;
  coord: Gtk1Key;
  order: number;
  entry_path: string;
  first_key: Gtk1Key;
  source_key?: Gtk1Key;
  divergent: boolean;
  target_seen: boolean;
  inserted: boolean;
};

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  return table;
})();

function crc32_update(crc: number, bytes: Uint8Array): number {
  let value = crc ^ 0xffffffff;
  for (let index = 0; index < bytes.length; index += 1) {
    value = CRC_TABLE[(value ^ bytes[index]!) & 0xff]! ^ (value >>> 8);
  }
  return (value ^ 0xffffffff) >>> 0;
}

type ZipOutputEntry = {
  name: string;
  method: number;
  crc: number;
  compressed_size: number;
  uncompressed_size: number;
  offset: number;
  data_chunks: Uint8Array[];
};

function write_u16(target: Buffer, value: number, offset: number): void {
  target[offset] = value & 0xff;
  target[offset + 1] = (value >>> 8) & 0xff;
}

function write_u32(target: Buffer, value: number, offset: number): void {
  target[offset] = value & 0xff;
  target[offset + 1] = (value >>> 8) & 0xff;
  target[offset + 2] = (value >>> 16) & 0xff;
  target[offset + 3] = (value >>> 24) & 0xff;
}

function build_zip(entries: readonly ZipOutputEntry[]): Uint8Array {
  const chunks: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name_bytes = utf8_encoder.encode(entry.name);
    const header = Buffer.alloc(30);
    write_u32(header, 0x04034b50, 0);
    write_u16(header, 20, 4);
    write_u16(header, 0, 6);
    write_u16(header, entry.method, 8);
    write_u16(header, 0, 10);
    write_u16(header, 0, 12);
    write_u32(header, entry.crc, 14);
    write_u32(header, entry.compressed_size, 18);
    write_u32(header, entry.uncompressed_size, 22);
    write_u16(header, name_bytes.length, 26);
    write_u16(header, 0, 28);
    entry.offset = offset;
    chunks.push(header, name_bytes);
    offset += header.length + name_bytes.length;
    for (const chunk of entry.data_chunks) {
      chunks.push(chunk);
      offset += chunk.length;
    }
  }
  const cd_start = offset;
  const central_chunks: Uint8Array[] = [];
  let cd_size = 0;
  for (const entry of entries) {
    const name_bytes = utf8_encoder.encode(entry.name);
    const header = Buffer.alloc(46);
    write_u32(header, 0x02014b50, 0);
    write_u16(header, 20, 4);
    write_u16(header, 20, 6);
    write_u16(header, 0, 8);
    write_u16(header, entry.method, 10);
    write_u16(header, 0, 12);
    write_u16(header, 0, 14);
    write_u32(header, entry.crc, 16);
    write_u32(header, entry.compressed_size, 20);
    write_u32(header, entry.uncompressed_size, 24);
    write_u16(header, name_bytes.length, 28);
    write_u16(header, 0, 30);
    write_u16(header, 0, 32);
    write_u16(header, 0, 34);
    write_u16(header, 0, 36);
    write_u32(header, 0, 38);
    write_u32(header, entry.offset, 42);
    central_chunks.push(header, name_bytes);
    cd_size += header.length + name_bytes.length;
  }
  const eocd = Buffer.alloc(22);
  write_u32(eocd, 0x06054b50, 0);
  write_u16(eocd, 0, 4);
  write_u16(eocd, 0, 6);
  write_u16(eocd, entries.length, 8);
  write_u16(eocd, entries.length, 10);
  write_u32(eocd, cd_size, 12);
  write_u32(eocd, cd_start, 16);
  write_u16(eocd, 0, 20);
  return Buffer.concat([...chunks, ...central_chunks, eocd]);
}

function static_zip_entry(name: string, content: string): ZipOutputEntry {
  const raw = utf8_encoder.encode(content);
  const compressed = zlib.deflateRawSync(raw);
  return {
    name,
    method: 8,
    crc: crc32_update(0, raw),
    compressed_size: compressed.length,
    uncompressed_size: raw.length,
    offset: 0,
    data_chunks: [compressed],
  };
}

function xlsx_static_parts(): ZipOutputEntry[] {
  return [
    static_zip_entry(
      "[Content_Types].xml",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>',
    ),
    static_zip_entry(
      "_rels/.rels",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    ),
    static_zip_entry(
      "xl/workbook.xml",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>',
    ),
    static_zip_entry(
      "xl/_rels/workbook.xml.rels",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>',
    ),
    static_zip_entry(
      "xl/styles.xml",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>',
    ),
  ];
}

function row_to_xml(row_number: number, fields: readonly string[]): string {
  let xml = `<row r="${row_number}">`;
  const width = Math.max(fields.length, 1);
  for (let column = 0; column < width; column += 1) {
    const ref = `${column_letters(column)}${row_number}`;
    const value = fields[column] ?? "";
    xml += `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xml_escape(value)}</t></is></c>`;
  }
  xml += "</row>";
  return xml;
}

export async function render_xlsx_v4_bytes(
  asset: Uint8Array,
  items: readonly FfxItem[],
  rel_path: string,
): Promise<Uint8Array> {
  const translations = read_tabular_v4_compact_translations(items, rel_path);
  if (translations.size === 0) return new Uint8Array(asset);

  const opened = open_first_sheet(asset);
  if (opened === null) throw new Error("FFX XLSX v4: ZIP/planilha inválido");
  const shared_entry = opened.entries.get("xl/sharedStrings.xml");
  const shared =
    shared_entry === undefined ? [] : await read_all_shared_strings(asset, shared_entry);

  const compressed_chunks: Buffer[] = [];
  const deflater = zlib.createDeflateRaw({ level: 6 });
  let deflate_error: Error | undefined;
  deflater.on("data", (chunk: Buffer) => compressed_chunks.push(chunk));
  deflater.on("error", (error: Error) => {
    deflate_error = error;
  });
  const deflate_finished = new Promise<void>((resolve, reject) => {
    deflater.once("end", () => resolve());
    deflater.once("error", reject);
  });
  let sheet_crc = 0;
  let sheet_uncompressed_size = 0;
  let pending_xml = "";
  const wait_drain = (): Promise<void> =>
    new Promise<void>((resolve, reject) => {
      const on_drain = (): void => {
        deflater.off("error", on_error);
        resolve();
      };
      const on_error = (error: Error): void => {
        deflater.off("drain", on_drain);
        reject(error);
      };
      deflater.once("drain", on_drain);
      deflater.once("error", on_error);
    });
  const write_xml = async (chunk: string): Promise<void> => {
    if (deflate_error !== undefined) throw deflate_error;
    pending_xml += chunk;
    if (pending_xml.length < 64 * 1024) return;
    const bytes = utf8_encoder.encode(pending_xml);
    pending_xml = "";
    sheet_crc = crc32_update(sheet_crc, bytes);
    sheet_uncompressed_size += bytes.length;
    if (!deflater.write(bytes)) await wait_drain();
  };
  const flush_xml = async (): Promise<void> => {
    if (pending_xml === "") return;
    const bytes = utf8_encoder.encode(pending_xml);
    pending_xml = "";
    sheet_crc = crc32_update(sheet_crc, bytes);
    sheet_uncompressed_size += bytes.length;
    if (!deflater.write(bytes)) await wait_drain();
  };

  await write_xml(
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>',
  );

  let output_row = 0;
  let header_length = 0;
  let header_seen = false;
  let pair_src = "";
  let pair_dst = "";
  const groups_by_coord = new Map<string, XlsxGroupPlan>();
  let current_group: XlsxGroupPlan | undefined;

  const emit_row = async (fields: readonly string[]): Promise<void> => {
    output_row += 1;
    await write_xml(row_to_xml(output_row, fields));
  };

  const finalize_group = async (): Promise<void> => {
    if (current_group === undefined) return;
    const group = current_group;
    current_group = undefined;
    const translation = translations.get(group.ordinal);
    if (translation === undefined || translation.dst === "" || group.target_seen || group.inserted) {
      return;
    }
    const base = group.source_key ?? group.first_key;
    const target_key = derive_tabular_target_key(
      base,
      pair_src === "" ? "us" : pair_src,
      pair_dst === "" ? "br" : pair_dst,
      translation.src,
      translation.dst,
    );
    const width = Math.max(2, header_length);
    const fields = Array.from<string>({ length: width }).fill("");
    fields[0] = format_gtk1(target_key);
    fields[1] = translation.dst;
    if (width >= 3) fields[2] = group.divergent ? "true" : "false";
    await emit_row(fields);
    group.inserted = true;
  };

  for await (const row of iter_sheet_rows(asset, opened.sheet, shared)) {
    const fields = row.fields;
    if (!header_seen) {
      validate_tabular_v4_header(fields);
      header_length = fields.length;
      header_seen = true;
      await emit_row(fields);
      continue;
    }
    if (fields.length < 2) {
      throw new Error(`FFX tabular v4: linha ${row.row_number} exige as colunas key,text`);
    }
    const raw = (fields[0] ?? "").trim();
    if (raw === "") {
      throw new Error(`FFX tabular v4: linha ${row.row_number} sem a chave gtk1`);
    }
    let key: Gtk1Key;
    try {
      key = parse_gtk1(raw);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(
        `FFX tabular v4: linha ${row.row_number}: chave v4 não é gtk1: ${detail}`,
      );
    }
    if (key.src !== undefined && key.dst !== undefined) {
      if (pair_src === "") {
        pair_src = key.src;
        pair_dst = key.dst;
      } else if (pair_src !== key.src || pair_dst !== key.dst) {
        throw new Error(
          `FFX tabular v4: linha ${row.row_number}: par src/dst inconsistente (${pair_src}\u0000${pair_dst} e ${key.src}\u0000${key.dst})`,
        );
      }
    }
    const divergent = fields.length > 2 && (fields[2] ?? "").trim() === "true";
    const coord_key = gtk1_coord_key(key);
    let group = groups_by_coord.get(coord_key);
    if (group === undefined) {
      group = {
        ordinal: groups_by_coord.size,
        coord_key,
        coord: key,
        order: key.order,
        entry_path: key.path,
        first_key: key,
        divergent: false,
        target_seen: false,
        inserted: false,
      };
      groups_by_coord.set(coord_key, group);
    }
    if (current_group !== group) {
      await finalize_group();
      current_group = group;
    }
    group.divergent ||= divergent;

    const translation = translations.get(group.ordinal);
    const source_canonical = canonical_locale(pair_src === "" ? "us" : pair_src);
    const target_canonical = canonical_locale(pair_dst === "" ? "br" : pair_dst);
    const locale = key.locale;
    if (
      translation !== undefined &&
      key.src !== undefined &&
      key.dst !== undefined &&
      locale === source_canonical &&
      group.source_key === undefined
    ) {
      group.source_key = key;
    }
    let out_fields = fields;
    if (translation !== undefined) {
      const is_target_line =
        locale === target_canonical &&
        ((key.src !== undefined && key.dst === target_canonical) ||
          (key.src === undefined &&
            key.dst === undefined &&
            source_canonical !== target_canonical));
      if (is_target_line) {
        out_fields = [...fields];
        while (out_fields.length < 2) out_fields.push("");
        out_fields[1] = translation.dst;
        group.target_seen = true;
      }
    }
    await emit_row(out_fields);
  }
  await finalize_group();
  if (!header_seen) throw new Error("FFX XLSX v4: planilha vazia");
  await write_xml("</sheetData></worksheet>");
  await flush_xml();
  deflater.end();
  await deflate_finished;
  if (deflate_error !== undefined) throw deflate_error;

  const sheet_entry: ZipOutputEntry = {
    name: "xl/worksheets/sheet1.xml",
    method: 8,
    crc: sheet_crc,
    compressed_size: compressed_chunks.reduce((total, chunk) => total + chunk.length, 0),
    uncompressed_size: sheet_uncompressed_size,
    offset: 0,
    data_chunks: compressed_chunks,
  };
  return build_zip([...xlsx_static_parts(), sheet_entry]);
}
