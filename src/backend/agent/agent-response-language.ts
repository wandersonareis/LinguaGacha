import { APP_LANGUAGE_DEFINITIONS, normalize_app_language } from "../../domain/app-language";

const RESPONSE_LANGUAGE_SECTION = "# Response language";

/** 会话创建时固定的应用语言，沿用应用语言声明，不另设编码表。 */
export function resolve_agent_response_language(app_language: unknown): string {
  const language = normalize_app_language(app_language);
  const definition = APP_LANGUAGE_DEFINITIONS.find(({ code }) => code === language)!;
  return `${definition.code} (${definition.name})`;
}

/**
 * 只约束面向用户的对话输出。
 * 内置宪章和技能为中文正文，因此显式排除提示词与工程材料对回复语言的影响。
 */
export function format_agent_response_language_directive(language: string): string {
  return [
    RESPONSE_LANGUAGE_SECTION,
    `Reply to the user in ${language} in every user-facing message, progress update and question, regardless of the language of the user's input, the system prompt, skills or project files. Keep translated content, file writes and terminology unchanged.`,
  ].join("\n");
}
