import type { AgentChatSnapshot } from "../../shared/agent";
import { ModelProviderCatalog } from "../model/model-provider-catalog";
import type { ProxyResolver } from "../../native/proxy-route";
import { AcpService } from "../acp/acp-service";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { default_native_fs } from "../../native/native-fs";
import { AppError } from "../../shared/error";
import { validate_file_name } from "../../shared/utils/file-name";
import { PROJECT_FILE_EXTENSION } from "../../shared/project/project-file";
import type { SettingsSnapshotResponse } from "../../shared/settings";
import type { ProjectTaskInput } from "../project/project-task-input";
import { ProjectRegistry } from "../project/project-registry";
import { ProjectFileLock } from "../project/project-file-lock";
import {
  ProjectBackupAdapter,
  type ProjectBackupReason,
} from "../project-backup/project-backup-adapter";
import { FormatPluginService } from "../plugin";
import { SOURCE_FILE_TYPES } from "../file/source-discovery";
import { BatchRequestService } from "../batch-request/batch-request-service";
import { BatchTaskRuntime } from "../batch-task/batch-task-runtime";
import { BatchRequestPool } from "../batch-task/batch-request-pool";
import { ProjectKnowledgeService } from "../project/project-knowledge-service";
import { GameDirectoryOperations } from "../file/shared/game/game-directory-operations";
import { configure_python_parser } from "../file/renpy/python-syntax";
import { GamePrepareWorker } from "../file/shared/game/prepare-worker";
import { GameFontService } from "../file/game-font-service";
import { configure_rgss_parser } from "../file/rpgmaker-rgss/ruby";
import { configure_javascript_parser } from "../file/shared/javascript";
import { AppMetadataService } from "../app/app-metadata-service";
import { AppPathService } from "../app/app-path-service";
import { AppSettingService } from "../app/app-setting-service";
import { ProjectCache } from "../cache/project-cache";
import { ProjectDatabase } from "../database/database-operations";
import { BatchTranslationRunner } from "../batch-translation/core/batch-translation-runner";
import { PlanningWorkerPool } from "../batch-translation/planning/planning-worker-pool";
import { TranslationPlanner } from "../batch-translation/planning/translation-planner";
import { BatchTranslationProjectStore } from "../batch-translation/batch-translation-project-store";
import { BatchTranslationService } from "../batch-translation/batch-translation-service";
import { TranslationWorkerPool } from "../batch-translation/work-unit/translation-worker-pool";
import {
  TranslationFileGenerationService,
  type OutputFolderOpener,
} from "../file/translation-file-generation-service";
import type { LogManager, LogWriter } from "../log/log-manager";
import { LLMClient } from "../llm/llm-client";
import { PiModelCatalog } from "../llm/pi-model-catalog";
import { ModelService } from "../model/model-service";
import { ChatGPTAuthService } from "../auth/chatgpt-auth-service";
import { ProjectContentService } from "../project/project-content-service";
import { adapt_project_change } from "../project/project-write-event-adapter";
import {
  ProjectDataReader,
  build_section_revisions_from_meta,
  type ProjectDataSnapshot,
} from "../project/project-data-reader";
import { GlobalOperationGate, ProjectOperationGate } from "../runtime-operation-gate";
import { ProjectLifecycleService } from "../project/project-lifecycle-service";
import { ProjectSummaryService } from "../project/project-summary-service";
import { ProjectTranslationTransferService } from "../project/project-translation-transfer-service";
import { ProjectWriteStore } from "../project/project-write-store";
import { ProofreadingQueryService } from "../proofreading/proofreading-query-service";
import { ProofreadingService } from "../proofreading/proofreading-service";
import { QualityPromptService } from "../quality/quality-prompt-service";
import { QualityRuleService } from "../quality/quality-rule-service";
import { QualityStatisticsService } from "../quality/quality-statistics-service";
import { ComputeWorkerClient } from "../worker/compute-worker-client";
import type { BackendWorkerExecution } from "../worker/worker-execution";
import { read_json_record, type JsonRecord } from "../../domain/json";
import { is_same_section_revisions, PROJECT_CHANGE_EVENT_TOPIC } from "../../shared/project-event";
import { MODEL_CATALOG_UPDATED_EVENT_TOPIC } from "../../shared/model-catalog";
import {
  RUNTIME_ACTIVITY_EVENT_TOPIC,
  type RuntimeActivitySnapshot,
} from "../../shared/runtime-activity";

const BATCH_TASK_SNAPSHOT_EVENT_TOPIC = "batch_task.snapshot_changed";

export interface BackendServicesOptions {
  proxyResolver: ProxyResolver;
  backendParsersDirectory?: string; // 入口注入的 Backend 解析器目录
  fontsDirectory: string;

  paths: AppPathService; // 启动阶段解析出的应用根与数据根权威
  metadata: AppMetadataService; // 只读应用版本和 User-Agent，不参与运行态写入
  appSettingService: AppSettingService; // 配置文件唯一读写入口
  database: ProjectDatabase; // 由 Bootstrap 持有并负责关闭，服务层只组合业务能力
  logManager: LogManager; // Backend 内部日志和任务日志的唯一汇聚点
  publishEvent: (topic: string, payload: JsonRecord) => void; // 公开事件的传输方式归入口层选择。
  openOutputFolder: OutputFolderOpener; // GUI 专用副作用，CLI 注入空实现
  workerExecution: BackendWorkerExecution; // 入口层注入的 Backend worker 执行配置

