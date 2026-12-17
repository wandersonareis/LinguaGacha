import { describe, expect, it } from "vitest";
import {
  build_project_execution_settings,
  parse_project_language_patch,
  parse_project_settings_patch,
  read_configured_backup_directory,
  read_configured_translation_path,
  read_project_language_settings,
  read_project_settings,
  read_project_storage_settings,
  resolve_translation_save_mode,
} from "./project-settings";

describe("项目设置", () => {
  it("历史项目逐字段回退并优先 meta 开关，执行快照以项目语言覆盖应用设置", () => {
    expect(
      read_project_language_settings({
        source_language: "",
        target_language: " ko ",
        prefilter_config: { source_language: "en" },
      }),
    ).toEqual({ source_language: "EN", target_language: "KO" });
    expect(
      read_project_language_settings({ source_language: "ALL", target_language: "XX" }),
    ).toEqual({
      source_language: "ALL",
      target_language: "ZH",
    });
    expect(
      read_project_settings({
        mtool_optimizer_enable: false,
        prefilter_config: { mtool_optimizer_enable: true },
      }),
    ).toEqual({
      source_language: "JA",
      target_language: "ZH",
      mtool_optimizer_enable: false,
      translation_save_mode: null,
      translation_fixed_path: "",
      project_backup_directory: "",
    });

    expect(
      build_project_execution_settings(
        { source_language: "KO", request_timeout: 30 },
        { source_language: "EN", target_language: "DE" },
      ),
    ).toMatchObject({ source_language: "EN", target_language: "DE", request_timeout: 30 });
  });

  it("请求补丁边界拒绝未知字段、非法类型与不支持的语言", () => {
    expect(parse_project_language_patch({ target_language: "zh-hant" })).toEqual({
      target_language: "ZH-HANT",
    });
    expect(parse_project_settings_patch({ mtool_optimizer_enable: false })).toEqual({
      mtool_optimizer_enable: false,
    });
    expect(() => parse_project_language_patch({ mtool_optimizer_enable: false })).toThrow();
    for (const bad of [
      { target_language: "ALL" },
      { source_language: 1 },
      { app_language: "ZH" },
      { mtool_optimizer_enable: 0 },
    ]) {
      expect(() => parse_project_settings_patch(bad)).toThrow();
    }
  });

  it("读取工程存储覆盖，空值和损坏值回退应用默认", () => {
    expect(
      read_project_storage_settings({
        translation_save_mode: "FIXED",
        translation_fixed_path: " E:/out ",
        project_backup_directory: " E:/bak ",
      }),
    ).toEqual({
      translation_save_mode: "FIXED",
      translation_fixed_path: "E:/out",
      project_backup_directory: "E:/bak",
    });
    expect(
      read_project_storage_settings({
        translation_save_mode: "BAD",
        translation_fixed_path: 1,
        project_backup_directory: null,
      }),
    ).toEqual({
      translation_save_mode: null,
      translation_fixed_path: "",
      project_backup_directory: "",
    });
    expect(
      resolve_translation_save_mode(
        { translation_save_mode: null },
        { translation_save_mode: "FIXED" },
      ),
    ).toBe("FIXED");
    expect(
      read_configured_translation_path(
        { translation_fixed_path: "" },
        { translation_fixed_path: "E:/app" },
      ),
    ).toBe("E:/app");
    expect(read_configured_backup_directory({ project_backup_directory: "" })).toBe("");
  });

  it("工程设置补丁接受存储字段并拒绝非法值", () => {
    expect(
      parse_project_settings_patch({
        translation_save_mode: null,
        translation_fixed_path: " E:/out ",
        project_backup_directory: " E:/bak ",
      }),
    ).toEqual({
      translation_save_mode: null,
      translation_fixed_path: "E:/out",
      project_backup_directory: "E:/bak",
    });
    expect(parse_project_settings_patch({ translation_save_mode: "MANUAL" })).toEqual({
      translation_save_mode: "MANUAL",
    });
    expect(() => parse_project_settings_patch({ translation_save_mode: "BAD" })).toThrow();
    expect(() => parse_project_settings_patch({ project_backup_directory: 1 })).toThrow();
    expect(() => parse_project_language_patch({ translation_fixed_path: "E:/out" })).toThrow();
  });
});
