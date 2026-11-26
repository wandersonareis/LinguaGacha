import type { JSX, ReactNode } from "react";

import { SettingCardRow } from "@frontend/widgets/setting-card-row/setting-card-row";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@frontend/shadcn/select";

type Props = {
  title: string;
  description: string;
  options: { value: string; label: string }[];
  mode: string;
  fixed_path: string;
  busy: boolean;
  scope_label?: string;
  directory_field?: ReactNode;
  on_mode_change: (value: string) => void;
};

/** 两类保存位置共用选择器；带目录字段时由调用方提供校验后的输入。 */
export function SaveLocationRow(props: Props): JSX.Element {
  const show_path_in_description =
    props.directory_field === undefined && props.mode === "FIXED" && props.fixed_path !== "";
  return (
    <SettingCardRow
      className="function-settings-page__save-location-row"
      action_width="content"
      title={props.title}
      title_suffix={
        props.scope_label === undefined ? undefined : (
          <span className="function-settings-page__scope">{props.scope_label}</span>
        )
      }
      description={
        show_path_in_description ? `${props.description}\n${props.fixed_path}` : props.description
      }
      action={
        <div className="function-settings-page__save-location-control">
          <Select
            items={props.options}
            value={props.mode}
            disabled={props.busy}
            onValueChange={(value) => {
              if (value !== null) props.on_mode_change(value);
            }}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {props.options.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
          {props.directory_field}
        </div>
      }
    />
  );
}
