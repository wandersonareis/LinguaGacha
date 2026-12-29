import { FfxJsonTool } from "./json-tool";

/** Texto de um idioma no extra_field dos formatos JSON/CSV/XLSX. */
export type FfxTranslation = {
  text: string;
  hash: string;
  divergent?: boolean;
  source?: string;
  target?: string;
};

/** Campos compartilhados do extra_field dos formatos JSON/CSV/XLSX. */
export type FfxExtra = {
  ffx_key?: string;
  ffx_id?: string;
  ffx_name?: string;
  ffx_row_key?: string;
  ffx_hash?: string;
  ffx_divergent?: boolean;
  ffx_metadata?: Record<string, unknown>;
  ffx_format_version?: 1 | 2 | 3 | 4;
  ffx_source_lang?: string;
  ffx_target_lang?: string;
  ffx_translations?: Record<string, FfxTranslation | undefined>;
  ffx_line_keys?: Record<string, string>;
  ffx_json_entry?: number;
  ffx_json_row?: number;
  ffx_tabular_group?: number;
  ffx_po_block?: number;
  ffx_character?: string;
  ffx_kind?: string;
  ffx_original?: Record<string, string>;
  ffx_missingInOriginal?: boolean;
  ffx_missingInTranslated?: boolean;
};

/** Lê o extra_field do item; ausência de valor vira objeto vazio. */
export function read_ffx_extra(value: unknown): FfxExtra {
  if (typeof value !== "string" || value === "") return {};
  return FfxJsonTool.parseStrict(value) as FfxExtra;
}

/** Garante o prefixo `$` do hash no artefato. */
export function add_hash_prefix(hash: string): string {
  if (hash === "") return "";
  return hash.startsWith("$") ? hash : `$${hash}`;
}

/** Remove o prefixo `$` sem alterar o restante do valor. */
export function strip_hash_prefix(hash: string): string {
  return hash.startsWith("$") ? hash.slice(1) : hash;
}
