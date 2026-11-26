import { useEffect, useRef, useState } from "react";

import { api_fetch } from "@frontend/app/desktop/desktop-api";

type DirectoryAvailabilityResponse = { available?: unknown };

/**
 * 只校验设置页展示的固定目录是否仍可用。
 * 空路径和关闭的校验不产生请求；请求失败保持未知，避免把网络故障显示成目录错误。
 */
export function useDirectoryAvailability(path: string, enabled: boolean): boolean | null {
  const [available, set_available] = useState<boolean | null>(null);
  const request_id_ref = useRef(0);

  useEffect(() => {
    const request_id = ++request_id_ref.current;
    if (!enabled || path.trim() === "") {
      set_available(null);
      return;
    }
    let active = true;
    void api_fetch<DirectoryAvailabilityResponse>("/api/settings/directory/available", { path })
      .then((payload) => {
        if (!active || request_id !== request_id_ref.current) return;
        set_available(
          payload.available === true ? true : payload.available === false ? false : null,
        );
      })
      .catch(() => {
        if (active && request_id === request_id_ref.current) set_available(null);
      });
    return () => {
      active = false;
    };
  }, [enabled, path]);

  return available;
}