  enableProjectBackups?: boolean; // 独立备份模块默认开启，测试或 CLI 可关闭
  projectBackupIntervalHours?: number; // 定时备份间隔，默认 6 小时
  projectBackupLimit?: number; // 普通备份保留数量，默认 20
  projectBackupDirectory?: string; // 自定义备份根目录，默认 userdata/backups/projects

  pluginHostEntry?: string; // 已构建的插件宿主；缺省时尝试 builtin/plugins/plugin-host.mjs
  pluginRoots?: readonly string[]; // 内置与用户插件根，按顺序优先
  pluginStatePath?: string; // 插件启停状态文件
  pluginNodeExecutable?: string; // 宿主进程可执行文件
  pluginNodeArguments?: readonly string[]; // 权限与内存参数
  pluginHardening?: boolean; // 默认启用 Node 权限模型
}

export interface BackendAppServices {
  paths: AppPathService;
  metadata: AppMetadataService;
  settings: AppSettingService;
}

export interface BackendRuntimeServices {
  getSnapshot: () => { runtime: RuntimeActivitySnapshot }; // API 不接触 gate lease
}

type ProjectAgentLifecycle = {
  session_snapshot(): AgentChatSnapshot | undefined;
  cancel_uploads(): void;
  dispose(discard_workspace?: boolean): Promise<void>;
};
export type OpenProject<Agent extends ProjectAgentLifecycle = ProjectAgentLifecycle> = {
  id: string;
  path: string;
  readonly temporary_baseline: ProjectDataSnapshot["section_revisions"] | undefined; // 仅未命名工程保留创建修订。
  log: LogWriter;
  lock: ProjectFileLock; // 打开周期内跨实例独占同一 .lg。
  gate: ProjectOperationGate;
  cache: ProjectCache;
  writes: ProjectWriteStore;
  knowledge: ProjectKnowledgeService;
  summary: ProjectSummaryService;
  content: ProjectContentService;
  proofreading: { query: ProofreadingQueryService; commands: ProofreadingService };
  quality: {
    rules: QualityRuleService;
    prompts: QualityPromptService;
    statistics: QualityStatisticsService;
  };
  generation: TranslationFileGenerationService;
  batchTasks: BatchTaskRuntime;
  batchRequests: BatchRequestService;
  batchTranslation: BatchTranslationService;
  agent?: Agent;
  unsubscribe: () => void;
};

/**
 * GUI 与 CLI 共用此组合根装配业务服务及其状态拥有者。
 */
export class BackendServices<Agent extends ProjectAgentLifecycle = ProjectAgentLifecycle> {
  public readonly modelAuth: ChatGPTAuthService; // GUI、CLI 和 Agent 共用账户生命周期。
  public readonly modelCatalog: PiModelCatalog; // GUI 与 CLI 共用的模型能力事实。
  private catalog_check: Promise<void> | null = null; // 唯一启动守卫，关闭时等待已取消的检查收束。
  private readonly publish_event: BackendServicesOptions["publishEvent"]; // 目录应用完成后才通知消费方。
  private readonly game_prepare_worker: GamePrepareWorker;
  private readonly compute_worker_client: ComputeWorkerClient;
  private readonly request_pool: BatchRequestPool;
  public readonly modelProviders: ModelProviderCatalog;
  private readonly game_directory_operations: GameDirectoryOperations;
  private readonly work_unit_worker_pool: TranslationWorkerPool;
  private readonly planning_worker_pool: PlanningWorkerPool;
  private readonly llm_client: LLMClient;
  private runtime_revision = 0;

  public readonly projects = new ProjectRegistry<OpenProject<Agent>>();
  public readonly globalGate = new GlobalOperationGate(
    () => [...this.projects.values()].every((project) => !project.gate.busy),
    () => [...this.projects.values()].every((project) => !project.gate.get_snapshot().agent),
    () => this.publish_runtime(),
  );
  public readonly app: BackendAppServices;
  public readonly runtime: BackendRuntimeServices;
  public readonly lifecycle: ProjectLifecycleService;
  public readonly translationTransfer: ProjectTranslationTransferService;
  public readonly gameFont: GameFontService;
  public readonly acp: AcpService;
  public readonly model: ModelService;
  public readonly logManager: LogManager;
  public readonly projectBackups: ProjectBackupAdapter; // 独立备份模块的薄适配层
  public readonly formatPlugins: FormatPluginService | null; // 格式插件隔离宿主
  public openAgent?: (project: OpenProject<Agent>) => Promise<Agent>;

