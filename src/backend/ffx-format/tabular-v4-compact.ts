import { xxh64_hex } from "./hash";
import { FfxJsonTool } from "./json-tool";
import { canonical_locale, format_gtk1, gtk1_coord_key, parse_gtk1, type Gtk1Key } from "./textkey";
import { create_ffx_item, read_ffx_translation, type FfxItem } from "./types";

type CompactGroup = {
  ordinal: number;
  coord_key: string;
  coord: Gtk1Key;
  entry_path: string;
  entry_id: string;
  order: number;
  raw: string;
  source_text: string;
  source_key: string;
  translations: Record<string, { text: string; hash: string }>;
  divergent: boolean;
};

export function entry_id_from_path(path: string): string {
  let value = path.trim().replaceAll("\\", "/");
  value = value.replace(/\/+$/u, "");
  const slash = value.lastIndexOf("/");
  if (slash >= 0) value = value.slice(slash + 1);
  const dot = value.lastIndexOf(".");
  if (dot > 0) value = value.slice(0, dot);
  return value === "" ? "artifact" : value;
}

export function is_tabular_v4_compact_extra(extra: {
  ffx_compact?: boolean;
  ffx_tabular_group?: number;
}): extra is { ffx_compact: true; ffx_tabular_group: number } {
  return extra.ffx_compact === true && typeof extra.ffx_tabular_group === "number";
}

/** Acumula rows v4 em grupos compactos sem guardar todas as traduções. */
export class TabularV4CompactReader {
  private readonly groups_by_coord = new Map<string, CompactGroup>();
  private readonly groups: CompactGroup[] = [];
  private pair_src = "";
  private pair_dst = "";

  public constructor(private readonly rel_path: string) {}

  public add_row(fields: readonly string[], line_no: number): void {
    if (fields.length === 0) return;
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
      if (this.pair_src === "") {
        this.pair_src = key.src;
        this.pair_dst = key.dst;
      } else if (this.pair_src !== key.src || this.pair_dst !== key.dst) {
        throw new Error(
          `FFX tabular v4: linha ${line_no}: par src/dst inconsistente (${this.pair_src}\u0000${this.pair_dst} e ${key.src}\u0000${key.dst})`,
        );
      }
    }
    const divergent = fields.length > 2 && (fields[2] ?? "").trim() === "true";
    const coord_key = gtk1_coord_key(key);
    let group = this.groups_by_coord.get(coord_key);
    if (group === undefined) {
      group = {
        ordinal: this.groups.length,
        coord_key,
        coord: key,
        entry_path: key.path,
        entry_id: entry_id_from_path(key.path),
        order: key.order,
        raw: key.raw,
        source_text: "",
        source_key: "",
        translations: {},
        divergent: false,
      };
      this.groups_by_coord.set(coord_key, group);
      this.groups.push(group);
    }
    group.divergent ||= divergent;

    const text = fields[1] ?? "";
    const locale = key.locale;
    const has_pair = key.src !== undefined && key.dst !== undefined;
    const source_lang = canonical_locale(this.pair_src === "" ? "us" : this.pair_src);
    group.translations[locale] = { text, hash: key.xxh64 };
    if ((has_pair && locale === key.src) || locale === source_lang) {
      group.source_text = text;
      group.source_key = format_gtk1(key);
    }
  }

  public finish(): FfxItem[] {
    const items: FfxItem[] = [];
    for (const group of this.groups) {
      if (group.source_text === "") continue; // sem o idioma-fonte a row não existe
      const extra = {
        ffx_compact: true,
        ffx_tabular_group: group.ordinal,
        ...(group.source_key === "" ? {} : { ffx_row_key: group.source_key }),
        ffx_translations: group.translations,
      };
      items.push(
        create_ffx_item({
          src: group.source_text,
          dst: "",
          row: group.order,
          file_type: "",
          file_path: this.rel_path,
          tag: group.entry_path,
          extra_field: FfxJsonTool.stringifyStrict(extra),
          status: "NONE",
        }),
      );
    }
    return items;
  }
}

export type TabularV4CompactTranslation = {
  dst: string;
  src: string;
  divergent: boolean;
};

export function read_tabular_v4_compact_translations(
  items: readonly FfxItem[],
  rel_path: string,
): Map<number, TabularV4CompactTranslation> {
  const translations = new Map<number, TabularV4CompactTranslation>();
  for (const item of items) {
    const record =
      typeof item.extra_field === "string" && item.extra_field !== ""
        ? (FfxJsonTool.parseStrict(item.extra_field) as {
            ffx_compact?: boolean;
            ffx_tabular_group?: number;
            ffx_divergent?: boolean;
          })
        : {};
    if (record.ffx_compact !== true || typeof record.ffx_tabular_group !== "number") {
      throw new Error(`FFX tabular v4: item sem identidade compacta em ${rel_path}`);
    }
    const translation = read_ffx_translation(item);
    if (translation === undefined) continue;
    translations.set(record.ffx_tabular_group, {
      dst: translation,
      src: item.src,
      divergent: record.ffx_divergent === true,
    });
  }
  return translations;
}

export function derive_tabular_target_key(
  base: Gtk1Key,
  source_lang: string,
  target_lang: string,
  source_text: string,
  translation: string,
): Gtk1Key {
  const source_canonical = canonical_locale(source_lang);
  const target_canonical = canonical_locale(target_lang);
  if (base.src !== undefined && base.dst !== undefined) {
    return { ...base, locale: target_canonical };
  }
  const target: Gtk1Key = { ...base, locale: target_canonical };
  if (source_canonical !== target_canonical && (source_text !== "" || translation !== "")) {
    target.src = source_canonical;
    target.dst = target_canonical;
    const raw_hash = base.xxh64;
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

export function validate_tabular_v4_header(header: readonly string[]): void {
  const normalized = header.map((cell) => cell.trim().toLowerCase());
  if (normalized[0] !== "key" || normalized[1] !== "text") {
    throw new Error("FFX tabular v4: header inválido (esperado key,text,divergent)");
  }
}

export function escape_csv_field(field: string): string {
  if (/[",\r\n]/u.test(field)) return '"' + field.replaceAll('"', '""') + '"';
  return field;
}

export function serialize_csv_fields(fields: readonly string[]): string {
  return fields.map(escape_csv_field).join(",");
}

export function newline_for_content(bytes: Uint8Array): string {
  const lf = bytes.indexOf(0x0a);
  if (lf > 0 && bytes[lf - 1] === 0x0d) return "\r\n";
  return "\n";
}

export function format_gtk1_for_csv(key: Gtk1Key): string {
  return format_gtk1(key);
}
