export const zh_cn_backups_page = {
  title: "工程备份",
  description: "备份保存在工程文件之外，恢复时替换完整 .lg。恢复前会自动创建安全备份。",
  fields: {
    directory: "备份目录",
    count: "备份数量",
    empty: "还没有备份。",
    busy: "当前任务结束后才能恢复备份。",
    protected: "保护",
    anchor: "锚点",
  },
  action: {
    create: "立即备份",
    restore: "恢复",
  },
  reason: {
    manual: "手动",
    scheduled: "定时",
    before_restore: "恢复前",
    before_project_migration: "升级前",
    before_batch_translation: "批量翻译前",
    before_agent_apply: "Agent 写入前",
    unknown: "未知来源",
  },
  confirm: {
    restore_description: "用 {FILE} 替换当前工程？当前内容会被覆盖，恢复前会先创建安全备份。",
  },
  feedback: {
    created: "备份已创建",
    not_created: "备份功能已关闭，未创建备份。",
    restoring: "正在恢复工程…",
    restored: "工程已恢复并重新打开",
  },
} as const;
