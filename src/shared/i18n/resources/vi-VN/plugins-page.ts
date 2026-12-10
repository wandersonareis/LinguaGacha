import { zh_cn_plugins_page } from "../zh-CN/plugins-page";
import type { LocaleMessageSchema } from "../../types";

export const vi_vn_plugins_page = {
  title: "Plugin định dạng",
  description:
    "Plugin chạy trong tiến trình biệt lập, chỉ đọc/ghi tệp qua giao diện được kiểm soát. Hãy xác nhận nguồn đáng tin cậy trước khi bật plugin của bên thứ ba.",
  action: {
    enable: "Bật",
    disable: "Tắt",
    reload: "Làm mới",
    open_folder: "Mở thư mục plugin",
  },
  builtin: "Đi kèm",
  third_party: "Bên thứ ba",
  enabled: "Đã bật",
  disabled: "Đã tắt",
  empty: "Không có plugin trong thư mục plugin.",
  unavailable: "Host plugin không khả dụng, hãy chạy build:plugins trước.",
  diagnostics: "Plugin chưa tải",
  confirm_enable:
    "Bật plugin bên thứ ba {NAME}? Plugin có thể chạy mã trong tiến trình biệt lập và truy cập mạng.",
  feedback: {
    enabled: "Đã bật plugin",
    disabled: "Đã tắt plugin",
    opened: "Đã mở thư mục plugin",
  },
} satisfies LocaleMessageSchema<typeof zh_cn_plugins_page>;
