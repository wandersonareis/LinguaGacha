import { describe, expect, it } from "vitest";

import {
  build_project_execution_settings,
  parse_project_language_patch,
  parse_project_settings_patch,
  read_configured_backup_directory,
  read_configured_translation_path,
  read_project_language_settings,
  read_project_prefilter_settings,
  read_project_storage_settings,
  resolve_translation_save_mode,
} from "./project-settings";
import { normalize_setting_snapshot } from "./setting";

describe("项目设置", () => {
  it("历史项目逐字段兜底，已有语言保留", () => {
    expect(read_project_language_settings({})).toEqual({
      source_language: "JA",
      target_language: "ZH",
    });
    expect(read_project_language_settings({ target_language: " ko " })).toEqual({
      source_language: "JA",
      target_language: "KO",
    });
    expect(
      read_project_language_settings({
        source_language: "",
        prefilter_config: { source_language: "en" },
      }),
    ).toEqual({ source_language: "EN", target_language: "ZH" });
    expect(
      read_project_language_settings({ source_language: "ALL", target_language: "XX" }),
    ).toEqual({ source_language: "ALL", target_language: "ZH" });
  });

  it("预过滤开关优先读取 meta，再回退旧镜像", () => {
    expect(
      read_project_prefilter_settings({
        mtool_optimizer_enable: false,
        prefilter_config: {
          mtool_optimizer_enable: true,
          skip_duplicate_source_text_enable: false,
        },
      }),
    ).toEqual({ mtool_optimizer_enable: false, skip_duplicate_source_text_enable: false });
  });

  it("请求边界拒绝未知字段与不支持的语言", () => {
    expect(parse_project_language_patch({ target_language: "zh-hant" })).toEqual({
      target_language: "ZH-HANT",
    });
    expect(() => parse_project_language_patch({ target_language: "ALL" })).toThrow();
    expect(() => parse_project_language_patch({ source_language: 1 })).toThrow();
    expect(() => parse_project_language_patch({ app_language: "ZH" })).toThrow();
  });

  it("工程存储设置逐字段兜底并修剪路径", () => {
    expect(read_project_storage_settings({})).toEqual({
      translation_save_mode: null,
      translation_fixed_path: "",
      project_backup_directory: "",
    });
    expect(
      read_project_storage_settings({
        translation_save_mode: "FIXED",
        translation_fixed_path: " E:/translations ",
        project_backup_directory: "E:/backups",
      }),
    ).toEqual({
      translation_save_mode: "FIXED",
      translation_fixed_path: "E:/translations",
      project_backup_directory: "E:/backups",
    });
    expect(
      read_project_storage_settings({
        translation_save_mode: "UNKNOWN",
        translation_fixed_path: 1,
        project_backup_directory: null,
      }),
    ).toEqual({
      translation_save_mode: null,
      translation_fixed_path: "",
      project_backup_directory: "",
    });
  });

  it("工程设置补丁同时接纳语言与存储字段，空值不覆盖", () => {
    expect(
      parse_project_settings_patch({
        translation_save_mode: "FIXED",
        translation_fixed_path: " E:/out ",
        project_backup_directory: "",
      }),
    ).toEqual({
      languages: {},
      storage: {
        translation_save_mode: "FIXED",
        translation_fixed_path: "E:/out",
        project_backup_directory: "",
      },
    });
    expect(parse_project_settings_patch({ target_language: "zh-hant" })).toEqual({
      languages: { target_language: "ZH-HANT" },
      storage: {},
    });
    expect(() => parse_project_settings_patch({ translation_save_mode: "BAD" })).toThrow();
    expect(() => parse_project_settings_patch({ translation_fixed_path: 1 })).toThrow();
    expect(() => parse_project_settings_patch({ unknown: true })).toThrow();
  });

  it("固定目录与保存模式优先工程覆盖，再回退应用默认", () => {
    const app = normalize_setting_snapshot({
      translation_save_mode: "PROJECT",
      translation_fixed_path: "E:/app-translations",
      project_backup_directory: "E:/app-backups",
    });
    const empty = read_project_storage_settings({});
    expect(resolve_translation_save_mode(empty, app)).toBe("PROJECT");
    expect(read_configured_translation_path(empty, app)).toBe("E:/app-translations");
    expect(read_configured_backup_directory(empty, app)).toBe("E:/app-backups");

    const override = read_project_storage_settings({
      translation_save_mode: "FIXED",
      translation_fixed_path: "E:/project-translations",
      project_backup_directory: "E:/project-backups",
    });
    expect(resolve_translation_save_mode(override, app)).toBe("FIXED");
    expect(read_configured_translation_path(override, app)).toBe("E:/project-translations");
    expect(read_configured_backup_directory(override, app)).toBe("E:/project-backups");
  });

  it("执行快照组合应用设置与项目语言，应用设置不提供语言", () => {
    const settings = build_project_execution_settings(
      { source_language: "KO", request_timeout: 30 },
      { source_language: "EN", target_language: "DE" },
    );
    expect(settings).toMatchObject({
      source_language: "EN",
      target_language: "DE",
      request_timeout: 30,
    });
  });
});
