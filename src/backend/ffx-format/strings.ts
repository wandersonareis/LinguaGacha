import type { FfxFormatPorts } from "./ports";
import type { StringsMetadata, StringsWriteBlock, StringsWriteRow } from "./strings-common";
import { read_strings_extra, scan_strings_blocks } from "./strings-common";
import { read_strings_v1_block, render_strings_v1 } from "./strings-v1";
import {
  read_strings_v2_block,
  render_strings_v2,
  render_strings_v3,
  render_strings_v4,
} from "./strings-v2";
import { is_compact_v4_extra, merge_strings_v4, read_strings_v4 } from "./strings-v4";
import { read_ffx_translation, type FfxItem } from "./types";

export { FFX_STRINGS_FILE_TYPE, is_ffx_strings } from "./strings-common";

/**
 * Desligue para parar de aceitar e serializar artefatos v1. O v4 é o formato
 * atual do ff-resources; com o v1 desligado, um artefato legado precisa ser
 * re-exportado pelo jogo antes de entrar no projeto.
 */
export const STRINGS_V1_ENABLED = true;

export type StringsFormatOptions = {
  allow_v1?: boolean;
};

/** Maior versão conhecida; versões futuras falham em vez de parsear errado. */
const STRINGS_MAX_VERSION = 4;

/** Versão do bloco: header sem `version` é v1 (compatibilidade). */
function strings_version(metadata: StringsMetadata): number {
  const version = metadata.version ?? 1;
  if (version < 1 || version > STRINGS_MAX_VERSION) {
    throw new Error(
      `FFX Strings: versão de formato ${version} não suportada (máximo ${STRINGS_MAX_VERSION})`,
    );
  }
  return version;
}

function first_header_version(text: string): number | undefined {
  let from = 0;
  while (from < text.length) {
    let end = text.indexOf("\n", from);
    if (end < 0) end = text.length;
    const line = text.slice(from, end).trim();
    if (line !== "") {
      if (!line.startsWith("/*key=")) return undefined;
      const version = /\bversion=(\d+)/u.exec(line)?.[1];
      return version === undefined ? undefined : Number.parseInt(version, 10);
    }
    from = end + 1;
  }
  return undefined;
}

function first_header_version_bytes(content: Uint8Array): number | undefined {
  const decoder = new TextDecoder("utf-8");
  let from = 0;
  while (from < content.length) {
    const lf = content.indexOf(0x0a, from);
    const end = lf < 0 ? content.length : lf;
    let text = decoder.decode(content.subarray(from, end)).trim();
    if (text !== "") {
      if (text.startsWith("\uFEFF")) text = text.slice(1).trim();
      if (text !== "") {
        if (!text.startsWith("/*key=")) return undefined;
        const version = /\bversion=(\d+)/u.exec(text)?.[1];
        return version === undefined ? undefined : Number.parseInt(version, 10);
      }
    }
    if (lf < 0) break;
    from = lf + 1;
  }
  return undefined;
}

/**
 * Lê o arquivo inteiro. A versão é escolhida por bloco (header): com
 * `version` no header, vale o valor declarado; sem ele, v1. Blocos v4 usam o
 * leitor compacto em bytes; v1-v3 continuam pelo caminho textual.
 */
export function read_ffx_strings(
  text: string,
  rel_path: string,
  options: StringsFormatOptions = {},
): FfxItem[] {
  if (first_header_version(text) === 4) {
    return read_strings_v4(new TextEncoder().encode(text), rel_path);
  }
  const allowV1 = options.allow_v1 ?? STRINGS_V1_ENABLED;
  const items: FfxItem[] = [];

  for (const block of scan_strings_blocks(text)) {
    if (strings_version(block.metadata) >= 2) {
      items.push(...read_strings_v2_block(block, rel_path));
      continue;
    }
    if (!allowV1) {
      throw new Error(
        `FFX Strings: bloco v1 desativado em ${rel_path}; re-exporte no formato atual`,
      );
    }
    items.push(...read_strings_v1_block(block, rel_path));
  }

  return items;
}