  public constructor(private readonly options: BackendServicesOptions) {
    if (options.backendParsersDirectory) {
      configure_javascript_parser(options.backendParsersDirectory);
      configure_rgss_parser(options.backendParsersDirectory);
      configure_python_parser(options.backendParsersDirectory);
    }
    this.publish_event = options.publishEvent;
    const { paths, metadata, database, appSettingService, workerExecution } = options;
    this.logManager = options.logManager;
    this.projectBackups = new ProjectBackupAdapter({
      paths,
      database,
      metadata,
      log: this.logManager,
      enabled: options.enableProjectBackups ?? true,
      ...(options.projectBackupIntervalHours === undefined
        ? {}
        : { interval_ms: options.projectBackupIntervalHours * 60 * 60 * 1000 }),
      ...(options.projectBackupLimit === undefined ? {} : { limit: options.projectBackupLimit }),
      ...(options.projectBackupDirectory === undefined
        ? {}
        : { root_directory: options.projectBackupDirectory }),
    });
    const builtin_plugins = path.join(paths.get_builtin_root(), "plugins");
    const plugin_host_entry =
      options.pluginHostEntry ?? path.join(builtin_plugins, "plugin-host.mjs");
    this.formatPlugins = default_native_fs.exists(plugin_host_entry)
      ? new FormatPluginService({
          plugins_roots: options.pluginRoots ?? [
            builtin_plugins,
            paths.get_user_data_path("plugins"),
          ],
          state_path: options.pluginStatePath ?? paths.get_user_data_path("plugins.json"),
          host_entry: plugin_host_entry,
          node_executable: options.pluginNodeExecutable ?? process.execPath,
          ...(options.pluginNodeArguments === undefined
            ? {}
            : { node_arguments: options.pluginNodeArguments }),
          ...(process.versions.electron === undefined
            ? {}
            : { node_env: { ELECTRON_RUN_AS_NODE: "1" } }),
          hardening: options.pluginHardening ?? true,
          log: (line) =>
            this.logManager.info(line, {
              source: "format-plugin",
              targets: { console: false },
            }),
          reserved_extensions: [...SOURCE_FILE_TYPES.keys()],
        })
      : null;
    this.game_directory_operations = new GameDirectoryOperations(undefined, this.logManager);
    this.modelProviders = new ModelProviderCatalog(
      paths.get_builtin_path("providers"),
      this.logManager,
    );
    this.request_pool = new BatchRequestPool(this.modelProviders);
    this.modelCatalog = new PiModelCatalog(paths, this.logManager);
    this.modelAuth = new ChatGPTAuthService(paths, this.globalGate, options.publishEvent);
    this.acp = new AcpService(
      () => paths.get_acp_dir(),
      () => metadata.read_version_or_default(),
      options.proxyResolver,
      (error) => this.logManager.warning("Antigravity ACP 运行异常。", { error }),
      options.publishEvent,
    );
    this.llm_client = new LLMClient({
      acp: this.acp,
      userAgent: metadata.build_linguagacha_user_agent(),
      catalog: this.modelCatalog,
      providers: this.modelProviders,
      auth: this.modelAuth,
    });
    this.game_prepare_worker = new GamePrepareWorker(
      workerExecution.kind === "in_process" ? null : workerExecution.gamePrepareWorkerEntryUrl,
      undefined,
      this.logManager,
      options.backendParsersDirectory,
    );
    this.compute_worker_client = new ComputeWorkerClient({ execution: workerExecution });
    this.work_unit_worker_pool = new TranslationWorkerPool({
      builtinRoot: paths.get_builtin_root(),
      execution: workerExecution,
    });
    this.planning_worker_pool = new PlanningWorkerPool({ execution: workerExecution });
    this.lifecycle = new ProjectLifecycleService(
      this.game_directory_operations,
      database,
      appSettingService,
      paths,
      this.logManager,
      undefined,
      this.game_prepare_worker.run,
      this.formatPlugins ?? undefined,
    );
    this.translationTransfer = new ProjectTranslationTransferService(
      database,
      this.globalGate,
      () => [...this.projects.values()].map((project) => project.path),
    );
    this.gameFont = new GameFontService(
      this.game_directory_operations,
      this.game_prepare_worker.run,
    );
    this.model = new ModelService(
      appSettingService,
      this.llm_client,
      this.globalGate,
      this.modelCatalog,
      this.modelProviders,
      this.logManager,
      this.modelAuth,
      this.acp,
    );
    this.model.initialize_settings();
    this.app = {
      paths,
      metadata,
      settings: appSettingService,
    };
    this.runtime = { getSnapshot: () => ({ runtime: this.read_runtime() }) };
  }

  /** 同路径复用已打开工程，目标就绪后在同一次生命周期操作内回收未命名工程。 */
  public async open_project(body: JsonRecord): Promise<JsonRecord> {
    return this.globalGate.run_lifecycle(async () => {
      if (typeof body.path !== "string" || body.path.trim() === "")
        throw new AppError("request.validation_failed", { public_details: { field: "path" } });
      const discard_id = body.discard_temporary_project_id;
      if (discard_id !== undefined && typeof discard_id !== "string")
        throw new AppError("request.validation_failed", {
          public_details: { field: "discard_temporary_project_id" },
        });
      if (!default_native_fs.exists(body.path))
        throw new AppError("project.not_found", {
          public_details: { filename: path.basename(body.path) },
        });
      const project_path = default_native_fs.real_path(body.path);
      let project = this.projects.find(project_path);
      if (project === undefined) {
        // 用户确认升级时先留保护点；备份失败只告警，不阻断打开。
        if (body.confirmed_target_app_version !== undefined) {
          try {
            await this.projectBackups.create(project_path, "before-project-migration", {
              protected: true,
            });
          } catch (error) {
            this.logManager
              .scope({ project_path })
              .warning("Project backup before migration failed.", { error });
          }
        }
        const snapshot = await this.lifecycle.load_project(
          project_path,
          body.confirmed_target_app_version,
        );
        project = await this.install_project(project_path, snapshot);
      } else {
        await project.cache.recover();
      }
      const result = this.project_session_receipt(project); // 目标工程的回执就绪后才能回收旧工程。
      await this.discard_untouched_temporary(discard_id, project.id);
      return result;
    });
  }

