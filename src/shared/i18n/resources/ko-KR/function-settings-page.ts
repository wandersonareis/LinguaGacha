import type { zh_cn_function_settings_page } from "../zh-CN/function-settings-page";
import type { LocaleMessageSchema } from "../../types";
export const ko_kr_function_settings_page = {
  title: "기능 설정",
  fields: {
    preceding_lines_threshold: {
      title: "참고할 앞선 문맥의 항목 수",
      description:
        "각 작업에 참고용으로 포함할 앞선 문맥의 텍스트 항목 수를 설정합니다. 토큰 사용량이 증가합니다. 기본적으로 비활성화됩니다.",
    },
    following_lines_threshold: {
      title: "참고할 뒤따르는 문맥의 항목 수",
      description:
        "각 작업에 참고용으로 포함할 뒤따르는 문맥의 텍스트 항목 수를 설정합니다. 토큰 사용량이 증가합니다. 기본적으로 비활성화됩니다.",
    },
    request_timeout: {
      title: "요청 제한 시간",
      description:
        "모델 응답을 기다리는 최대 시간(초)입니다. 시간 내에 응답이 없으면 작업을 실패로 처리합니다",
    },
    project_backup_interval_hours: {
      title: "사용자 백업 간격(시간)",
      description:
        "앱이 열려 있는 동안 N시간마다 전체 .lg를 사용자 백업 폴더에 저장합니다. 최후의 수단이며 자동 정리가 없습니다. 앱이 닫혀 있으면 다음 실행까지 기다립니다.",
    },
    project_backup_directory: {
      title: "사용자 백업 폴더",
      description:
        "프로젝트별로 따로 설정할 수 있습니다. 비어 있거나 사용할 수 없으면 앱 기본값으로, 기본값도 비어 있으면 .lg 폴더를 사용합니다. 전체 .lg만 복사하며 userdata, 스킬, 워크스페이스는 포함하지 않습니다.",
      choose: "폴더 선택",
    },
    project_snapshot_limit: {
      title: "프로젝트 자동 스냅샷 수",
      description:
        "Agent 변경, 스크립트, 일괄 번역 또는 프로젝트 마이그레이션 전에 프로젝트 스냅샷을 자동으로 저장하여 치명적인 스크립트 오편집 후 번역을 복구할 수 있게 합니다. 0이면 비활성화됩니다",
    },
    project_save_mode: {
      title: "프로젝트 파일 저장 위치",
      description: "새 프로젝트를 만들 때 프로젝트 파일을 저장할 위치를 설정합니다",
      options: {
        manual: "매번 직접 선택",
        fixed: "지정 폴더",
        source: "원본 파일과 같은 폴더",
      },
    },
    translation_save_mode: {
      title: "번역 결과물 저장 위치",
      description:
        "현재 프로젝트에서 번역 결과물을 내보낼 위치를 설정합니다. 재정의가 없으면 앱 기본값을 사용합니다",
      choose: "폴더 선택",
      options: {
        manual: "매번 직접 선택",
        fixed: "지정 폴더",
        project: "프로젝트 파일과 같은 폴더",
      },
    },
    output_folder_open_on_finish: {
      title: "내보내기 완료 후 출력 폴더 열기",
      description: "번역 결과물을 성공적으로 내보낸 후 출력 폴더를 자동으로 엽니다",
    },
  },
  scope: {
    current_project: "현재 프로젝트",
    default: "앱 기본값",
  },
  feedback: {
    preceding_lines_threshold_invalid:
      "참고할 앞선 문맥의 항목 수는 0에서 9999999 사이의 정수여야 합니다 …",
    following_lines_threshold_invalid:
      "참고할 뒤따르는 문맥의 항목 수는 0에서 9999999 사이의 정수여야 합니다 …",
    request_timeout_invalid: "요청 제한 시간에 유효한 범위의 숫자를 입력해 주세요 …",
    project_snapshot_limit_invalid: "자동 프로젝트 스냅샷 수는 0에서 20 사이의 정수여야 합니다 …",
    project_backup_interval_hours_invalid: "사용자 백업 간격은 1에서 24 사이의 정수여야 합니다 …",
    pick_backup_directory_failed: "백업 폴더를 선택하지 못했습니다 …",
    pick_directory_failed: "폴더를 선택하지 못했습니다. 지정 저장 폴더를 다시 선택해 주세요 …",
    fixed_directory_unavailable:
      "폴더를 사용할 수 없습니다. 내보내기는 앱 기본값 또는 프로젝트 폴더로 대체됩니다 …",
    backup_directory_unavailable:
      "백업 폴더를 사용할 수 없습니다. 백업은 앱 기본값 또는 프로젝트 폴더로 대체됩니다 …",
  },
} satisfies LocaleMessageSchema<typeof zh_cn_function_settings_page>;
