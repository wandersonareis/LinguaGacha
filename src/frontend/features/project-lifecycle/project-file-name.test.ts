import { describe, expect, it } from "vitest";

import { build_project_file_name, normalize_project_name } from "./project-file-name";

describe("normalize_project_name", () => {
  it("去除首尾空白与重复的 .lg 后缀", () => {
    expect(normalize_project_name("  Meu Projeto  ")).toBe("Meu Projeto");
    expect(normalize_project_name("Meu Projeto.lg")).toBe("Meu Projeto");
    expect(normalize_project_name("Meu Projeto.LG")).toBe("Meu Projeto");
    expect(normalize_project_name("Meu Projeto.lg ")).toBe("Meu Projeto");
  });

  it("只去掉一个末尾扩展名，保留名称中的其它点号", () => {
    expect(normalize_project_name("Game.v1.2")).toBe("Game.v1.2");
    expect(normalize_project_name("Game.v1.2.lg")).toBe("Game.v1.2");
  });
});

describe("build_project_file_name", () => {
  it("用户名称优先并补上 .lg", () => {
    expect(build_project_file_name("Meu Projeto", "fallback")).toBe("Meu Projeto.lg");
    expect(build_project_file_name("Meu Projeto.lg", "fallback")).toBe("Meu Projeto.lg");
  });

  it("留空时使用默认名称", () => {
    expect(build_project_file_name("", "lg_project_20251120_153701")).toBe(
      "lg_project_20251120_153701.lg",
    );
    expect(build_project_file_name("   ", "fallback")).toBe("fallback.lg");
  });
});
