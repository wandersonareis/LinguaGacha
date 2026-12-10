import { zh_cn_backups_page } from "../zh-CN/backups-page";
import type { LocaleMessageSchema } from "../../types";

export const vi_vn_backups_page = {
  title: "Sao lưu dự án",
  description:
    "Bản sao lưu nằm ngoài tệp dự án và khôi phục toàn bộ .lg. Một bản sao lưu an toàn sẽ được tạo trước khi khôi phục.",
  fields: {
    directory: "Thư mục sao lưu",
    count: "Số bản sao lưu",
    empty: "Chưa có bản sao lưu nào.",
    busy: "Hãy kết thúc tác vụ hiện tại trước khi khôi phục bản sao lưu.",
    protected: "Được bảo vệ",
    anchor: "Neo",
  },
  action: {
    create: "Sao lưu ngay",
    restore: "Khôi phục",
  },
  reason: {
    manual: "Thủ công",
    scheduled: "Theo lịch",
    before_restore: "Trước khi khôi phục",
    before_project_migration: "Trước khi nâng cấp",
    before_batch_translation: "Trước khi dịch hàng loạt",
    before_agent_apply: "Trước khi Agent ghi dữ liệu",
    unknown: "Nguồn không xác định",
  },
  confirm: {
    restore_description:
      "Thay thế dự án hiện tại bằng {FILE}? Nội dung hiện tại sẽ bị ghi đè và một bản sao lưu an toàn sẽ được tạo trước đó.",
  },
  feedback: {
    created: "Đã tạo bản sao lưu",
    not_created: "Tính năng sao lưu đã tắt; chưa tạo bản sao lưu.",
    restoring: "Đang khôi phục dự án…",
    restored: "Dự án đã được khôi phục và mở lại",
  },
} satisfies LocaleMessageSchema<typeof zh_cn_backups_page>;