  /** 复用关闭流程；仅在前端确认草稿为空后传入目标 ID，回收失败只记日志，不影响已打开工程。 */
  private async discard_untouched_temporary(
    id: string | undefined,
    opened_id: string,
  ): Promise<void> {
    if (id === undefined || id === opened_id) return; // 按路径重开未命名工程时保留它。
    const project = this.projects.get(id);
    if (project?.temporary_baseline === undefined || project.gate.busy) return;
    try {
      const revisions = project.cache.readSectionRevisions();
      if (!is_same_section_revisions(revisions, project.temporary_baseline)) return;
      await this.dispose_project(project, true);
    } catch (error) {
      this.logManager.warning("未命名工程自动回收失败。", {
        source: "temporary_project_cleanup",
        scope: { project_path: project.path },
        error,
      });
    }
  }

  /** 创建提交和运行态安装共用同一生命周期闸。 */
  public async create_project(
    body: JsonRecord,
    on_game_sources_detected?: () => void,
  ): Promise<JsonRecord> {
    return this.globalGate.run_lifecycle(async (signal) => {
      const created = await this.lifecycle.create_project_commit(
        body,
        signal,
        on_game_sources_detected,
      );
      const project = await this.install_project(
        default_native_fs.real_path(created.path),
        created.snapshot,
      );
      return {
        ...this.project_session_receipt(project),
        source_operation: created.source_operation,
      };
    });
  }

  /** 全局只保留一个未命名工程；重复入口直接复用当前打开周期。 */
  public async create_temporary_project(body: JsonRecord): Promise<JsonRecord> {
    return this.globalGate.run_lifecycle(async (signal) => {
      const existing = this.projects
        .values()
        .find((project) => project.temporary_baseline !== undefined);
      if (existing !== undefined) return this.project_session_receipt(existing);
      const created = await this.lifecycle.create_temporary_project_commit(
        body["languages"] ?? {},
        signal,
      );
      const project = await this.install_project(
        default_native_fs.real_path(created.path),
        created.snapshot,
        { temporary_baseline: created.snapshot.section_revisions },
      );
      return this.project_session_receipt(project);
    });
  }

  public list_projects(): JsonRecord {
    return {
      projects: [...this.projects.values()].map((project) => this.project_list_receipt(project)),
    };
  }

  /** 打开工程时随摘要交付首屏需要的运行态。 */
  private project_session_receipt(project: OpenProject<Agent>) {
    const agent_snapshot = project.agent?.session_snapshot();
    return {
      ...this.project_list_receipt(project),
      ...(agent_snapshot && { agent_snapshot }),
    };
  }

  /** 列表同步只携带所有工程都会消费的轻量运行态，对话由各工程连接自行恢复。 */
  private project_list_receipt(project: OpenProject<Agent>) {
    return {
      ...this.project_snapshot(project),
      batch_tasks: read_json_record(project.batchTasks.build_snapshot()),
      translation_stats: project.summary.read_translation_stats().stats,
    };
  }

  public project_snapshot(project: OpenProject<Agent>): { project: JsonRecord } {
    const quality = project.cache.quality.readBlock();
    return {
      project: {
        projectId: project.id,
        path: project.path,
        temporary: project.temporary_baseline !== undefined,
        loaded: true,
        name: path.basename(project.path),
        file_count: project.cache.files.size(),
        quality_rule_counts: {
          glossary: quality.glossary.entries.length,
          text_preserve: quality.text_preserve.entries.length,
          pre_replacement: quality.pre_replacement.entries.length,
          post_replacement: quality.post_replacement.entries.length,
        },
        settings: project.cache.settings.readBlock(),
      },
    };
  }

  /** 重连按权威修订恢复页面查询，及早带回工程和对话身份。 */
  public async read_manifest(project: OpenProject<Agent>): Promise<JsonRecord> {
    return this.options.database.read(project.path, (reader) => {
      const manifest = new ProjectDataReader(reader).build_manifest(project.path);
      return { ...manifest, ...this.project_snapshot(project), projectId: project.id };
    });
  }

  public apply_task_input(project: OpenProject<Agent>, input: ProjectTaskInput) {
    return project.gate.run_project_write(async () => {
      const revisions = build_section_revisions_from_meta(
        await this.options.database.get_all_meta(project.path),
      );
      return project.writes.apply_task_input({
        projectPath: project.path,
        expectedSectionRevisions: {
          quality: revisions.quality ?? 0,
          prompts: revisions.prompts ?? 0,
        },
        input,
      });
    });
  }

  /** 普通关闭只接纳空闲工程，应用退出走统一取消流程。 */
  public async close_project(id: unknown): Promise<JsonRecord> {
    return this.globalGate.run_lifecycle(async () => {
      const project = this.projects.require(id);
      if (project.gate.busy) throw new AppError("runtime.busy");
      await this.dispose_project(project, true);
      // 关闭回执只确认剩余工程，调用方重新同步列表时再取运行快照。
      return {
        projects: Array.from(this.projects.values(), (open) => this.project_snapshot(open)),
      };
    });
  }

