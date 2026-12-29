import { detect_tabular_version } from "./tabular";
import {
  TabularV4CompactReader,
  derive_tabular_target_key,
  is_tabular_v4_compact_extra,
  newline_for_content,
  read_tabular_v4_compact_translations,
  serialize_csv_fields,
  validate_tabular_v4_header,
} from "./tabular-v4-compact";
import { canonical_locale, format_gtk1, gtk1_coord_key, parse_gtk1, type Gtk1Key } from "./textkey";
import type { FfxItem } from "./types";

const FFX_CSV_FILE_TYPE = "FFX_CSV";
const utf8_decoder = new TextDecoder("utf-8");
const utf8_encoder = new TextEncoder();

type CsvFieldSpan = { raw_start: number; raw_end: number; quoted: boolean };
type CsvRecordSpan = {
  start: number;
  content_end: number;
  end: number;
  fields: CsvFieldSpan[];
  index: number;
};

function has_bom(bytes: Uint8Array): boolean {
  return bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
}

function decode_csv_field(bytes: Uint8Array, field: CsvFieldSpan): string {
  if (!field.quoted) return utf8_decoder.decode(bytes.subarray(field.raw_start, field.raw_end));
  const inner = utf8_decoder.decode(
    bytes.subarray(field.raw_start + 1, Math.max(field.raw_start + 1, field.raw_end - 1)),
  );
  return inner.includes('""') ? inner.replaceAll('""', '"') : inner;
}

function for_each_csv_record(
  bytes: Uint8Array,
  callback: (record: CsvRecordSpan) => boolean | void,
): void {
  const length = bytes.length;
  let at = has_bom(bytes) ? 3 : 0;
  let record_index = 0;
  while (at < length) {
    const record_start = record_index === 0 ? 0 : at;
    const fields: CsvFieldSpan[] = [];
    let finished = false;
    while (!finished) {
      const field_start = at;
      if (at < length && bytes[at] === 0x22) {
        at += 1;
        let closed = false;
        while (at < length) {
          const byte = bytes[at]!;
          if (byte === 0x22) {
            if (at + 1 < length && bytes[at + 1] === 0x22) {
              at += 2;
              continue;
            }
            at += 1;
            closed = true;
            break;
          }
          at += 1;
        }
        if (!closed) throw new Error("FFX CSV: campo com aspas não fechadas");
        while (at < length) {
          const byte = bytes[at]!;
          if (byte === 0x2c || byte === 0x0d || byte === 0x0a) break;
          at += 1;
        }
        fields.push({ raw_start: field_start, raw_end: at, quoted: true });
      } else {
        while (at < length) {
          const byte = bytes[at]!;
          if (byte === 0x2c || byte === 0x0d || byte === 0x0a) break;
          at += 1;
        }
        fields.push({ raw_start: field_start, raw_end: at, quoted: false });
      }

      if (at >= length) {
        const record: CsvRecordSpan = {
          start: record_start,
          content_end: length,
          end: length,
          fields,
          index: record_index,
        };
        record_index += 1;
        callback(record);
        return;
      }
      const delimiter = bytes[at]!;
      if (delimiter === 0x2c) {
        at += 1;
        continue;
      }
      const content_end = at;
      let end = at + 1;
      if (delimiter === 0x0d && at + 1 < length && bytes[at + 1] === 0x0a) end = at + 2;
      const record: CsvRecordSpan = {
        start: record_start,
        content_end,
        end,
        fields,
        index: record_index,
      };
      record_index += 1;
      at = end;
      finished = true;
      if (callback(record) === false) return;
    }
  }
}

export function is_csv_v4_bytes(content: Uint8Array): boolean {
  let result = false;
  try {
    for_each_csv_record(content, (record) => {
      const fields = record.fields.map((field) => decode_csv_field(content, field));
      try {
        result = detect_tabular_version(fields) === 4;
      } catch {
        result = false;
      }
      return false;
    });
  } catch {
    return false;
  }
  return result;
}

export function read_csv_v4_bytes(content: Uint8Array, rel_path: string): FfxItem[] {
  const builder = new TabularV4CompactReader(rel_path);
  let header_seen = false;
  for_each_csv_record(content, (record) => {
    const fields = record.fields.map((field) => decode_csv_field(content, field));
    if (record.index === 0) {
      validate_tabular_v4_header(fields);
      header_seen = true;
      return;
    }
    if (!header_seen) throw new Error("FFX tabular v4: conteúdo antes do header");
    builder.add_row(fields, record.index + 1);
  });
  if (!header_seen) throw new Error("FFX tabular v4: arquivo CSV vazio");
  return builder.finish().map((item) => ({ ...item, file_type: FFX_CSV_FILE_TYPE }));
}

type CandidateRecord = {
  start: number;
  content_end: number;
  end: number;
  fields: string[];
};

type CsvGroupPlan = {
  ordinal: number;
  coord_key: string;
  coord: Gtk1Key;
  order: number;
  entry_path: string;
  first_key: Gtk1Key;
  source_key?: Gtk1Key;
  divergent: boolean;
  last_end: number;
  target_pair?: CandidateRecord;
  target_unpaired?: CandidateRecord;
};

type CsvEvent =
  | { kind: "insert"; pos: number; bytes: Uint8Array }
  | { kind: "replace"; pos: number; start: number; end: number; bytes: Uint8Array };

