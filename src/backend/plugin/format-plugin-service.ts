import path from "node:path";

import { is_json_record } from "../../domain/json";
import { ITEM_FILE_TYPES } from "../../domain/item";
import { default_native_fs, type NativeFs } from "../../native/native-fs";
import { AppError, read_error_message } from "../../shared/error";
import { discover_plugins, type DiscoveredPlugin } from "./manifest";
import type { PluginSupervisorOptions } from "./supervisor";
import { PluginSupervisor } from "./supervisor";

export type FormatPluginDiagnostic = Readonly<{ directory: string; message: string }>;

export type FormatPluginServiceOptions = Readonly<{
  plugins_roots: readonly string[]; // 内置插件根在前，用户插件根在后。
  state_path: string; // 启停状态文件，聚合在 userdata 下。
  host_entry: string; // 已构建的插件宿主入口。
  node_executable: string;
  node_arguments?: readonly string[];
  node_env?: Readonly<Record<string, string>>;
  hardening?: boolean; // 启用 Node 权限模型与堆上限。
  native_fs?: NativeFs;
  log?: (line: string) => void;
  reserved_extensions?: readonly string[]; // 内置格式独占的扩展名。
}>;

/**
 * 插件目录只在这里解释：发现、启停、宿主生命周期与目录合并都收口于本服务。
 * 宿主进程按插件与目标语言懒启动，关闭业务根时统一释放。
 */
export class FormatPluginService {
  private readonly native_fs: NativeFs;
  private plugins: readonly DiscoveredPlugin[];
  private diagnostics: readonly FormatPluginDiagnostic[];
  private readonly disabled: Set<string>;
  private readonly supervisors = new Map<string, PluginSupervisor>();
  private readonly retiring = new Set<Promise<void>>(); // 等待在途调用结束后释放的宿主。
  private pending: Promise<unknown> = Promise.resolve(); // 目录重读与启停共用顺序。

  public constructor(private readonly options: FormatPluginServiceOptions) {
    this.native_fs = options.native_fs ?? default_native_fs;
    const registry = this.build_registry();
    this.plugins = registry.plugins;
    this.diagnostics = registry.diagnostics;
    this.disabled = this.read_disabled();
  }

  /** 生效目录只包含已启用插件；扩展名独占者参与来源发现。 */
  public known_extensions(): readonly string[] {
    return [...new Set(this.enabled_plugins().flatMap((plugin) => plugin.manifest.extensions))];
  }

  public extension_formats(): ReadonlyMap<string, string> {
    const formats = new Map<string, string>();
    for (const plugin of this.enabled_plugins()) {
      if (plugin.manifest.detection === "content") continue;
      for (const extension of plugin.manifest.extensions) {
        formats.set(extension, plugin.manifest.file_types[0]!);
      }
    }
    return formats;
  }

  public list(): {
    plugins: ReadonlyArray<{
      id: string;
      name: string;
      description: string;
      version: string;
      api_version: number;
      extensions: readonly string[];
      file_types: readonly string[];
      detection: "extension" | "content";
      enabled: boolean;
      builtin: boolean;
    }>;
    diagnostics: readonly FormatPluginDiagnostic[];
  } {
    const builtin_root = this.options.plugins_roots[0];
    return {
      plugins: this.plugins.map((plugin) => ({
        id: plugin.manifest.id,
        name: plugin.manifest.name,
        description: plugin.manifest.description ?? "",
        version: plugin.manifest.version,
        api_version: plugin.manifest.api_version,
        extensions: plugin.manifest.extensions,
        file_types: plugin.manifest.file_types,
        detection: plugin.manifest.detection ?? "extension",
        enabled: !this.disabled.has(plugin.manifest.id),
        builtin: builtin_root !== undefined && is_inside(builtin_root, plugin.directory),
      })),
      diagnostics: this.diagnostics,
    };
  }

  /** 持久化条目的格式身份决定写回处理器。 */
  public plugin_for_file_type(file_type: string): DiscoveredPlugin | undefined {
    return this.enabled_plugins().find((plugin) => plugin.manifest.file_types.includes(file_type));
  }

  /** 独占扩展名的插件直接参与发现；共享扩展名必须声明内容识别。 */
  public plugin_for_extension(extension: string): DiscoveredPlugin | undefined {
    return this.enabled_plugins().find(
      (plugin) =>
        (plugin.manifest.detection ?? "extension") !== "content" &&
        plugin.manifest.extensions.includes(extension),
    );
  }

  /** 内容识别插件按目录顺序尝试，首个命中者拥有该文件。 */
  public content_plugins(extension: string): readonly DiscoveredPlugin[] {
    return this.enabled_plugins().filter(
      (plugin) =>
        plugin.manifest.detection === "content" && plugin.manifest.extensions.includes(extension),
    );
  }

  /** 每个插件、入口指纹与目标语言组合复用同一宿主进程。 */
  public supervisor(plugin: DiscoveredPlugin, target_language: string): PluginSupervisor {
    const key = `${plugin.manifest.id}\u0000${plugin.signature}\u0000${target_language}`;
    const existing = this.supervisors.get(key);
    if (existing !== undefined) return existing;
    const options: PluginSupervisorOptions = {
      manifest: plugin.manifest,
      entry_path: plugin.entry_path,
      host_entry: this.options.host_entry,
      node_executable: this.options.node_executable,
      ...(this.options.node_arguments === undefined
        ? {}
        : { node_arguments: this.options.node_arguments }),
      ...(this.options.node_env === undefined ? {} : { node_env: this.options.node_env }),
      target_language,
      hardening: this.options.hardening ?? true,
      native_fs: this.native_fs,
      ...(this.options.log === undefined ? {} : { log: this.options.log }),
    };
    const supervisor = new PluginSupervisor(options);
    this.supervisors.set(key, supervisor);
    return supervisor;
  }

