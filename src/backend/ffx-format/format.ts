import path from "node:path";

import {
  FFX_CSV_FILE_TYPE,
  is_ffx_csv,
  read_ffx_csv,
  write_ffx_csv_for_asset,
} from "./csv";
import { is_csv_v4_bytes, read_csv_v4_bytes } from "./csv-v4";
import { FFX_JSON_FILE_TYPE, is_ffx_json, read_ffx_json, write_ffx_json_for_asset } from "./json";
import { FfxJsonTool } from "./json-tool";
import { is_json_v4_bytes, read_json_v4_bytes } from "./json-v4";
import { FFX_PO_FILE_TYPE, is_po_document, read_po_items, write_ffx_po } from "./po";
import { is_po_v4_bytes, read_po_v4_bytes } from "./po-v4";
import type { FfxFormatPorts } from "./ports";
import {
  FFX_STRINGS_FILE_TYPE,
  is_ffx_strings,
  read_ffx_strings,
  read_ffx_strings_bytes,
  write_ffx_strings,
} from "./strings";
import { group_ffx_items, type FfxGeneratedFilePaths, type FfxItem } from "./types";
import {
  FFX_XLSX_FILE_TYPE,
  read_ffx_xlsx,
  write_ffx_xlsx_for_asset,
} from "./xlsx";
import { is_xlsx_v4_bytes, read_xlsx_v4_bytes } from "./xlsx-v4";

/**
 * Orquestrador dos artefatos FFX Resources: identifica o formato pelo
 * conteúdo/extensão e delega leitura e escrita ao módulo do formato.
 *
 * Formatos: JSON (`json.ts`), CSV (`csv.ts`), XLSX (`xlsx.ts`), Strings
 * (`strings.ts`) e PO (`po.ts`).
 */
export class FFXFormat {
  /** PO 头记录工程目标语言；其余格式的槽位由 FFX 产物决定。 */
  public constructor(
    private readonly target_language: string,
    private readonly ports: FfxFormatPorts,
  ) {}

  /** Detecta o formato e devolve os itens do arquivo. */
  public async read_from_stream(
    content: Uint8Array,
    rel_path: string,
  ): Promise<{ items: FfxItem[]; file_type: string }> {
    const ext = path.extname(rel_path).toLowerCase();
    let cached_text: string | undefined;
    const decode_text = async (): Promise<string> => {
      cached_text ??= await this.ports.decode_text(content);
      return cached_text;
    };

    // Strings: delega pelos bytes (v4 gigante não é decodificado por inteiro).
    if (ext === ".strings") {
      return { items: read_ffx_strings_bytes(content, rel_path), file_type: FFX_STRINGS_FILE_TYPE };
    }

    if (ext === ".po") {
      if (is_po_v4_bytes(content)) {
        return { items: read_po_v4_bytes(content, rel_path), file_type: FFX_PO_FILE_TYPE };
      }
      const text = await decode_text();
      if (!is_po_document(text)) {
        throw new Error(`FFX PO format requires msgid/msgstr entries in file: ${rel_path}`);
      }
      return { items: read_po_items(text, rel_path), file_type: FFX_PO_FILE_TYPE };
    }

    if (ext === ".json") {
      if (is_json_v4_bytes(content)) {
        return { items: read_json_v4_bytes(content, rel_path), file_type: FFX_JSON_FILE_TYPE };
      }
      const text = await decode_text();
      let data: unknown;
      try {
        data = FfxJsonTool.parseStrict(text);
      } catch {
        // JSON inválido ou de outro formato; tenta os próximos.
      }
      if (is_ffx_json(data)) {
        return { items: read_ffx_json(data, rel_path), file_type: FFX_JSON_FILE_TYPE };
      }
    }

    if (ext === ".csv") {
      if (is_csv_v4_bytes(content)) {
        return { items: read_csv_v4_bytes(content, rel_path), file_type: FFX_CSV_FILE_TYPE };
      }
      const text = await decode_text();
      return { items: read_ffx_csv(text, rel_path), file_type: FFX_CSV_FILE_TYPE };
    }

    if (ext === ".xlsx") {
      // XLSX v4 grande usa streaming; arquivos pequenos continuam no caminho
      // ExcelJS completo para preservar estilos e o formato legado.
      const XLSX_STREAM_THRESHOLD = 512 * 1024;
      if (content.byteLength >= XLSX_STREAM_THRESHOLD && (await is_xlsx_v4_bytes(content))) {
        const items = await read_xlsx_v4_bytes(content, rel_path);
        if (items.length > 0) return { items, file_type: FFX_XLSX_FILE_TYPE };
      } else {
        const items = await read_ffx_xlsx(content, rel_path);
        if (items.length > 0) return { items, file_type: FFX_XLSX_FILE_TYPE };
      }
      return { items: [], file_type: "NONE" };
    }

    const text = await decode_text();
    if (is_ffx_csv(text)) {
      return { items: read_ffx_csv(text, rel_path), file_type: FFX_CSV_FILE_TYPE };
    }

    if (is_ffx_strings(text)) {
      return { items: read_ffx_strings(text, rel_path), file_type: FFX_STRINGS_FILE_TYPE };
    }

    return { items: [], file_type: "NONE" };
  }

  /** Agrupa por formato e grava cada arquivo no diretório de tradução. */
  public async write_to_path(
    items: readonly FfxItem[],
    paths: FfxGeneratedFilePaths,
    asset_reader: (path: string) => Uint8Array | null | Promise<Uint8Array | null>,
  ): Promise<void> {
    for (const type of [
      FFX_JSON_FILE_TYPE,
      FFX_CSV_FILE_TYPE,
      FFX_XLSX_FILE_TYPE,
      FFX_STRINGS_FILE_TYPE,
      FFX_PO_FILE_TYPE,
    ] as const) {
      for (const [rel_path, group] of group_ffx_items(items, type)) {
        const original = await asset_reader(rel_path);
        if (original === null) continue;

        switch (type) {
          case FFX_JSON_FILE_TYPE:
            await write_ffx_json_for_asset(
              group,
              rel_path,
              paths.translated_path,
              original,
              this.ports,
            );
            break;
          case FFX_CSV_FILE_TYPE:
            await write_ffx_csv_for_asset(
              group,
              rel_path,
              paths.translated_path,
              original,
              this.ports,
            );
            break;
          case FFX_XLSX_FILE_TYPE:
            await write_ffx_xlsx_for_asset(
              group,
              rel_path,
              paths.translated_path,
              original,
              this.ports,
            );
            break;
          case FFX_STRINGS_FILE_TYPE:
            await write_ffx_strings(
              group,
              rel_path,
              paths.translated_path,
              this.ports,
              {},
              original,
            );
            break;
          case FFX_PO_FILE_TYPE:
            await write_ffx_po(
              group,
              rel_path,
              paths.translated_path,
              this.target_language,
              this.ports,
              original,
            );
            break;
        }
      }
    }
  }
}
