/** FFX 模块只认识这个最小条目形状；宿主负责映射到自己的 Item。 */
export type FfxItem = {
  id?: number;
  src: string;
  dst: string;
  name_src: string | null;
  name_dst: string | null;
  extra_field: unknown;
  tag: string;
  row: number;
  file_type: string;
  file_path: string;
  status: string;
  skip_internal_filter: boolean;
};

/** 与宿主 create_item 的默认值保持一致，避免解析结果缺字段。 */
export function create_ffx_item(payload: Partial<FfxItem> = {}): FfxItem {
  return {
    ...(payload.id === undefined ? {} : { id: payload.id }),
    src: String(payload.src ?? ""),
    dst: String(payload.dst ?? ""),
    name_src: typeof payload.name_src === "string" ? payload.name_src : null,
    name_dst: typeof payload.name_dst === "string" ? payload.name_dst : null,
    extra_field: payload.extra_field ?? {},
    tag: String(payload.tag ?? ""),
    row: Number.isInteger(payload.row) ? (payload.row as number) : 0,
    file_type: String(payload.file_type ?? "NONE"),
    status: String(payload.status ?? "NONE"),
    file_path: String(payload.file_path ?? ""),
    skip_internal_filter: payload.skip_internal_filter === true,
  };
}

/** 译文目录由宿主决定，模块只写入相对路径。 */
export type FfxGeneratedFilePaths = Readonly<{
  translated_path: string;
  bilingual_path: string;
}>;

/** 按原始文件路径分组，写回时每个物理文件独立处理。 */
export function group_ffx_items(
  items: readonly FfxItem[],
  file_type: string,
): Map<string, FfxItem[]> {
  const group = new Map<string, FfxItem[]>();
  for (const item of items.filter((candidate) => candidate.file_type === file_type)) {
    const bucket = group.get(item.file_path) ?? [];
    bucket.push(item);
    group.set(item.file_path, bucket);
  }
  return group;
}

/** 与宿主生成规则一致：只有 PROCESSED 的结果参与覆盖。 */
export function read_ffx_translation(
  item: Readonly<Pick<FfxItem, "status" | "dst">>,
): string | undefined {
  return item.status === "PROCESSED" ? item.dst : undefined;
}
