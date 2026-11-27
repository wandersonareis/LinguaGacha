import { zh_cn_backups_page } from "../zh-CN/backups-page";
import type { LocaleMessageSchema } from "../../types";

export const ko_kr_backups_page = {
  title: "프로젝트 백업",
  description:
    "백업은 프로젝트 파일 외부에 저장되며 전체 .lg를 복원합니다. 복원 전에 안전 백업을 자동으로 만듭니다.",
  fields: {
    directory: "백업 폴더",
    count: "백업 수",
    empty: "아직 백업이 없습니다.",
    busy: "현재 작업이 끝난 후 백업을 복원하세요.",
    protected: "보호",
    anchor: "앵커",
  },
  action: {
    create: "지금 백업",
    restore: "복원",
  },
  reason: {
    manual: "수동",
    scheduled: "예약",
    before_restore: "복원 전",
    before_project_migration: "업그레이드 전",
    before_batch_translation: "일괄 번역 전",
    before_agent_apply: "Agent 쓰기 전",
    unknown: "알 수 없는 출처",
  },
  confirm: {
    restore_description:
      "현재 프로젝트를 {FILE}(으)로 교체할까요? 현재 내용이 덮어써지며, 복원 전에 안전 백업이 생성됩니다.",
  },
  feedback: {
    created: "백업을 만들었습니다",
    not_created: "백업이 비활성화되어 생성되지 않았습니다.",
    restoring: "프로젝트를 복원하는 중…",
    restored: "프로젝트를 복원하고 다시 열었습니다",
  },
} satisfies LocaleMessageSchema<typeof zh_cn_backups_page>;