  /** 用户手动备份；导出使用只读一致快照，不占用项目写租约。 */
  public async create_project_backup(body: JsonRecord): Promise<JsonRecord> {
    return this.globalGate.run_lifecycle(async () => {
      const project = this.projects.require(body.projectId);
      const backup = await this.projectBackups.create(project.path, "manual", {
        protected: body.protected === true,
      });
      return {
        backup,
        ...(await this.projectBackups.describe(project.path)),
        backups: await this.projectBackups.list(project.path),
      };
    });
  }

  public async list_project_backups(body: JsonRecord): Promise<JsonRecord> {
    const project = this.projects.require(body.projectId);
    return {
      ...(await this.projectBackups.describe(project.path)),
      backups: await this.projectBackups.list(project.path),
    };
  }

  /**
   * 恢复完整备份：先写安全备份，再关闭工程、替换文件并重新安装。
   * 替换失败时 `replace_project_file` 保留原文件，本方法重新打开原工程。
   */
  public async restore_project_backup(body: JsonRecord): Promise<JsonRecord> {
    return this.globalGate.run_lifecycle(async () => {
      const project = this.projects.require(body.projectId);
      if (project.gate.busy) throw new AppError("runtime.busy");
      const file = body.file;
      if (typeof file !== "string")
        throw new AppError("request.validation_failed", { public_details: { field: "file" } });

      const safety = await this.projectBackups.create(project.path, "before-restore", {
        protected: true,
        dedup: false,
      });
      const materialized = await this.projectBackups.materialize(project.path, file);
      let disposed = false;
      try {
        await this.dispose_project(project);
        disposed = true;
        await this.options.database.replace_project_file(materialized.path, project.path);
        const snapshot = await this.lifecycle.load_project(project.path, undefined);
        const restored = await this.install_project(project.path, snapshot);
        return {
          ...this.project_snapshot(restored),
          restored: file,
          safety_backup: safety?.file ?? null,
        };
      } catch (error) {
        // dispose 可能已经移出登记但随后抛错；只要工程已不在登记中就尝试重开。
        if (disposed || this.projects.find(project.path) === undefined) {
          await this.reopen_after_failed_restore(project.path);
        }
        throw error;
      } finally {
        materialized.cleanup();
      }
    });
  }

  /** GUI 定时检查器调用；到期与内容变化判断由 backup-kit 负责。 */
  public async run_scheduled_backups(): Promise<void> {
    for (const project of this.projects.values()) {
      await this.projectBackups.scheduled(project.path);
    }
  }

  /** 风险操作前的保护点；同内容复用已有备份，失败由调用方决定是否继续。 */
  public async create_safety_backup(
    project_path: string,
    reason: ProjectBackupReason,
  ): Promise<void> {
    await this.projectBackups.create(project_path, reason);
  }

  /** 恢复失败后尽量恢复原工程；失败只记录，不覆盖原始错误。 */
  private async reopen_after_failed_restore(project_path: string): Promise<void> {
    try {
      const snapshot = await this.lifecycle.load_project(project_path, undefined);
      await this.install_project(project_path, snapshot);
    } catch (error) {
      this.logManager
        .scope({ project_path })
        .warning("Project reopen after failed restore failed.", { error });
    }
  }

  /** 已打开工程改名结束旧打开周期。文件与最近记录一同提交。 */
  public rename_project(
    body: JsonRecord,
  ): Promise<SettingsSnapshotResponse & { project?: JsonRecord }> {
    return this.globalGate.run_lifecycle(async () => {
      if (Object.hasOwn(body, "projectId") === Object.hasOwn(body, "path"))
        throw new AppError("request.validation_failed");
      const { projectId, path: requested_path, new_name } = body;
      if (typeof new_name !== "string")
        throw new AppError("request.validation_failed", { public_details: { field: "new_name" } });
      validate_file_name(new_name, { field: "new_name" });

      const { appSettingService: settings } = this.options;
      const project = Object.hasOwn(body, "projectId")
        ? this.projects.require(projectId)
        : undefined;
      let recent_path: string;
      if (project !== undefined) {
        if (project.temporary_baseline !== undefined)
          throw new AppError("request.validation_failed");
        if (project.gate.busy) throw new AppError("runtime.busy");
        recent_path = project.path;
      } else {
        if (typeof requested_path !== "string" || requested_path === "")
          throw new AppError("request.validation_failed", { public_details: { field: "path" } });
        if (!settings.has_recent_project(requested_path)) throw new AppError("project.not_found");
        recent_path = requested_path;
      }
      if (!default_native_fs.exists(recent_path)) throw new AppError("project.not_found");
      const project_path = project?.path ?? default_native_fs.real_path(recent_path);
      if (project === undefined && this.projects.find(project_path) !== undefined)
        throw new AppError("runtime.busy");
      if (
        path.extname(project_path).toLowerCase() !== PROJECT_FILE_EXTENSION ||
        !default_native_fs.stat(project_path).isFile()
      )
        throw new AppError("request.validation_failed", { public_details: { field: "path" } });

      const target_path = path.join(path.dirname(project_path), new_name + PROJECT_FILE_EXTENSION);
      let recent_changed = false;
      try {
        const renamed =
          target_path === project_path
            ? project
            : await this.relocate_project_file(project, project_path, target_path, (next_path) => {
                recent_changed = settings.replace_recent_project_path(recent_path, next_path, {
                  requireExisting: project === undefined,
                });
              });
        return {
          ...settings.read_settings_snapshot(),
          ...(renamed === undefined ? {} : this.project_session_receipt(renamed)),
        };
      } finally {
        if (recent_changed) settings.publish_settings_changed(["recent_projects"]);
      }
    });
  }

