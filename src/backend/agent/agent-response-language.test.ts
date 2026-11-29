import { describe, expect, it } from "vitest";

import {
  format_agent_response_language_directive,
  resolve_agent_response_language,
} from "./agent-response-language";

describe("Agent 回复语言指令", () => {
  it.each([
    ["ZH", "ZH (中文)"],
    ["JA", "JA (日本語)"],
    ["KO", "KO (한국어)"],
    ["EN", "EN (English)"],
    ["DE", "DE (Deutsch)"],
    ["PT", "PT (Português)"],
  ] as const)("%s 解析为 %s", (app_language, expected) => {
    expect(resolve_agent_response_language(app_language)).toBe(expected);
  });

  it("未知与缺失值沿用应用语言的归一化回退", () => {
    expect(resolve_agent_response_language("unknown")).toBe("ZH (中文)");
    expect(resolve_agent_response_language(undefined)).toBe("ZH (中文)");
    expect(resolve_agent_response_language(" en ")).toBe("EN (English)");
  });

  it("指令只约束对话输出，不改写译文、文件与术语的语言", () => {
    const directive = format_agent_response_language_directive("PT (Português)");
    expect(directive).toContain("# Response language");
    expect(directive).toContain("PT (Português)");
    expect(directive).toContain("regardless of the language of the user's input");
    expect(directive).toContain("Keep translated content, file writes and terminology unchanged.");
    expect(directive).not.toContain("{{agent_personality}}");
  });
});
