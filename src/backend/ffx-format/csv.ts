import type { FfxFormatPorts } from "./ports";
import type { FfxItem } from "./types";
import {
  read_tabular_document,
  read_tabular_items,
  render_tabular_document,
  type TabularRecord,
} from "./tabular";

/** Identidade do artefato CSV do FFX Resources. */
export const FFX_CSV_FILE_TYPE = "FFX_CSV";

/** Aceita os headers v1 (8/10 colunas) e v2. */
export function is_ffx_csv(text: string): boolean {
  try {
    read_tabular_document(parse_csv_records(text));
    return true;
  } catch {
    return false;
  }
}

/** Lê o CSV do FFX Resources, agrupando as linhas de idioma por identidade. */
export function read_ffx_csv(text: string, rel_path: string): FfxItem[] {
  return read_tabular_items(parse_csv_records(text), rel_path).map((item) => ({
    ...item,
    file_type: FFX_CSV_FILE_TYPE,
  }));
}

/** Grava uma linha por item traduzido no formato atual de 10 colunas. */
export function render_ffx_csv(items: readonly FfxItem[], original_text: string): string {
  const document = read_tabular_document(parse_csv_records(original_text));
  const output = render_tabular_document(document, items);
  return serialize_csv([output.header, ...output.rows]);
}

/** Grava o CSV no diretório de tradução; o plugin usa render_ffx_csv. */
export async function write_ffx_csv(
  items: readonly FfxItem[],
  rel_path: string,
  translated_path: string,
  original_text: string,
  ports: FfxFormatPorts,
): Promise<void> {
  await ports.write_text(`${translated_path}/${rel_path}`, render_ffx_csv(items, original_text));
}

/** RFC 4180：支持引号、转义引号和字段内换行。 */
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
 * CSV 没有单元格类型，Excel 导入时会按内容重新解释字段；FFX 产物同时供外部工具消费，
 * 改写以 `=` 开头的值会破坏原稿，因此这里只做 RFC 4180 引号并保持字段原值。
 */
function escape_csv(field: string): string {
  if (/[",\r\n]/u.test(field)) return '"' + field.replaceAll('"', '""') + '"';
  return field;
}