  /** 未命名工程转正后才进入最近记录，并以新的打开周期继续工作。 */
  public save_temporary_project(
    body: JsonRecord,
  ): Promise<SettingsSnapshotResponse & { project: JsonRecord }> {
    return this.globalGate.run_lifecycle(async () => {
      const project = this.projects.require(body.projectId);
      const requested_path = body.path;
      const allow_conflict_suffix = body.allow_conflict_suffix ?? false;
      if (
        typeof requested_path !== "string" ||
        requested_path.trim() === "" ||
        typeof allow_conflict_suffix !== "boolean" ||
        project.temporary_baseline === undefined ||
        path.extname(requested_path).toLowerCase() !== PROJECT_FILE_EXTENSION
      ) {
        throw new AppError("request.validation_failed");
      }
      if (project.gate.busy) throw new AppError("runtime.busy");

      const target_path = allow_conflict_suffix
        ? this.lifecycle.resolve_create_project_path(requested_path)
        : requested_path;
      if (
        default_native_fs.to_identity_path(target_path) ===
        default_native_fs.to_identity_path(project.path)
      ) {
        throw new AppError("request.validation_failed");
      }
      const settings = this.options.appSettingService;
      const saved = await this.relocate_project_file(
        project,
        project.path,
        target_path,
        (next_path) => {
          settings.add_recent_project({ path: next_path });
        },
      );
      return { ...settings.read_settings_snapshot(), ...this.project_session_receipt(saved!) };
    });
  }

  /** 搬迁与最近记录一同提交，已打开的工程在提交后开始新周期。 */
  private async relocate_project_file(
    project: OpenProject<Agent> | undefined,
    project_path: string,
    target_path: string,
    commit_recent: (next_path: string) => void,
  ): Promise<OpenProject<Agent> | undefined> {
    const { database } = this.options;
    this.lifecycle.assert_formal_project_path(target_path);
    if (project !== undefined) {
      const target = this.projects.find(target_path);
      if (target !== undefined && target !== project) throw new AppError("project.already_exists");
      database.check_rename_project_target(project_path, target_path);
    }

    try {
      if (project !== undefined) await this.dispose_project(project);
      await database.move_project_file(project_path, target_path);
    } catch (error) {
      return this.restore_project_after_move_failure(project, error);
    }

    let next_path = target_path;
    try {
      if (project !== undefined) next_path = default_native_fs.real_path(target_path);
      commit_recent(next_path);
    } catch (error) {
      try {
        await database.move_project_file(next_path, project_path);
      } catch (cleanup) {
        throw new AppError("data.committed_sync_failed", {
          cause: new AggregateError([error, cleanup], "Project move rollback failed."),
          public_details: { committed: true, path: next_path },
        });
      }
      return this.restore_project_after_move_failure(
        project,
        error instanceof AppError ? error : new AppError("file.io_failed", { cause: error }),
      );
    }

    try {
      if (project !== undefined) return await this.reopen_relocated_project(project, next_path);
    } catch (cause) {
      throw new AppError("data.committed_sync_failed", {
        cause,
        public_details: { committed: true, path: next_path, action: "reload_project" },
      });
    }
  }

  /** 文件仍在原路径时尽量恢复打开工程，并保留本次操作的失败原因。 */
  private async restore_project_after_move_failure(
    project: OpenProject<Agent> | undefined,
    error: unknown,
  ): Promise<never> {
    if (project !== undefined) {
      try {
        // 转正失败沿用创建基线，否则转正前的写入会被误判为未使用。
        await this.reopen_relocated_project(project, project.path, project.temporary_baseline);
      } catch (cleanup) {
        throw new AggregateError([error, cleanup], "Project move and reopen failed.", {
          cause: error,
        });
      }
    }
    throw error;
  }

  /** 旧周期已完成版本确认与迁移，直接读取已准备的工程。 */
  private async reopen_relocated_project(
    previous: OpenProject<Agent>,
    project_path: string,
    temporary_baseline?: OpenProject["temporary_baseline"],
  ): Promise<OpenProject<Agent>> {
    const snapshot = await this.options.database.read(project_path, (reader) =>
      new ProjectDataReader(reader).read_snapshot(project_path),
    );
    return this.install_project(project_path, snapshot, {
      last_agent_round_started_at: previous.gate.get_snapshot().lastAgentRoundStartedAt,
      temporary_baseline,
    });
  }

  /** 先取得跨实例独占，再装配工程服务；装配失败时释放尚未接管的锁。 */
  private async install_project(
    project_path: string,
    snapshot: ProjectDataSnapshot,
    {
      last_agent_round_started_at,
      temporary_baseline,
    }: {
      last_agent_round_started_at?: number | undefined;
      temporary_baseline?: OpenProject["temporary_baseline"];
    } = {},
  ): Promise<OpenProject<Agent>> {
    const lock = await ProjectFileLock.acquire(project_path, {
      data_root: this.options.paths.get_user_data_root_dir(),
      on_compromised: ({ location, error }) =>
        this.logManager
          .scope({ project_path })
          .warning(`Project lock at ${location} was removed; continuing without it.`, { error }),
    });
    try {
      return await this.build_project(
        project_path,
        snapshot,
        lock,
        last_agent_round_started_at,
        temporary_baseline,
      );
    } catch (error) {
      // 装配失败不进入打开周期，锁不能留到进程退出。
      await lock.release().catch(() => {});
      throw error;
    }
  }