/** Lê Strings direto dos bytes para evitar decodificar arquivos v4 gigantes. */
export function read_ffx_strings_bytes(
  content: Uint8Array,
  rel_path: string,
  options: StringsFormatOptions = {},
): FfxItem[] {
  if (first_header_version_bytes(content) === 4) {
    return read_strings_v4(content, rel_path);
  }
  const text = new TextDecoder("utf-8").decode(content);
  return read_ffx_strings(text, rel_path, options);
}

/** Escreve o arquivo, preservando a versão de cada bloco. */
export function render_ffx_strings(
  items: readonly FfxItem[],
  rel_path: string,
  options: StringsFormatOptions = {},
): string {
  const allowV1 = options.allow_v1 ?? STRINGS_V1_ENABLED;
  const groups = new Map<string, { metadata: StringsMetadata; rows: StringsWriteRow[] }>();

  for (const item of items) {
    const extra = read_strings_extra(item.extra_field);
    const metadata = extra.ffx_metadata ?? {};
    const key = metadata.key ?? extra.ffx_key ?? item.tag ?? rel_path;
    let group = groups.get(key);
    if (group === undefined) {
      group = { metadata, rows: [] };
      groups.set(key, group);
    }
    group.rows.push({
      id: item.tag !== "" ? item.tag : key,
      name: extra.ffx_name ?? "",
      index: item.row,
      src: item.src,
      extra,
      translation: read_ffx_translation(item),
    });
  }

  const lines: string[] = [];
  for (const [key, group] of groups) {
    const version = strings_version(group.metadata);
    if (version < 2 && !allowV1) {
      throw new Error(`FFX Strings: escrita v1 desativada em ${rel_path}`);
    }
    // SortRows do ff-resources ordena por Index de forma estável.
    const rows = [...group.rows].sort((left, right) => left.index - right.index);
    const block: StringsWriteBlock = { key, metadata: group.metadata, rows };
    switch (version) {
      case 1:
        lines.push(...render_strings_v1(block));
        break;
      case 2:
        lines.push(...render_strings_v2(block));
        break;
      case 3:
        lines.push(...render_strings_v3(block));
        break;
      default:
        lines.push(...render_strings_v4(block));
        break;
    }
  }

  return lines.join("\n");
}

/**
 * Renderiza Strings usando o asset original quando disponível. Itens v4
 * compactos fazem merge em bytes com o asset; formatos legados/renderizam
 * pelo caminho textual completo.
 */
export function render_ffx_strings_for_asset(
  original: Uint8Array | string,
  items: readonly FfxItem[],
  rel_path: string,
  options: StringsFormatOptions = {},
): Uint8Array | string {
  let compact_count = 0;
  for (const item of items) {
    if (is_compact_v4_extra(read_strings_extra(item.extra_field))) compact_count += 1;
  }
  if (compact_count > 0) {
    if (compact_count !== items.length) {
      throw new Error(`FFX Strings v4: itens compactos e legados misturados em ${rel_path}`);
    }
    const asset =
      typeof original === "string" ? new TextEncoder().encode(original) : original;
    return merge_strings_v4(asset, items, rel_path);
  }
  return render_ffx_strings(items, rel_path, options);
}

/** Grava o arquivo Strings no diretório de tradução; o plugin usa render_ffx_strings_for_asset. */
export async function write_ffx_strings(
  items: readonly FfxItem[],
  rel_path: string,
  translated_path: string,
  ports: FfxFormatPorts,
  options: StringsFormatOptions = {},
  original?: Uint8Array | string,
): Promise<void> {
  if (original !== undefined) {
    const output = render_ffx_strings_for_asset(original, items, rel_path, options);
    if (typeof output === "string") {
      await ports.write_text(`${translated_path}/${rel_path}`, output);
    } else {
      await ports.write_binary(`${translated_path}/${rel_path}`, output);
    }
    return;
  }
  await ports.write_text(
    `${translated_path}/${rel_path}`,
    render_ffx_strings(items, rel_path, options),
  );
}
