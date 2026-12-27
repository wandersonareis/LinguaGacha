import { xxh64_hex } from "./hash";
import { FfxJsonTool } from "./json-tool";
import { read_ffx_extra, strip_hash_prefix } from "./ffx-common";
import type { TabularRecord } from "./tabular";
import { canonical_locale, format_gtk1, gtk1_coord_key, parse_gtk1, type Gtk1Key } from "./textkey";
import { create_ffx_item, read_ffx_translation, type FfxItem } from "./types";

type ParsedV4Line = {
  data_index: number;
  line_no: number;
  fields: string[];
  key: Gtk1Key;
  key_text: string;
  text: string;
  divergent: boolean;
};

type ParsedV4Group = {
  coord_key: string;
  coord: Gtk1Key;
  entry_path: string;
  entry_id: string;
  lines: ParsedV4Line[];
  divergent: boolean;
};

type ParsedV4Document = {
  header: string[];
  data_rows: TabularRecord[];
  groups: ParsedV4Group[];
  groups_by_coord: Map<string, ParsedV4Group>;
  pair_src: string;
  pair_dst: string;
};

type V4Translation = {
  text: string;
  hash: string;
  divergent: boolean;
  source?: string;
  target?: string;
};

function entry_id_from_path(path: string): string {
  let value = path.trim().replaceAll("\\", "/");
  value = value.replace(/\/+$/u, "");
  const slash = value.lastIndexOf("/");
  if (slash >= 0) value = value.slice(slash + 1);
  const dot = value.lastIndexOf(".");
  if (dot > 0) value = value.slice(0, dot);
  return value === "" ? "artifact" : value;
}

function parse_v4_document(records: readonly TabularRecord[]): ParsedV4Document {
  const header = records[0] ?? [];
  const header_normalized = header.map((cell) => cell.trim().toLowerCase());
  if (header_normalized[0] !== "key" || header_normalized[1] !== "text") {
    throw new Error("FFX tabular v4: header inválido (esperado key,text,divergent)");
  }
  const data_rows = records.slice(1).map((row) => [...row]);
  const groups: ParsedV4Group[] = [];
  const groups_by_coord = new Map<string, ParsedV4Group>();
  let pair_src = "";
  let pair_dst = "";

  for (let at = 0; at < data_rows.length; at += 1) {
    const fields = data_rows[at]!;
    if (fields.length === 0) continue;
    const line_no = at + 2;
    if (fields.length < 2) {
      throw new Error(`FFX tabular v4: linha ${line_no} exige as colunas key,text`);
    }
    const raw = (fields[0] ?? "").trim();
    if (raw === "") {
      throw new Error(`FFX tabular v4: linha ${line_no} sem a chave gtk1`);
    }
    let key: Gtk1Key;
    try {
      key = parse_gtk1(raw);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(`FFX tabular v4: linha ${line_no}: chave v4 não é gtk1: ${detail}`);
    }
    if (key.src !== undefined && key.dst !== undefined) {
      if (pair_src === "") {
        pair_src = key.src;
        pair_dst = key.dst;
      } else if (pair_src !== key.src || pair_dst !== key.dst) {
        throw new Error(
          `FFX tabular v4: linha ${line_no}: par src/dst inconsistente (${pair_src}→${pair_dst} e ${key.src}→${key.dst})`,
        );
      }
    }
    const divergent = fields.length > 2 && (fields[2] ?? "").trim() === "true";
    const coord_key = gtk1_coord_key(key);
    let group = groups_by_coord.get(coord_key);
    if (group === undefined) {
      group = {
        coord_key,
        coord: key,
        entry_path: key.path,
        entry_id: entry_id_from_path(key.path),
        lines: [],
        divergent: false,
      };
      groups_by_coord.set(coord_key, group);
      groups.push(group);
    }
    group.divergent ||= divergent;
    group.lines.push({
      data_index: at,
      line_no,
      fields,
      key,
      key_text: format_gtk1(key),
      text: fields[1] ?? "",
      divergent,
    });
  }

  return {
    header: [...header],
    data_rows,
    groups,
    groups_by_coord,
    pair_src: pair_src === "" ? "us" : pair_src,
    pair_dst: pair_dst === "" ? "br" : pair_dst,
  };
}

