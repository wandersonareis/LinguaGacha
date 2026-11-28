# agent-write-preview

宿主无关的 Agent 写入预览与风险累计模块。它把一批旧值/新值汇总成有界预览，并按对话轮次累计真实译文，供审批界面和自动审批策略使用。

## 边界

- 输入：本批 `item_id`、旧/新 `dst`、当前条目事实和工程条目总数。
- 输出：有界预览、完整 `dst` 计数、累计风险与是否需要打断自动审批。
- 不负责：审批偏好、用户决定、工作区事务、项目写入、日志或 UI。

模块不读取数据库、设置或工作区，只使用自身类型；完整变更清单仍由宿主保留。

## 公开 API

| 入口 | 用途 |
|---|---|
| `build_write_preview` | 生成前 10 条样本、文件分布、重复译文和 no-op/空值计数 |
| `accumulate_write_risk` | 按 `round_id` 合并本批计数，返回累计风险与审批要求 |
| `acknowledge_write_risk` | 用户允许后记录已确认的重复译文或项目比例 |
| `clip_write_text` | 预览文本只保留可核对前缀 |

常量：

- `WRITE_RISK_MIN_ITEMS = 100`
- `WRITE_RISK_SAME_DST_RATIO = 0.9`
- `WRITE_RISK_PROJECT_RATIO = 0.1`
- `WRITE_PREVIEW_SAMPLE_LIMIT = 10`
- `WRITE_PREVIEW_TEXT_LIMIT = 240`
- `WRITE_PREVIEW_FILE_LIMIT = 8`

## 不变式

- 风险按轮次隔离，换轮后累计归零。
- 同一重复译文或项目比例确认一次后，同一轮内不重复打断。
- 出现新的主导译文时重新要求确认。
- 预览只截断展示文本，风险计数始终使用完整 `dst`。
- `noop` 与空译文不改变真实变化判断。

## 宿主接入

1. 在工作区预演后读取本批实际条目变化。
2. 调用 `build_write_preview`，把预览放入审批载荷，把风险交给会话累计。
3. 自动模式下只有 `requires_approval` 为真才打断用户。
4. 用户允许且事务提交成功后调用 `acknowledge_write_risk`，失败时不累计。
