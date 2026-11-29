# backup-kit

宿主无关的项目备份模块。它只负责“把完整项目文件变成可保留、可校验、可还原的归档”，
不解释项目结构，也不依赖 LinguaGacha 的业务代码、设置、日志、运行锁或 UI。

## 边界

- 输入：项目文件路径、备份目录、`export_source` 导出函数和平台 IO 端口。
- 输出：`manifest.json` 加 `.lg.zip` 归档；恢复时交还可直接替换的 `.lg`。
- 不负责：关闭数据库、替换项目文件、刷新缓存、创建定时器、读取用户设置。
  这些都由宿主的薄适配层决定。

模块内只允许导入 `node:crypto`、`node:path`、`node:zlib` 和本目录文件。
磁盘访问统一经过 `BackupFileSystem`，方便测试和宿主替换。

## 公开 API

```ts
import { BackupKit } from "../backup-kit";

const kit = new BackupKit({
  source_path: "E:/Games/demo/demo.lg",
  directory: "E:/LinguaGacha/userdata/backups/projects/demo-1a2b3c4d",
  fs: default_native_fs,
  export_source: (source, target) => database.export_snapshot(source, target),
  app_version: () => metadata.read_version_or_default(),
});
```

| 方法 | 用途 |
|---|---|
| `create(options)` | 创建备份；默认按源文件指纹复用已有备份 |
| `create_if_due({ interval_ms, limit })` | 到期且内容变化才创建 `scheduled` 备份 |
| `list()` | 列出备份，manifest 丢失时回退到目录扫描 |
| `describe()` | 返回目录、最新备份和数量 |
| `prune(limit)` | 保留保护项和最新 `limit` 个普通备份；`limit <= 0` 表示不限制 |
| `materialize(file)` | 解出临时 `.lg`，调用方负责 `cleanup` |
| `restore(file, replace)` | 校验摘要后用宿主的 `replace(staged)` 完成替换 |
| `remove(file)` | 删除单个备份并更新 manifest |

`reason`、`task` 对模块是不透明字符串。宿主可定义 `manual`、`scheduled`、
`before-restore` 等语义。

## 不变式

- 归档内只有一个完整 `.lg`；`digest` 是归档内 `.lg` 的 sha256，恢复前校验。
- `source_fingerprint` 由源文件和 `-wal`/`-shm` 副文件的大小与 mtime 组成，
  避免只写 WAL 时漏备份。
- 写入顺序：导出临时 `.lg` → 压缩临时归档 → 替换目标文件 → 更新 manifest。
  任一步失败都会清理临时文件；manifest 写入失败不影响已落盘归档。
- `protected` 和 `anchor` 不参与数量裁剪。
- 备份目录和文件名都由宿主解析；模块只接受目录内的直接文件名，
  拒绝 `..`、隐藏文件和非 `.lg`/`.lg.zip` 名称。

## 宿主适配建议

适配层只做四件事：

1. 把项目数据库的 `VACUUM INTO` 导出接到 `export_source`。
2. 用应用路径服务算出每个项目的备份目录。
3. 在恢复前调用 `create({ reason: "before-restore", protected: true })`。
4. 在 `restore` 的 `replace` 中关闭连接、替换文件、重新打开项目并刷新缓存。

这样上层的项目生命周期、多工程缓存、数据库实现或 Agent 架构变化时，
备份模块通常不需要跟着改。