export function read_tabular_v4_items(
  records: readonly TabularRecord[],
  rel_path: string,
): FfxItem[] {
  const parsed = parse_v4_document(records);
  const source_lang = canonical_locale(parsed.pair_src);
  const target_lang = canonical_locale(parsed.pair_dst);
  const items: FfxItem[] = [];

  for (const group of parsed.groups) {
    const translations: Record<string, V4Translation> = {};
    const line_keys: Record<string, string> = {};
    let source_text = "";
    let source_key = "";
    let target_key = "";
    let first_key = "";

    for (const line of group.lines) {
      const locale = line.key.locale;
      if (translations[locale] !== undefined) {
        throw new Error(
          `FFX tabular v4: linha ${line.line_no}: lang ${JSON.stringify(locale)} repetido na row ${JSON.stringify(group.coord.path)}[${group.coord.order}]`,
        );
      }
      const has_pair = line.key.src !== undefined && line.key.dst !== undefined;
      if (has_pair && locale === line.key.src) {
        source_text = line.text;
        source_key = line.key_text;
      } else if (has_pair && locale === line.key.dst) {
        target_key = line.key_text;
      } else if (first_key === "") {
        first_key = line.key_text;
      }
      translations[locale] = {
        text: line.text,
        hash: line.key.xxh64,
        divergent: line.divergent,
      };
      line_keys[locale] = line.key_text;
    }

    let src = source_text;
    if (src === "") src = translations[source_lang]?.text ?? "";
    if (src === "") {
      for (const [lang, translation] of Object.entries(translations)) {
        if (lang !== target_lang && translation.text !== "") {
          src = translation.text;
          break;
        }
      }
    }
    if (Object.keys(translations).length === 0) continue;

    const row_key = source_key !== "" ? source_key : target_key !== "" ? target_key : first_key;
    const extra_field = {
      ffx_key: group.entry_path,
      ffx_id: group.entry_id,
      ffx_name: group.coord.raw,
      ffx_row_key: row_key,
      ffx_metadata: { key: group.entry_path, id: group.entry_id },
      ffx_format_version: 4,
      ffx_source_lang: source_lang,
      ffx_target_lang: target_lang,
      ffx_translations: translations,
      ffx_line_keys: line_keys,
      ffx_divergent: group.divergent,
    };
    items.push(
      create_ffx_item({
        src,
        dst: "",
        row: group.coord.order,
        file_type: "",
        file_path: rel_path,
        tag: group.entry_path,
        extra_field: FfxJsonTool.stringifyStrict(extra_field),
        status: "NONE",
      }),
    );
  }
  return items;
}

function find_v4_group(
  parsed: ParsedV4Document,
  item: FfxItem,
  extra: ReturnType<typeof read_ffx_extra>,
): ParsedV4Group | undefined {
  const candidates: string[] = [];
  if (extra.ffx_row_key !== undefined && extra.ffx_row_key !== "") {
    candidates.push(extra.ffx_row_key);
  }
  for (const key of Object.values(extra.ffx_line_keys ?? {})) candidates.push(key);
  if (item.tag !== "") candidates.push(item.tag);
  for (const candidate of candidates) {
    try {
      const key = parse_gtk1(candidate.trim());
      const group = parsed.groups_by_coord.get(gtk1_coord_key(key));
      if (group !== undefined) return group;
    } catch {
      // Chave legada/ausente; tenta a identidade da row.
    }
  }
  const metadata_key =
    typeof extra.ffx_metadata?.["key"] === "string" ? extra.ffx_metadata["key"] : undefined;
  const entry_path = extra.ffx_key ?? metadata_key ?? item.tag;
  return parsed.groups.find(
    (group) =>
      group.entry_path === entry_path &&
      group.coord.order === item.row &&
      group.coord.raw === (extra.ffx_name ?? ""),
  );
}

