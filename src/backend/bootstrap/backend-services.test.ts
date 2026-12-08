import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { work_unit_dispose_mock, planning_dispose_mock } = vi.hoisted(() => {
  return {
    work_unit_dispose_mock: vi.fn(async () => undefined),
    planning_dispose_mock: vi.fn(async () => undefined),
  };
});

vi.mock("../batch-translation/work-unit/translation-worker-pool", () => {
  return {
    // 用关闭回调观察翻译线程池的收尾。
    TranslationWorkerPool: class {
      public dispose = work_unit_dispose_mock;
    },
  };
});

vi.mock("../batch-translation/planning/planning-worker-pool", () => {
  return {
    // 用关闭回调观察规划线程池的收尾。
    PlanningWorkerPool: class {
      public dispose = planning_dispose_mock;
    },
  };
});

import { BackendServices } from "./backend-services";
import type { BackendServicesOptions } from "./backend-services";
import { ComputeWorkerClient } from "../worker/compute-worker-client";

const TEST_APP_ROOT = "E:/linguagacha-backend-test";

/** 组合根读取随包资源，关闭测试替换外部服务。 */
function create_backend_services_options(): BackendServicesOptions {
  return {
    fontsDirectory: "E:/resources/fonts",
    paths: {
      get_builtin_path: (...parts: string[]) => path.resolve("builtin", ...parts),
      get_app_root: () => TEST_APP_ROOT,
      get_builtin_root: () => "E:/app.asar/builtin",
      get_user_data_path: (name: string) => `E:/UserData/${name}`,
      get_user_data_dir: () => "E:/UserData",
      get_agent_workspace_root_dir: () => "E:/UserData/workspace",
    },
    metadata: {
      build_linguagacha_user_agent: vi.fn(() => "LinguaGacha/Test"),
      read_version_or_default: vi.fn(() => "1.2.3"),
    },
    appSettingService: {
      save_setting: vi.fn(),
      read_setting: () => ({ app_language: "zh-CN" }),
      set_stream_publisher: vi.fn(),
      update_app_settings: vi.fn((request) => ({ settings: request })),
    },
    database: {},
    logManager: {
      warning: vi.fn(),
      error: vi.fn(),
      info: vi.fn(),
    },
    publishEvent: vi.fn(),
    openOutputFolder: vi.fn(),
    workerExecution: { kind: "in_process" },
  } as unknown as BackendServicesOptions;
}

describe("BackendServices", () => {
  beforeEach(() => {
    work_unit_dispose_mock.mockClear();
    planning_dispose_mock.mockClear();
  });

  it("后台目录检查只启动一次，关闭时释放共享资源", async () => {
    const options = create_backend_services_options();
    const compute_worker_dispose = vi.spyOn(ComputeWorkerClient.prototype, "dispose");
    const services = new BackendServices(options);
    const check = vi.spyOn(services.modelCatalog, "check").mockResolvedValue();
    services.start_model_catalog_check();
    services.start_model_catalog_check();
    expect(check).toHaveBeenCalledOnce();

    await services.dispose();

    expect(work_unit_dispose_mock).toHaveBeenCalledTimes(1);
    expect(planning_dispose_mock).toHaveBeenCalledTimes(1);
    expect(compute_worker_dispose).toHaveBeenCalledTimes(1);
    check.mockRestore();
    compute_worker_dispose.mockRestore();
  });

  it("工程列表不克隆对话快照", async () => {
    const services = new BackendServices(create_backend_services_options());
    const session_snapshot = vi.fn(() => ({ chatId: "large-chat" }));
    vi.spyOn(services, "project_snapshot").mockReturnValue({
      project: { projectId: "project-1" },
    });
    const project = {
      id: "project-1",
      path: "E:/project-1.lg",
      agent: { session_snapshot },
      batchTasks: { build_snapshot: () => ({ revision: 1 }) },
      summary: { read_translation_stats: () => ({ stats: { total_items: 0 } }) },
    } as never;
    services.projects.add(project);

    const receipt = services.list_projects();

    expect(receipt.projects).toEqual([
      expect.objectContaining({ project: expect.objectContaining({ projectId: "project-1" }) }),
    ]);
    expect(receipt).not.toHaveProperty("projects.0.agent_snapshot");
    expect(session_snapshot).not.toHaveBeenCalled();
    services.projects.remove(project);
    await services.dispose();
  });

  it("一个执行池快速失败时仍等待其余执行池释放完毕再汇总异常", async () => {
    const dispose_failure = new Error("work unit dispose failed");
    work_unit_dispose_mock.mockRejectedValueOnce(dispose_failure);
    let release_planning_dispose: () => void = () => undefined;
    const planning_dispose_block = new Promise<void>((resolve) => {
      release_planning_dispose = resolve;
    });
    planning_dispose_mock.mockImplementationOnce(async () => {
      await planning_dispose_block;
      return undefined;
    });
    const services = new BackendServices(create_backend_services_options());
    let dispose_settled = false;
    const disposing = services.dispose().then(
      () => {
        dispose_settled = true;
        return { error: null };
      },
      (error: unknown) => {
        dispose_settled = true;
        return { error };
      },
    );

    try {
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(work_unit_dispose_mock).toHaveBeenCalledTimes(1);
      expect(planning_dispose_mock).toHaveBeenCalledTimes(1);
      expect(dispose_settled).toBe(false);
    } finally {
      release_planning_dispose();
    }

    const result = await disposing;
    expect(result.error).toBeInstanceOf(AggregateError);
    expect((result.error as AggregateError).errors).toEqual([dispose_failure]);
  });

  it("备份接口转交独立模块，恢复只接纳空闲工程", async () => {
    const services = new BackendServices(create_backend_services_options());
    const project = { id: "p1", path: "E:/demo.lg", gate: { busy: false } };
    services.projects.add(project as never);
    const busy = { id: "p2", path: "E:/busy.lg", gate: { busy: true } };
    services.projects.add(busy as never);

    const create = vi.spyOn(services.projectBackups, "create").mockResolvedValue({
      file: "2026-01-01_manual.lg.zip",
    } as never);
    const describe = vi
      .spyOn(services.projectBackups, "describe")
      .mockResolvedValue({ directory: "E:/backups", latest: null, count: 0 });
    const list = vi.spyOn(services.projectBackups, "list").mockResolvedValue([]);

    await expect(services.create_project_backup({ projectId: "p1" })).resolves.toEqual({
      backup: { file: "2026-01-01_manual.lg.zip" },
      directory: "E:/backups",
      latest: null,
      count: 0,
      backups: [],
    });
    expect(create).toHaveBeenCalledWith("E:/demo.lg", "manual", { protected: false });
    await expect(services.list_project_backups({ projectId: "p1" })).resolves.toEqual({
      directory: "E:/backups",
      latest: null,
      count: 0,
      backups: [],
    });

    await expect(
      services.restore_project_backup({ projectId: "p2", file: "x.lg.zip" }),
    ).rejects.toMatchObject({ code: "runtime.busy" });
    await expect(services.restore_project_backup({ projectId: "p1" })).rejects.toMatchObject({
      code: "request.validation_failed",
    });
    expect(describe).toHaveBeenCalledTimes(2);
    expect(list).toHaveBeenCalledTimes(2);
  });

  it("风险操作保护点复用独立备份入口", async () => {
    const services = new BackendServices(create_backend_services_options());
    const create = vi.spyOn(services.projectBackups, "create").mockResolvedValue(null);
    await services.create_safety_backup("E:/demo.lg", "before-batch-translation");
    expect(create).toHaveBeenCalledWith("E:/demo.lg", "before-batch-translation");
  });
});
