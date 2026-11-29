/** 审批展示的样本上限；完整变更清单留在工作区，不进入事件载荷。 */
export const WRITE_PREVIEW_SAMPLE_LIMIT = 10;
/** 单条预览文本上限，避免把整段译文复制进审批事件。 */
export const WRITE_PREVIEW_TEXT_LIMIT = 240;
/** 预览中列出的受影响文件上限。 */
export const WRITE_PREVIEW_FILE_LIMIT = 8;

/** 单批与累计共用的风险阈值：100 条起、同一译文 90% 或覆盖项目 10%。 */
export const WRITE_RISK_MIN_ITEMS = 100;
export const WRITE_RISK_SAME_DST_RATIO = 0.9;
export const WRITE_RISK_PROJECT_RATIO = 0.1;

/** 模块只需知道本次写入的旧值/新值和当前条目的事实。 */
export type WritePreviewItemChange = Readonly<{
  item_id: number;
  current: Readonly<{ dst?: string }>;
  next: Readonly<{ dst?: string }>;
}>;

export type WritePreviewCurrentItem = Readonly<{
  item_id?: number;
  id?: number;
  file_path?: string;
  src?: string;
}>;

export type WritePreviewSample = Readonly<{
  item_id: number;
  file_path: string;
  src: string;
  before: string;
  after: string;
}>;

export type WriteRiskCumulative = Readonly<{
  total: number;
  same_dst: number;
  top_dst: Readonly<{ text: string; count: number }> | null;
  risky: boolean;
}>;

/** 写入授权前的有界预览；累计值由风险模块补充。 */
export type WritePreview = Readonly<{
  total: number;
  file_total: number;
  files: { path: string; count: number }[];
  distinct_dst: number;
  top_dst: Readonly<{ text: string; count: number }> | null;
  sample: WritePreviewSample[];
  noop: number;
  empty: number;
  truncated: boolean;
  cumulative: WriteRiskCumulative | null;
}>;

/** 工作区在授权前给出的完整风险计数，供会话累计。 */
export type WriteRisk = Readonly<{
  total: number;
  dst_counts: ReadonlyArray<Readonly<{ text: string; count: number }>>;
  project_item_count: number;
}>;

/** 一轮对话内已批准写入的累计风险；按 roundId 隔离。 */
export type WriteRiskState = Readonly<{
  round_id: string;
  total: number;
  dst_counts: ReadonlyMap<string, number>;
  project_item_count: number;
  acknowledged_text: string | null;
  acknowledged_project: boolean;
}>;

export type WriteRiskResult = Readonly<{
  state: WriteRiskState;
  cumulative: WriteRiskCumulative;
  requires_approval: boolean;
  same_risky: boolean;
  project_risky: boolean;
}>;
