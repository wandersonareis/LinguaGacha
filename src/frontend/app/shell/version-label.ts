/** 宿主版本统一带一个 v 前缀供标题展示。 */
export function format_version_label(version: string): string {
  return /^v/iu.test(version) ? version : `v${version}`;
}