function build_target_key(
  group: ParsedV4Group,
  extra: ReturnType<typeof read_ffx_extra>,
  item: FfxItem,
  source_lang: string,
  target_lang: string,
  translation: string,
): Gtk1Key {
  const source_canonical = canonical_locale(source_lang);
  const target_canonical = canonical_locale(target_lang);
  let base: Gtk1Key | undefined = group.lines.find(
    (line) =>
      line.key.src !== undefined &&
      line.key.dst !== undefined &&
      line.key.locale === source_canonical,
  )?.key;
  if (base === undefined) {
    const candidates: string[] = [];
    if (extra.ffx_row_key !== undefined && extra.ffx_row_key !== "") {
      candidates.push(extra.ffx_row_key);
    }
    const line_key = extra.ffx_line_keys?.[source_lang] ?? extra.ffx_line_keys?.[source_canonical];
    if (line_key !== undefined) candidates.push(line_key);
    for (const candidate of candidates) {
      try {
        base = parse_gtk1(candidate.trim());
        break;
      } catch {
        // tenta a próxima candidata
      }
    }
  }
  if (base === undefined) base = group.lines[0]?.key;
  if (base === undefined) {
    throw new Error("FFX tabular v4: não há chave gtk1 para derivar a linha alvo");
  }

  if (base.src !== undefined && base.dst !== undefined) {
    return { ...base, locale: target_canonical };
  }

  const source_text = extra.ffx_translations?.[source_lang]?.text ?? item.src;
  const target: Gtk1Key = { ...base, locale: target_canonical };
  if (source_canonical !== target_canonical && (source_text !== "" || translation !== "")) {
    target.src = source_canonical;
    target.dst = target_canonical;
    const raw_hash = strip_hash_prefix(extra.ffx_translations?.[source_lang]?.hash ?? "");
    if (source_text !== "" && /^[0-9a-f]{16}$/u.test(raw_hash)) {
      target.xxh64 = raw_hash;
    } else if (source_text !== "") {
      target.xxh64 = xxh64_hex(source_text);
    } else {
      target.xxh64 = xxh64_hex(translation);
    }
  } else if (target_canonical !== base.locale && translation !== "") {
    target.xxh64 = xxh64_hex(translation);
  }
  return target;
}

/** Atualiza o artefato v4 (key gtk1, text, divergent) preservando o restante. */
export function render_tabular_v4(
  records: readonly TabularRecord[],
  items: readonly FfxItem[],
): TabularRecord[] {
  const parsed = parse_v4_document(records);
  const output_rows = parsed.data_rows.map((row) => [...row]);
  const pending = new Map<number, TabularRecord[]>();

  for (const item of items) {
    const translation = read_ffx_translation(item);
    if (translation === undefined) continue;
    const extra = read_ffx_extra(item.extra_field);
    const source_lang = extra.ffx_source_lang ?? parsed.pair_src;
    const target_lang = extra.ffx_target_lang ?? parsed.pair_dst;
    const source_canonical = canonical_locale(source_lang);
    const target_canonical = canonical_locale(target_lang);
    const group = find_v4_group(parsed, item, extra);
    if (group === undefined) continue;

    let target_line = group.lines.find(
      (line) =>
        line.key.src !== undefined &&
        line.key.dst === target_canonical &&
        line.key.locale === target_canonical,
    );
    if (target_line === undefined && source_canonical !== target_canonical) {
      target_line = group.lines.find(
        (line) =>
          line.key.src === undefined &&
          line.key.dst === undefined &&
          line.key.locale === target_canonical,
      );
    }
    if (target_line !== undefined) {
      const fields = output_rows[target_line.data_index] ?? [];
      if (fields.length < 2)
        fields.push(...Array.from<string>({ length: 2 - fields.length }).fill(""));
      fields[1] = translation;
      output_rows[target_line.data_index] = fields;
      continue;
    }
    if (translation === "") continue;

    const target_key = build_target_key(group, extra, item, source_lang, target_lang, translation);
    const key_text = format_gtk1(target_key);
    const width = Math.max(2, parsed.header.length);
    const row = Array.from<string>({ length: width }).fill("");
    row[0] = key_text;
    row[1] = translation;
    if (width >= 3) row[2] = extra.ffx_divergent === true ? "true" : "false";
    const last = group.lines[group.lines.length - 1];
    if (last === undefined) continue;
    const bucket = pending.get(last.data_index) ?? [];
    bucket.push(row);
    pending.set(last.data_index, bucket);
  }

  const rows: TabularRecord[] = [];
  for (let at = 0; at < output_rows.length; at += 1) {
    rows.push(output_rows[at]!);
    const added = pending.get(at);
    if (added !== undefined) rows.push(...added);
  }
  return [[...parsed.header], ...rows];
}
