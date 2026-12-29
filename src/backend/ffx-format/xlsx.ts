import path from "node:path";

import type { Worksheet } from "exceljs";

import { read_ffx_extra } from "./ffx-common";
import type { FfxFormatPorts } from "./ports";
import { cell_text, read_workbook, write_cell } from "./spreadsheet";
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
import { render_xlsx_v4_bytes } from "./xlsx-v4";

/** Identidade do artefato XLSX do FFX Resources. */
export const FFX_XLSX_FILE_TYPE = "FFX_XLSX";

/** Lê o XLSX do FFX Resources; header desconhecido devolve lista vazia. */
export async function read_ffx_xlsx(content: Uint8Array, rel_path: string): Promise<FfxItem[]> {
  const workbook = await read_workbook(content);
  const sheet = workbook.worksheets[0];
  if (!sheet) return [];
  const records = read_sheet_records(sheet);
  let version: ReturnType<typeof detect_tabular_version>;
  try {
    version = detect_tabular_version(records[0] ?? []);
  } catch {
    return []; // Header desconhecido não é artefato FFX.
  }
  const items =
    version === 4
      ? read_tabular_v4_items(records, rel_path)
      : read_tabular_items(records, rel_path);
  return items.map((item) => ({
    ...item,
    file_type: FFX_XLSX_FILE_TYPE,
  }));
}

/** Renderiza o XLSX preservando o restante da planilha; o plugin devolve estes bytes. */
export async function render_ffx_xlsx(
  items: readonly FfxItem[],
  original: Uint8Array,
): Promise<Uint8Array> {
  const workbook = await read_workbook(new Uint8Array(original));
  const sheet = workbook.worksheets[0];
  if (!sheet) return new Uint8Array(original);
  const records = read_sheet_records(sheet);
  const version = detect_tabular_version(records[0] ?? []);
  if (version === 4) {
    write_sheet_records(sheet, render_tabular_v4(records, items));
  } else {
    const document = read_tabular_document(records);
    const output = render_tabular_document(document, items);
    write_sheet_records(sheet, [output.header, ...output.rows]);
  }
  const buffer = await workbook.xlsx.writeBuffer();
  if (buffer === undefined) throw new Error("ExcelJS returned no workbook bytes.");
  return new Uint8Array(buffer as ArrayBuffer);
}

/** Grava o XLSX no diretório de tradução; o plugin usa render_ffx_xlsx. */
export async function render_ffx_xlsx_for_asset(
  original: Uint8Array,
  items: readonly FfxItem[],
  rel_path: string,
): Promise<Uint8Array> {
  let compact_count = 0;
  for (const item of items) {
    if (is_tabular_v4_compact_extra(read_ffx_extra(item.extra_field))) compact_count += 1;
  }
  if (compact_count > 0) {
    if (compact_count !== items.length) {
      throw new Error(`FFX tabular v4: itens compactos e legados misturados em ${rel_path}`);
    }
    return await render_xlsx_v4_bytes(original, items, rel_path);
  }
  return await render_ffx_xlsx(items, original);
}

export async function write_ffx_xlsx_for_asset(
  items: readonly FfxItem[],
  rel_path: string,
  translated_path: string,
  original: Uint8Array,
  ports: FfxFormatPorts,
): Promise<void> {
  await ports.write_binary(
    path.join(translated_path, rel_path),
    await render_ffx_xlsx_for_asset(original, items, rel_path),
  );
}

export async function write_ffx_xlsx(
  items: readonly FfxItem[],
  rel_path: string,
  translated_path: string,
  original: Uint8Array,
  ports: FfxFormatPorts,
): Promise<void> {
  await ports.write_binary(
    path.join(translated_path, rel_path),
    await render_ffx_xlsx(items, original),
  );
}

function read_sheet_records(sheet: Worksheet): TabularRecord[] {
  const records: TabularRecord[] = [];
  const columns = Math.max(1, sheet.columnCount);
  for (let row = 1; row <= sheet.rowCount; row += 1) {
    records.push(
      Array.from({ length: columns }, (_, index) =>
        cell_text(sheet.getCell(row, index + 1).value ?? ""),
      ),
    );
  }
  return records;
}

function write_sheet_records(sheet: Worksheet, records: readonly TabularRecord[]): void {
  for (let row = 1; row <= records.length; row += 1) {
    for (let column = 1; column <= records[row - 1]!.length; column += 1) {
      write_cell(sheet, row, column, records[row - 1]![column - 1] ?? "");
    }
  }
}
