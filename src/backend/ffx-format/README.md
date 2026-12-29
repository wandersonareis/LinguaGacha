# ffx-format

宿主无关的 FFX Resources 文本格式模块。支持 JSON、CSV、XLSX、Strings 和 PO 的
v1-v4，负责识别、读取和写回，不依赖 LinguaGacha 的工程、数据库、日志或设置。
JSON 按 `metadata.format_version` 检测版本，CSV/XLSX 按 header 的列名和顺序检测
版本，Strings 按块 header 检测版本，PO 按 `X-Format-Version` 检测版本；v1、v2、
v3 与 v4 都可读可写。

## 边界

- 输入：文件字节、工程内相对路径、宿主提供的文本解码与写文件端口。
- 输出：模块自己的 `FfxItem`；宿主负责映射成工程条目。
- 不负责：来源发现、运行门禁、缓存刷新、目标语言选择、导出调度。

模块内只导入 `node:path`、`exceljs` 和本目录文件。磁盘写入和非 UTF-8 解码
统一经过 `FfxFormatPorts`，便于测试和宿主替换。

## 公开 API

```ts
import { FFXFormat } from "../ffx-format";

const format = new FFXFormat(target_language, {
  decode_text: decode_text_content,
  write_text: (file, content) => native_fs.write_file(file, content),
  write_binary: (file, content) => native_fs.write_file(file, content),
});

const parsed = await format.read_from_stream(content, "resources.json");
await format.write_to_path(items, paths, asset_reader);
```

| 入口 | 用途 |
|---|---|
| `FFXFormat.read_from_stream` | 按扩展名/内容识别并返回 `{ items, file_type }` |
| `FFXFormat.write_to_path` | 按文件类型分组写回译文目录 |
| `read_ffx_json` / `write_ffx_json` | JSON（metadata/rows，v1-v4）；v4 大文件走 `read_json_v4_bytes` / `render_ffx_json_for_asset` |
| `read_ffx_csv` / `write_ffx_csv` | CSV（v1-v3 的 8/10/11 列，v4 的 key/text/divergent）；v4 大文件走 `read_csv_v4_bytes` / `render_ffx_csv_for_asset` |
| `read_ffx_xlsx` / `write_ffx_xlsx` | XLSX（同 CSV 的列布局）；v4 大文件走 `read_xlsx_v4_bytes` / `render_xlsx_v4_bytes` |
| `read_ffx_strings` / `write_ffx_strings` | Strings v1-v4；v4 读取为紧凑条目（`read_ffx_strings_bytes`），写回可带原资产做行级合并（`render_ffx_strings_for_asset`） |
| `read_po_items` / `write_ffx_po` | gettext PO v1-v4，保留注释、上下文和语言参考；v4 大文件走 `read_po_v4_bytes` / `render_po_for_asset` |

识别规则：

- `.po` 必须包含 gettext `msgid`/`msgstr`。
- `.json` 必须包含 `metadata`/`rows` 结构，否则交给宿主其它 JSON 处理；v2/v3/v4
  必须声明 `format_version`、`source_lang` 和 `target_lang`，未知版本或混合版本会拒绝；
  v4 的 row `key` 非空时必须是 gtk1（空值允许）。
- `.csv` 和 `.strings` 由扩展名进入；`.xlsx` 由表头确认。CSV/XLSX 接受 v1 的 8/10 列、
  v2 的 10 列、v3 的 11 列和 v4 的 `key,text,divergent`；v1 的 8 列没有目标字段，
  写入时升级为 v1 的 10 列，其余保留原 header/版本。
- 已保存的 `FFX_*` 身份优先于内容推断。

## 不变式

- v2-v4 的源/目标语言来自产物声明；v1 使用历史默认 `us`/`br`，PO 保留声明的语言对。
- `target_language` 只影响 PO 的显示头，不改变其它格式的槽位。
- 译文写回只接受 `PROCESSED` 状态；其余状态保留原资产。
- 哈希在产物中带 `$` 前缀，在 `extra_field` 中保存纯十六进制；新目标文本使用 XXH64。
- JSON/CSV/XLSX 只改写原文对应字段或目标语言行，保留未知列、样式、注释和结构。
- 源文本为空不会中止整个文件；缺少声明的 source 语言行时该 row 直接跳过，绝不把参考语言或目标译文当源文（FFX 的 source 恒为 `us`，FF13 以产物声明为准）。
- v3 保留 legacy SourceKey（JSON `key`、tabular `row_key`、Strings `k=`、PO `key`）；
  v4 校验并保留 gtk1，新增目标行/行语言键从源键按 locale 派生，目标哈希继承源哈希。
- v4 的超大导出（Strings/JSON/CSV/XLSX/PO）在宿主内走紧凑条目 + 原资产合并：
  - Strings：`ffx_compact`/`ffx_block`（和可选 `ffx_name`），写回按块保留其余行、顺序、重复 header 与引用；
  - JSON：`ffx_json_entry`/`ffx_json_row`，写回只插入/替换 row 的 `target`；
  - CSV/XLSX（tabular）：`ffx_tabular_group`，写回保留重复语言行并更新/追加目标行；
  - PO：`ffx_po_block`，写回保留注释、refs 和上下文，只更新 `msgstr` 与头部语言。
  紧凑条目另带可见性字段 `ffx_row_key`（源行 gtk1）与 `ffx_translations`（该 row 各语言
  文字与哈希），仅用于 raw-data 查看原文来源，写回仍按原资产合并。
- Strings 的每个块独立选择 v1-v4；未知版本直接拒绝。

## 宿主接入

薄适配层只做四件事：

1. 把 FFX 类型加入工程的条目类型集合。
2. 把 `.csv`/`.strings`/`.po` 加入来源发现扩展名，`.json`/`.xlsx` 保持内容识别。
3. 在文件格式门面中先尝试 FFX，再回退到普通 JSON/XLSX。
4. 在导出调度中调用 `write_to_path`，并把 `asset_reader` 与目标语言传入。

这样文件格式门面、来源发现或导出调度调整时，FFX 模块通常不需要跟着改。
