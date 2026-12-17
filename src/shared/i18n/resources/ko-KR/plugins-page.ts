import { zh_cn_plugins_page } from "../zh-CN/plugins-page";
import type { LocaleMessageSchema } from "../../types";

export const ko_kr_plugins_page = {
  title: "형식 플러그인",
  description:
    "플러그인은 별도 프로세스에서 실행되며 통제된 인터페이스로만 파일에 접근합니다. 신뢰할 수 있는 타사 플러그인만 활성화하세요.",
  action: {
    enable: "활성화",
    disable: "비활성화",
    reload: "새로 고침",
    open_folder: "플러그인 폴더 열기",
  },
  builtin: "내장",
  third_party: "타사",
  enabled: "활성",
  disabled: "비활성",
  empty: "플러그인이 없습니다.",
  unavailable: "플러그인 호스트를 사용할 수 없습니다. 먼저 build:plugins를 실행하세요.",
  diagnostics: "로드되지 않은 플러그인",
  confirm_enable:
    "타사 플러그인 {NAME}을(를) 활성화할까요? 플러그인은 격리된 프로세스에서 코드를 실행하고 네트워크에 접근할 수 있습니다.",
  feedback: {
    enabled: "플러그인을 활성화했습니다",
    disabled: "플러그인을 비활성화했습니다",
    opened: "플러그인 폴더를 열었습니다",
  },
} satisfies LocaleMessageSchema<typeof zh_cn_plugins_page>;
