import { describe, expect, it } from "vitest";

import { build_write_preview } from "./preview";
import {
  WRITE_PREVIEW_SAMPLE_LIMIT,
  WRITE_PREVIEW_TEXT_LIMIT,
  type WritePreviewCurrentItem,
  type WritePreviewItemChange,
} from "./types";

function change(item_id: number, before: string, after: string): WritePreviewItemChange {
  return { item_id, current: { dst: before }, next: { dst: after } };
}

function current(item_id: number, file_path: string): WritePreviewCurrentItem {
  return { item_id, src: `source ${item_id}`, file_path };
}

describe("build_write_preview", () => {
  it("resume o valor repetido, os arquivos e uma amostra limitada", () => {
    const changes = Array.from({ length: 12 }, (_, index) =>
      change(index + 1, `old ${index + 1}`, "Same text"),
    );
    const current_items = changes.map((row) =>
      current(row.item_id, row.item_id <= 4 ? "a.po" : "b.po"),
    );

    const { preview, risk } = build_write_preview({
      changes,
      current_items,
      project_item_count: 200,
    });

    expect(preview.total).toBe(12);
    expect(preview.file_total).toBe(2);
    expect(preview.files).toEqual([
      { path: "b.po", count: 8 },
      { path: "a.po", count: 4 },
    ]);
    expect(preview.distinct_dst).toBe(1);
    expect(preview.top_dst).toEqual({ text: "Same text", count: 12 });
    expect(preview.sample).toHaveLength(WRITE_PREVIEW_SAMPLE_LIMIT);
    expect(preview.sample[0]).toEqual({
      item_id: 1,
      file_path: "a.po",
      src: "source 1",
      before: "old 1",
      after: "Same text",
    });
    expect(preview.truncated).toBe(true);
    expect(preview.cumulative).toBeNull();
    expect(risk).toEqual({
      total: 12,
      dst_counts: [{ text: "Same text", count: 12 }],
      project_item_count: 200,
    });
  });

  it("conta no-op, vazio e distingue os valores alterados", () => {
    const changes = [
      change(1, "same", "same"),
      change(2, "old", ""),
      change(3, "old", "new-a"),
      change(4, "old", "new-b"),
    ];
    const { preview } = build_write_preview({
      changes,
      current_items: changes.map((row) => current(row.item_id, "file.txt")),
      project_item_count: 10,
    });

    expect(preview.noop).toBe(1);
    expect(preview.empty).toBe(1);
    expect(preview.distinct_dst).toBe(4);
    expect(preview.top_dst).toEqual({ text: "", count: 1 });
    expect(preview.truncated).toBe(false);
  });

  it("trunca textos longos sem alterar o valor completo do risco", () => {
    const long = "x".repeat(WRITE_PREVIEW_TEXT_LIMIT + 10);
    const { preview, risk } = build_write_preview({
      changes: [change(1, "old", long)],
      current_items: [current(1, "a.po")],
      project_item_count: 10,
    });

    expect(preview.sample[0]?.after).toHaveLength(WRITE_PREVIEW_TEXT_LIMIT);
    expect(preview.sample[0]?.after.endsWith("…")).toBe(true);
    expect(risk.dst_counts[0]).toEqual({ text: long, count: 1 });
  });
});
