import { merge_csv_v4 } from "./csv-v4";
import { read_ffx_extra } from "./ffx-common";
import type { FfxFormatPorts } from "./ports";
import {
  detect_tabular_version,
  read_tabular_document,
  read_tabular_items,
  render_tabular_document,
  type TabularRecord,
} from "./tabular";
import { read_tabular_v4_items, render_tabular_v4 } from "./tabular-v4";
import { is_tabular_v4_compact_extra } from "./tabular-v4-compact";
import type { FfxItem } from "./types";

/** Identidade do artefato CSV do FFX Resources. */
export const FFX_CSV_FILE_TYPE = "FFX_CSV";

/** Aceita os headers v1, v2, v3 e v4. */
export function is_ffx_csv(text: string): boolean {
  try {
    const records = parse_csv_records(text);
    if (records.length === 0) return false;
    detect_tabular_version(records[0]!);
    return true;
  } catch {
    return false;
  }
}

/** Lê o CSV do FFX Resources, agrupando as linhas de idioma por identidade. */
export function read_ffx_csv(text: string, rel_path: string): FfxItem[] {
  const records = parse_csv_records(text);
  const version = detect_tabular_version(records[0] ?? []);
  const items =
    version === 4
      ? read_tabular_v4_items(records, rel_path)
      : read_tabular_items(records, rel_path);
  return items.map((item) => ({
    ...item,
    file_type: FFX_CSV_FILE_TYPE,
  }));
}

/** Grava o CSV preservando a gramática (v1/v2/v3 legado ou v4 por gtk1). */
export function render_ffx_csv(items: readonly FfxItem[], original_text: string): string {
  const records = parse_csv_records(original_text);
  const version = detect_tabular_version(records[0] ?? []);
  if (version === 4) {
    return serialize_csv(render_tabular_v4(records, items));
  }
  const document = read_tabular_document(records);
  const output = render_tabular_document(document, items);
  return serialize_csv([output.header, ...output.rows]);
}

/** Grava o CSV no diretório de tradução; o plugin usa render_ffx_csv. */
export function render_ffx_csv_for_asset(
  original: Uint8Array | string,
  items: readonly FfxItem[],
  rel_path: string,
): Uint8Array | string {
  let compact_count = 0;
  for (const item of items) {
    if (is_tabular_v4_compact_extra(read_ffx_extra(item.extra_field))) compact_count += 1;
  }
  if (compact_count > 0) {
    if (compact_count !== items.length) {
      throw new Error(`FFX tabular v4: itens compactos e legados misturados em ${rel_path}`);
    }
    const asset =
      typeof original === "string" ? new TextEncoder().encode(original) : original;
    return merge_csv_v4(asset, items, rel_path);
  }
  const text =
    typeof original === "string" ? original : new TextDecoder("utf-8").decode(original);
  return render_ffx_csv(items, text);
}

export async function write_ffx_csv(
  items: readonly FfxItem[],
  rel_path: string,
  translated_path: string,
  original_text: string,
  ports: FfxFormatPorts,
): Promise<void> {
  await ports.write_text(`${translated_path}/${rel_path}`, render_ffx_csv(items, original_text));
}

export async function write_ffx_csv_for_asset(
  items: readonly FfxItem[],
  rel_path: string,
  translated_path: string,
  original: Uint8Array | string,
  ports: FfxFormatPorts,
): Promise<void> {
  const output = render_ffx_csv_for_asset(original, items, rel_path);
  if (typeof output === "string") {
    await ports.write_text(`${translated_path}/${rel_path}`, output);
  } else {
    await ports.write_binary(`${translated_path}/${rel_path}`, output);
  }
}

/** RFC 4180: campos entre aspas podem conter vírgula, aspas e quebras. */
function parse_csv_records(text: string): TabularRecord[] {
  const input = text.startsWith("\uFEFF") ? text.slice(1) : text;
  const records: TabularRecord[] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;

  for (let at = 0; at < input.length; at += 1) {
    const char = input[at]!;
    if (quoted) {
      if (char === '"' && input[at + 1] === '"') {
        field += '"';
        at += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"' && field === "") {
      quoted = true;
    } else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\r" || char === "\n") {
      row.push(field);
      records.push(row);
      row = [];
      field = "";
      if (char === "\r" && input[at + 1] === "\n") at += 1;
    } else {
      field += char;
    }
  }
  if (quoted) throw new Error("FFX CSV: campo com aspas não fechadas");
  if (field !== "" || row.length > 0) {
    row.push(field);
    records.push(row);
  }
  return records;
}

function serialize_csv(records: readonly TabularRecord[]): string {
  return records.map((row) => row.map(escape_csv).join(",")).join("\n");
}

/**
 * Escapa campo CSV. Texto iniciado por `=` é preservado como está: o CSV do
 * FFX usa o valor literal e não a fórmula de planilha.
 */
function escape_csv(field: string): string {
  if (/[",\r\n]/u.test(field)) return '"' + field.replaceAll('"', '""') + '"';
  return field;
}
