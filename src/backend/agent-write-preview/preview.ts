import {
  WRITE_PREVIEW_FILE_LIMIT,
  WRITE_PREVIEW_SAMPLE_LIMIT,
  WRITE_PREVIEW_TEXT_LIMIT,
  type WritePreview,
  type WritePreviewCurrentItem,
  type WritePreviewItemChange,
  type WritePreviewSample,
  type WriteRisk,
} from "./types";

/** 文本只保留可核对的前缀；完整译文仍由工作区事务写入。 */
export function clip_write_text(text: string): string {
  return text.length <= WRITE_PREVIEW_TEXT_LIMIT
    ? text
    : `${text.slice(0, WRITE_PREVIEW_TEXT_LIMIT - 1)}…`;
}

/** 汇总候选写入的旧值/新值、重复译文和文件分布，供授权前核对。 */
export function build_write_preview(args: {
  changes: readonly WritePreviewItemChange[];
  current_items: readonly WritePreviewCurrentItem[];
  project_item_count: number;
}): { preview: WritePreview; risk: WriteRisk } {
  const current_by_id = new Map<string, WritePreviewCurrentItem>();
  for (const item of args.current_items) {
    const id = item.item_id ?? item.id;
    if (id !== undefined && id !== null) current_by_id.set(String(id), item);
  }

  const dst_counts = new Map<string, number>();
  const file_counts = new Map<string, number>();
  let noop = 0;
  let empty = 0;
  for (const change of args.changes) {
    const before = change.current.dst ?? "";
    const after = change.next.dst ?? "";
    dst_counts.set(after, (dst_counts.get(after) ?? 0) + 1);
    if (before === after) noop += 1;
    if (after.trim() === "") empty += 1;
    const current = current_by_id.get(String(change.item_id));
    const file_path = current?.file_path ?? "";
    if (file_path !== "") file_counts.set(file_path, (file_counts.get(file_path) ?? 0) + 1);
  }

  const top = [...dst_counts.entries()].sort(
    ([aText, aCount], [bText, bCount]) => bCount - aCount || aText.localeCompare(bText),
  )[0];
  const top_dst = top === undefined ? null : { text: clip_write_text(top[0]), count: top[1] };
  const top_text = top?.[0] ?? null;

  const ordered =
    top_text === null
      ? args.changes
      : [...args.changes].sort((a, b) => {
          const a_top = (a.next.dst ?? "") === top_text ? 0 : 1;
          const b_top = (b.next.dst ?? "") === top_text ? 0 : 1;
          return a_top - b_top || a.item_id - b.item_id;
        });
  const sample: WritePreviewSample[] = ordered
    .slice(0, WRITE_PREVIEW_SAMPLE_LIMIT)
    .map((change) => {
      const current = current_by_id.get(String(change.item_id));
      return {
        item_id: change.item_id,
        file_path: current?.file_path ?? "",
        src: clip_write_text(current?.src ?? ""),
        before: clip_write_text(change.current.dst ?? ""),
        after: clip_write_text(change.next.dst ?? ""),
      };
    });

  const files = [...file_counts.entries()]
    .sort(([aPath, aCount], [bPath, bCount]) => bCount - aCount || aPath.localeCompare(bPath))
    .slice(0, WRITE_PREVIEW_FILE_LIMIT)
    .map(([path, count]) => ({ path, count }));

  return {
    preview: {
      total: args.changes.length,
      file_total: file_counts.size,
      files,
      distinct_dst: dst_counts.size,
      top_dst,
      sample,
      noop,
      empty,
      truncated: args.changes.length > sample.length,
      cumulative: null,
    },
    risk: {
      total: args.changes.length,
      dst_counts: [...dst_counts.entries()].map(([text, count]) => ({ text, count })),
      project_item_count: args.project_item_count,
    },
  };
}
