import { PROJECT_FILE_EXTENSION } from "@shared/project/project-file";
import { is_portable_file_name } from "@shared/utils/file-name";

/** 去掉用户输入中重复的 `.lg` 后缀；扩展名统一由创建流程追加。 */
export function normalize_project_name(value: string): string {
  const trimmed = value.trim();
  return trimmed.toLowerCase().endsWith(PROJECT_FILE_EXTENSION)
    ? trimmed.slice(0, -PROJECT_FILE_EXTENSION.length).trimEnd()
    : trimmed;
}

/** 空名称表示沿用自动生成的名称，其余沿用可移植文件名约束。 */
export function is_project_name_valid(value: string): boolean {
  return value === "" || is_portable_file_name(value);
}

/** 用户名称优先，留空时回退到本次创建的默认名称。 */
export function build_project_file_name(value: string, fallback_name: string): string {
  return `${normalize_project_name(value) || fallback_name}${PROJECT_FILE_EXTENSION}`;
}