export function merge_csv_v4(
  asset: Uint8Array,
  items: readonly FfxItem[],
  rel_path: string,
): Uint8Array {
  const translations = read_tabular_v4_compact_translations(items, rel_path);
  if (translations.size === 0) return new Uint8Array(asset);

  let header_length = 0;
  let header_seen = false;
  let newline = newline_for_content(asset);
  const groups_by_coord = new Map<string, CsvGroupPlan>();
  const groups: CsvGroupPlan[] = [];
  let pair_src = "";
  let pair_dst = "";

  for_each_csv_record(asset, (record) => {
    if (record.index === 0) {
      const header = record.fields.map((field) => decode_csv_field(asset, field));
      validate_tabular_v4_header(header);
      header_length = header.length;
      header_seen = true;
      const nl = asset.subarray(record.content_end, record.end);
      if (nl.length > 0) newline = utf8_decoder.decode(nl);
      return;
    }
    if (!header_seen) throw new Error("FFX tabular v4: conteúdo antes do header");
    if (record.fields.length < 2) {
      throw new Error(
        `FFX tabular v4: linha ${record.index + 1} exige as colunas key,text`,
      );
    }
    const raw = decode_csv_field(asset, record.fields[0]!).trim();
    if (raw === "") {
      throw new Error(`FFX tabular v4: linha ${record.index + 1} sem a chave gtk1`);
    }
    let key: Gtk1Key;
    try {
      key = parse_gtk1(raw);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(
        `FFX tabular v4: linha ${record.index + 1}: chave v4 não é gtk1: ${detail}`,
      );
    }
    if (key.src !== undefined && key.dst !== undefined) {
      if (pair_src === "") {
        pair_src = key.src;
        pair_dst = key.dst;
      } else if (pair_src !== key.src || pair_dst !== key.dst) {
        throw new Error(
          `FFX tabular v4: linha ${record.index + 1}: par src/dst inconsistente (${pair_src}\u0000${pair_dst} e ${key.src}\u0000${key.dst})`,
        );
      }
    }
    const divergent_field =
      record.fields.length > 2 ? decode_csv_field(asset, record.fields[2]!) : "";
    const divergent = divergent_field.trim() === "true";
    const coord_key = gtk1_coord_key(key);
    let group = groups_by_coord.get(coord_key);
    if (group === undefined) {
      group = {
        ordinal: groups.length,
        coord_key,
        coord: key,
        order: key.order,
        entry_path: key.path,
        first_key: key,
        divergent: false,
        last_end: record.end,
      };
      groups_by_coord.set(coord_key, group);
      groups.push(group);
    }
    group.divergent ||= divergent;
    group.last_end = record.end;

    const translation = translations.get(group.ordinal);
    if (translation === undefined) return;
    const locale = key.locale;
    const source_canonical = canonical_locale(pair_src === "" ? "us" : pair_src);
    const target_canonical = canonical_locale(pair_dst === "" ? "br" : pair_dst);
    if (
      key.src !== undefined &&
      key.dst !== undefined &&
      locale === source_canonical &&
      group.source_key === undefined
    ) {
      group.source_key = key;
    }
    const is_pair_target =
      key.src !== undefined && key.dst === target_canonical && locale === target_canonical;
    const is_unpaired_target =
      key.src === undefined &&
      key.dst === undefined &&
      locale === target_canonical &&
      source_canonical !== target_canonical;
    if (is_pair_target && group.target_pair === undefined) {
      group.target_pair = {
        start: record.start,
        content_end: record.content_end,
        end: record.end,
        fields: record.fields.map((field) => decode_csv_field(asset, field)),
      };
    } else if (is_unpaired_target && group.target_unpaired === undefined) {
      group.target_unpaired = {
        start: record.start,
        content_end: record.content_end,
        end: record.end,
        fields: record.fields.map((field) => decode_csv_field(asset, field)),
      };
    }
  });

  const events: CsvEvent[] = [];
  for (const group of groups) {
    const translation = translations.get(group.ordinal);
    if (translation === undefined) continue;
    const target = group.target_pair ?? group.target_unpaired;
    if (target !== undefined) {
      const fields = [...target.fields];
      while (fields.length < 2) fields.push("");
      fields[1] = translation.dst;
      const line = serialize_csv_fields(fields);
      const nl = asset.subarray(target.content_end, target.end);
      events.push({
        kind: "replace",
        pos: target.start,
        start: target.start,
        end: target.end,
        bytes: Buffer.concat([utf8_encoder.encode(line), nl]),
      });
      continue;
    }
    if (translation.dst === "") continue;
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
    const line = serialize_csv_fields(fields);
    const at_eof_without_newline =
      group.last_end === asset.length && asset.length > 0 && asset[asset.length - 1] !== 0x0a;
    const bytes = utf8_encoder.encode(
      at_eof_without_newline ? `${newline}${line}` : `${line}${newline}`,
    );
    events.push({ kind: "insert", pos: group.last_end, bytes });
  }

  events.sort((left, right) => {
    if (left.pos !== right.pos) return left.pos - right.pos;
    if (left.kind === right.kind) return 0;
    return left.kind === "insert" ? -1 : 1;
  });

  const chunks: Uint8Array[] = [];
  let pending_start = 0;
  const flush_until = (position: number): void => {
    if (position <= pending_start) return;
    chunks.push(asset.subarray(pending_start, position));
    pending_start = position;
  };
  for (const event of events) {
    if (event.kind === "replace") {
      flush_until(event.start);
      chunks.push(event.bytes);
      pending_start = event.end;
    } else {
      flush_until(event.pos);
      chunks.push(event.bytes);
    }
  }
  flush_until(asset.length);
  return Buffer.concat(chunks);
}

export function is_csv_v4_compact_extra(extra: {
  ffx_compact?: boolean;
  ffx_tabular_group?: number;
}): boolean {
  return is_tabular_v4_compact_extra(extra);
}