  /**
   * 重新读取插件根，让新增、移除和入口变化的插件在不重启应用时生效。
   * 旧宿主先从映射移除，再等待在途调用结束后释放，避免打断当前操作。
   */
  public reload(options: { force?: boolean } = {}): Promise<void> {
    return this.serial(async () => {
      const registry = this.build_registry();
      const next = new Map(
        registry.plugins.map((plugin) => [plugin.manifest.id, plugin.signature]),
      );
      const retired: PluginSupervisor[] = [];
      for (const [key, supervisor] of this.supervisors) {
        const [id, signature] = key.split("\u0000");
        const target = next.get(id ?? "");
        if (options.force === true || target === undefined || target !== signature) {
          this.supervisors.delete(key);
          retired.push(supervisor);
        }
      }
      this.plugins = registry.plugins;
      this.diagnostics = registry.diagnostics;
      for (const supervisor of retired) this.retire(supervisor);
    });
  }

  /** 启停状态写入 userdata，下一次目录读取立即生效。 */
  public set_enabled(plugin_id: string, enabled: boolean): Promise<void> {
    return this.serial(async () => {
      if (!this.plugins.some((plugin) => plugin.manifest.id === plugin_id)) {
        throw new AppError("request.validation_failed", {
          diagnostic_context: { reason: "plugin_unknown", plugin_id },
        });
      }
      if (enabled) this.disabled.delete(plugin_id);
      else this.disabled.add(plugin_id);
      for (const [key, supervisor] of this.supervisors) {
        if (!key.startsWith(`${plugin_id}\u0000`)) continue;
        this.supervisors.delete(key);
        this.retire(supervisor);
      }
      this.native_fs.write_file_atomic(
        this.options.state_path,
        JSON.stringify({ disabled: [...this.disabled].sort() }, null, 2),
      );
    });
  }

  /** 关闭全部宿主进程；之后的业务根不再服务插件。 */
  public async dispose(): Promise<void> {
    await this.pending.catch(() => undefined);
    const supervisors = [...this.supervisors.values()];
    this.supervisors.clear();
    await Promise.all([...supervisors.map((supervisor) => supervisor.dispose()), ...this.retiring]);
  }

  /** 扫描两个插件根并应用身份与格式冲突规则。 */
  private build_registry(): {
    plugins: readonly DiscoveredPlugin[];
    diagnostics: readonly FormatPluginDiagnostic[];
  } {
    const reserved = this.options.reserved_extensions ?? [];
    const seen_ids = new Set<string>();
    const seen_extensions = new Set<string>(reserved);
    const seen_file_types = new Set<string>(ITEM_FILE_TYPES); // 内置格式身份优先；插件不得覆盖。
    const plugins: DiscoveredPlugin[] = [];
    const diagnostics: FormatPluginDiagnostic[] = [];
    for (const root of this.options.plugins_roots) {
      const discovered = discover_plugins(root, this.native_fs, [...seen_extensions]);
      diagnostics.push(...discovered.diagnostics);
      for (const plugin of discovered.plugins) {
        const manifest = plugin.manifest;
        const conflict =
          seen_ids.has(manifest.id) ||
          manifest.file_types.some((file_type) => seen_file_types.has(file_type)) ||
          (manifest.detection !== "content" &&
            manifest.extensions.some((extension) => seen_extensions.has(extension)));
        if (conflict) {
          diagnostics.push({
            directory: plugin.directory,
            message: "Plugin identity conflicts with an earlier plugin or a built-in format.",
          });
          continue;
        }
        seen_ids.add(manifest.id);
        for (const file_type of manifest.file_types) seen_file_types.add(file_type);
        if (manifest.detection !== "content") {
          for (const extension of manifest.extensions) seen_extensions.add(extension);
        }
        plugins.push(plugin);
      }
    }
    return { plugins, diagnostics };
  }

  /** 目录重读与启停共用顺序，避免宿主映射在切换期间被并发修改。 */
  private serial<T>(action: () => T | Promise<T>): Promise<T> {
    const result = this.pending.then(action);
    this.pending = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  /** 在途调用结束后释放宿主；清理失败只记录，不影响后续插件切换。 */
  private retire(supervisor: PluginSupervisor): void {
    const task = supervisor
      .drain()
      .then(() => supervisor.dispose())
      .catch((error: unknown) => {
        this.options.log?.(`Plugin supervisor cleanup failed: ${read_error_message(error)}`);
      })
      .finally(() => {
        this.retiring.delete(task);
      });
    this.retiring.add(task);
  }

  private enabled_plugins(): readonly DiscoveredPlugin[] {
    return this.plugins.filter((plugin) => !this.disabled.has(plugin.manifest.id));
  }

  private read_disabled(): Set<string> {
    try {
      if (!this.native_fs.exists(this.options.state_path)) return new Set();
      const value = JSON.parse(this.native_fs.read_text_file(this.options.state_path)) as unknown;
      if (!is_json_record(value) || !Array.isArray(value["disabled"])) return new Set();
      return new Set(value["disabled"].filter((id): id is string => typeof id === "string"));
    } catch {
      // 状态文件损坏时按全部启用继续，插件目录本身仍可正常使用。
      return new Set();
    }
  }
}

function is_inside(root: string, candidate: string): boolean {
  const relative = path.relative(path.resolve(root), path.resolve(candidate));
  return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}