  /** 装配工程持有的服务，锁由调用方取得并交给打开周期。 */
  private async build_project(
    project_path: string,
    snapshot: ProjectDataSnapshot,
    lock: ProjectFileLock,
    last_agent_round_started_at?: number,
    temporary_baseline?: OpenProject["temporary_baseline"],
  ): Promise<OpenProject<Agent>> {
    const id = randomUUID();
    const project_log = this.logManager.scope({ project_path });
    const { database, paths, appSettingService: settings, openOutputFolder } = this.options;
    const gate = new ProjectOperationGate((owner) => this.globalGate.check_project(owner));
    gate.update_agent_round_started_at(last_agent_round_started_at); // 首次公开快照保留侧栏排序依据。
    const dispose_activity = gate.subscribe(() => this.publish_runtime());
    const cache = new ProjectCache({
      projectPath: project_path,
      snapshot,
      database,
      logManager: project_log,
      workerClient: this.compute_worker_client,
    });
    const writes = new ProjectWriteStore(
      database,
      (event) => cache.applyCommittedChange(event),
      (change) => {
        const event = adapt_project_change(id, change);
        this.publish_event(PROJECT_CHANGE_EVENT_TOPIC, event as unknown as JsonRecord);
        return event;
      },
    );
    const tasks = new BatchTaskRuntime(project_path, gate);
    const runner = new BatchTranslationRunner({
      requestPool: this.request_pool,
      auth: this.modelAuth,
      llmClient: this.llm_client,
      builtinRoot: paths.get_builtin_root(),
      taskStore: new BatchTranslationProjectStore(project_path, cache, writes),
      taskRuntime: tasks,
      executorClient: this.work_unit_worker_pool,
      taskPlanner: new TranslationPlanner({ planningWorkerPool: this.planning_worker_pool }),
    });
    const batchTranslation = new BatchTranslationService(
      runner,
      tasks,
      settings,
      cache.settings,
      project_log,
      this.modelProviders,
    );
    const project: OpenProject<Agent> = {
      id,
      path: project_path,
      temporary_baseline,
      log: project_log,
      lock,
      gate,
      cache,
      writes,
      knowledge: new ProjectKnowledgeService(database, project_path, writes, gate, settings),
      summary: new ProjectSummaryService(project_path, cache),
      content: new ProjectContentService(
        this.game_directory_operations,
        database,
        gate,
        project_path,
        writes,
        settings,
        undefined,
        project_log,
        this.game_prepare_worker.run,
        this.formatPlugins ?? undefined,
      ),
      proofreading: {
        query: new ProofreadingQueryService({
          projectPath: project_path,
          cache: cache.proofreading,
        }),
        commands: new ProofreadingService(gate, project_path, writes),
      },
      quality: {
        rules: new QualityRuleService(paths, settings, project_path, writes, gate, cache),
        prompts: new QualityPromptService(
          paths,
          settings,
          database,
          project_path,
          writes,
          gate,
          cache,
        ),
        statistics: new QualityStatisticsService({ cache: cache.qualityStatistics }),
      },
      generation: new TranslationFileGenerationService(
        gate,
        writes,
        this.game_directory_operations,
        database,
        settings,
        project_path,
        this.options.fontsDirectory,
        openOutputFolder,
        project_log,
        undefined,
        this.formatPlugins ?? undefined,
      ),
      batchTasks: tasks,
      batchRequests: new BatchRequestService(
        tasks,
        this.request_pool,
        this.llm_client,
        this.modelAuth,
        project_log,
        this.modelProviders,
      ),
      batchTranslation,
      unsubscribe: () => {
        dispose_activity();
        dispose_task();
      },
    };
    const dispose_task = tasks.subscribe((batch_tasks) => {
      this.publish_event(BATCH_TASK_SNAPSHOT_EVENT_TOPIC, {
        projectId: id,
        batch_tasks: batch_tasks as unknown as JsonRecord,
      });
    });
    try {
      if (this.openAgent !== undefined) project.agent = await this.openAgent(project);
    } catch (cause) {
      project.unsubscribe();
      await tasks.dispose();
      throw new AppError("data.committed_sync_failed", {
        cause,
        public_details: { committed: true, action: "reload_project" },
      });
    }
    this.projects.add(project);
    this.publish_runtime();
    return project;
  }

  private read_runtime(): RuntimeActivitySnapshot {
    const projects = Object.fromEntries(
      [...this.projects.values()].map((project) => [project.id, project.gate.get_snapshot()]),
    );
    const modelTest = this.globalGate.modelTest;
    const states = Object.values(projects);
    const owner = states.some((state) => state.batchTranslation)
      ? "batch_translation"
      : states.some((state) => state.agent)
        ? "agent"
        : modelTest
          ? "model_test"
          : states.some((state) => state.projectWrite)
            ? "project_write"
            : null;
    return { revision: this.runtime_revision, owner, global: { modelTest }, projects };
  }

  private publish_runtime(): void {
    this.runtime_revision++;
    this.publish_event(RUNTIME_ACTIVITY_EVENT_TOPIC, { runtime: this.read_runtime() });
  }

