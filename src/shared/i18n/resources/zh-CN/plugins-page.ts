export const zh_cn_plugins_page = {
  title: "格式插件",
  description: "插件在独立进程中运行，只通过受控接口读写文件。启用第三方插件前请确认来源可信。",
  action: {
    enable: "启用",
    disable: "停用",
    reload: "刷新",
    open_folder: "打开插件目录",
  },
  builtin: "内置",
  third_party: "第三方",
  enabled: "已启用",
  disabled: "已停用",
  empty: "插件目录中没有插件。",
  unavailable: "插件宿主不可用，请先运行 build:plugins。",
  diagnostics: "未加载的插件",
  confirm_enable: "启用第三方插件 {NAME}？插件可以在隔离进程中运行代码并访问网络。",
  feedback: {
    enabled: "插件已启用",
    disabled: "插件已停用",
    opened: "已打开插件目录",
  },
} as const;
