import path from "node:path";

import {
  FFX_CSV_FILE_TYPE,
  FFX_JSON_FILE_TYPE,
  FFX_PO_FILE_TYPE,
  FFX_STRINGS_FILE_TYPE,
  FFX_XLSX_FILE_TYPE,
  FfxJsonTool,
  create_ffx_item,
  is_ffx_csv,
  is_ffx_json,
  is_ffx_strings,
  is_po_document,
  read_ffx_xlsx,
  render_ffx_csv,
  render_ffx_json,
  render_ffx_strings,
  render_ffx_xlsx,
  render_po,
  type FfxItem,
} from "../../backend/ffx-format";
import { FFXFormat } from "../../backend/ffx-format/format";

/** 插件协议的最小形状；插件不导入宿主实现，保持沙箱可独立执行。 */
type PluginItem = {
  src: string;
  dst?: string;
  name_src?: string | null;
  name_dst?: string | null;
  extra_field?: unknown;
  tag?: string;
  row: number;
  file_type?: string;
  status?: string;
};
type PluginContext = Readonly<{ target_language: string }>;
type ReadInput = Readonly<{ rel_path: string; content: Uint8Array }>;
type WriteInput = Readonly<{
  rel_path: string;
  items: readonly PluginItem[];
  asset: Uint8Array;
}>;

const ports = {
  decode_text: async (content: Uint8Array) => new TextDecoder("utf-8").decode(content),
  write_text: async () => undefined,
  write_binary: async () => undefined,
};

function extension(rel_path: string): string {
  return path.extname(rel_path).toLowerCase();
}

function text_of(content: Uint8Array): string {
  const text = new TextDecoder("utf-8").decode(content);
  return text.startsWith("\uFEFF") ? text.slice(1) : text;
}

/** 内容识别只回答是否由 FFX 处理，不产生条目。 */
export async function detect(input: ReadInput): Promise<boolean> {
  const ext = extension(input.rel_path);
  if (ext === ".po") return is_po_document(text_of(input.content));
  if (ext === ".csv") return is_ffx_csv(text_of(input.content));
  if (ext === ".strings") return is_ffx_strings(text_of(input.content));
  if (ext === ".json") {
    try {
      return is_ffx_json(FfxJsonTool.parseStrict(text_of(input.content)));
    } catch {
      return false;
    }
  }
  if (ext === ".xlsx") {
    try {
      return (await read_ffx_xlsx(input.content, input.rel_path)).length > 0;
    } catch {
      return false;
    }
  }
  return false;
}

/** 解析完整文件并只返回公开条目字段。 */
export async function read(
  input: ReadInput,
  context: PluginContext,
): Promise<{ file_type: string; items: PluginItem[] }> {
  const format = new FFXFormat(context.target_language, ports);
  const result = await format.read_from_stream(input.content, input.rel_path);
  return {
    file_type: result.file_type,
    items: result.items.map((item) => ({
      src: item.src,
      dst: item.dst,
      name_src: item.name_src,
      name_dst: item.name_dst,
      extra_field: item.extra_field,
      tag: item.tag,
      row: item.row,
      file_type: item.file_type,
      status: item.status,
    })),
  };
}

/** 写回只返回字节，落盘与路径约束由宿主负责。 */
export async function write(
  input: WriteInput,
  context: PluginContext,
): Promise<{ translated?: string | Uint8Array }> {
  const items = input.items.map(to_ffx_item);
  const file_type = input.items[0]?.file_type ?? "";
  switch (file_type) {
    case FFX_JSON_FILE_TYPE:
      return { translated: render_ffx_json(items, text_of(input.asset)) };
    case FFX_CSV_FILE_TYPE:
      return { translated: render_ffx_csv(items, text_of(input.asset)) };
    case FFX_XLSX_FILE_TYPE:
      return { translated: await render_ffx_xlsx(items, input.asset) };
    case FFX_STRINGS_FILE_TYPE:
      return { translated: render_ffx_strings(items, input.rel_path) };
    case FFX_PO_FILE_TYPE:
      return { translated: render_po(items, context.target_language) };
    default:
      throw new Error(`FF Series plugin does not support file type: ${file_type}`);
  }
}

function to_ffx_item(item: PluginItem): FfxItem {
  return create_ffx_item({
    src: item.src,
    dst: item.dst ?? "",
    name_src: item.name_src ?? null,
    name_dst: item.name_dst ?? null,
    extra_field: item.extra_field ?? {},
    tag: item.tag ?? "",
    row: item.row,
    file_type: item.file_type ?? "NONE",
    status: item.status ?? "NONE",
  });
}