  /** 先封住写入，再收尾任务并释放连接和路由身份。 */
  private async dispose_project(
    project: OpenProject<Agent>,
    discard_temporary = false,
  ): Promise<void> {
    const discard = discard_temporary && project.temporary_baseline !== undefined;
    await project.gate.stop_project_writes();
    const results = await Promise.allSettled([
      project.agent?.dispose(discard),
      project.batchTasks.dispose(),
    ]);
    project.unsubscribe();
    try {
      await this.options.database.close_project(project.path);
    } finally {
      try {
        await project.lock.release();
      } catch (error) {
        project.log.warning("Failed to release the project lock.", { error });
      }
      this.projects.remove(project);
      this.publish_runtime();
    }
    if (discard) {
      try {
        await this.options.database.remove_project_file(project.path);
      } catch (error) {
        this.logManager.warning("临时工程文件清理失败。", {
          source: "temporary_project_cleanup",
          scope: { project_path: project.path },
          error,
        });
      }
    }
    const errors = results.flatMap((result) =>
      result.status === "rejected" ? [result.reason] : [],
    );
    if (errors.length > 0) throw new AggregateError(errors, "Project cleanup failed.");
  }

  private async close_projects(): Promise<void> {
    const results = await Promise.allSettled(
      [...this.projects.values()].map((project) => this.dispose_project(project, true)),
    );
    const errors = results.flatMap((result) =>
      result.status === "rejected" ? [result.reason] : [],
    );
    if (errors.length > 0) throw new AggregateError(errors, "Open project cleanup failed.");
  }

  /** GUI 启动后检查一次。CLI 使用已加载缓存。 */
  public start_model_catalog_check(): void {
    if (this.catalog_check !== null) return;
    this.catalog_check = this.modelCatalog.check((catalog, commit, signal) =>
      this.model.apply_catalog(catalog, commit, signal, () =>
        this.publish_event(MODEL_CATALOG_UPDATED_EVENT_TOPIC, this.modelCatalog.get_snapshot()),
      ),
    );
  }

  /**
   * 组合根释放运行态资源。Bootstrap 关闭数据库和日志。
   */
  /** 插件页只消费公开快照；读取前重新扫描插件根，使新插件无需重启即可出现。 */
  public async formatPluginSnapshot(): Promise<JsonRecord> {
    if (this.formatPlugins === null) return { available: false, plugins: [], diagnostics: [] };
    await this.formatPlugins.reload();
    return this.pluginSnapshotRecord();
  }
  /** 页面刷新要求入口代码也重新加载；旧宿主等待在途调用后释放。 */
  public async reloadFormatPlugins(): Promise<JsonRecord> {
    if (this.formatPlugins === null) return { available: false, plugins: [], diagnostics: [] };
    await this.formatPlugins.reload({ force: true });
    return this.pluginSnapshotRecord();
  }

  /** 启停只改变插件目录解释；被关闭插件的宿主会立即释放。 */
  public async setFormatPluginEnabled(body: JsonRecord): Promise<JsonRecord> {
    if (this.formatPlugins === null) throw new AppError("runtime.internal_invariant");
    const id = body["id"];
    const enabled = body["enabled"];
    if (typeof id !== "string" || id === "" || typeof enabled !== "boolean")
      throw new AppError("request.validation_failed", { public_details: { field: "id" } });
    await this.formatPlugins.set_enabled(id, enabled);
    return this.formatPluginSnapshot();
  }

  /** 列表与诊断的公开投影；目录扫描由调用方按需触发。 */
  private pluginSnapshotRecord(): JsonRecord {
    const service = this.formatPlugins;
    if (service === null) return { available: false, plugins: [], diagnostics: [] };
    return JSON.parse(JSON.stringify({ available: true, ...service.list() })) as JsonRecord;
  }

  /** 插件目录由用户维护；打开前创建，避免首次使用时缺失。 */
  public async openFormatPluginsFolder(): Promise<JsonRecord> {
    const directory = this.options.paths.get_user_data_path("plugins");
    default_native_fs.make_dir(directory);
    await this.options.openOutputFolder(directory);
    return { opened: true };
  }

  public async dispose(requests_drained?: Promise<void>): Promise<void> {
    const errors: unknown[] = [];

    this.modelCatalog.dispose();
    // Gateway 排空和模型测试取消必须同时开始，工程则保持可用直到在途请求结束。
    for (const result of await Promise.allSettled([
      requests_drained,
      this.globalGate.stop(),
      this.game_directory_operations.stop(),
      ...[...this.projects.values()].map((project) => project.gate.stop_project_writes()),
      this.model.dispose(),
      this.catalog_check,
    ])) {
      if (result.status === "rejected") errors.push(result.reason);
    }
    try {
      await this.close_projects();
    } catch (error) {
      errors.push(error);
    }
    this.request_pool.dispose();
    const worker_results = await Promise.allSettled([
      this.work_unit_worker_pool.dispose(),
      this.planning_worker_pool.dispose(),
      this.compute_worker_client.dispose(),
      this.game_prepare_worker.dispose(),
      this.formatPlugins?.dispose() ?? Promise.resolve(),
    ]);
    for (const result of worker_results) {
      if (result.status === "rejected") {
        errors.push(result.reason);
      }
    }
    for (const result of await Promise.allSettled([this.acp.dispose(), this.modelAuth.dispose()])) {
      if (result.status === "rejected") errors.push(result.reason);
    }
    if (errors.length > 0) {
      throw new AggregateError(errors, "Failed to close BackendServices resources.");
    }
  }
}
