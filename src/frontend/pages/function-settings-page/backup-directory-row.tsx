import type { JSX } from "react";

import { DirectoryPathField } from "@frontend/pages/function-settings-page/directory-path-field";
import { SettingCardRow } from "@frontend/widgets/setting-card-row/setting-card-row";

type BackupDirectoryRowProps = {
  title: string;
  description: string;
  path: string;
  choose_label: string;
  invalid_message: string;
  pending: boolean;
  invalid: boolean;
  scope_label: string;
  on_choose: () => Promise<void>;
};

/** 用户定时备份目录属于当前工程；空值或不可用时按级回退。 */
export function BackupDirectoryRow(props: BackupDirectoryRowProps): JSX.Element {
  return (
    <SettingCardRow
      action_width="content"
      title={props.title}
      title_suffix={<span className="function-settings-page__scope">{props.scope_label}</span>}
      description={props.description}
      action={
        <DirectoryPathField
          aria_label={props.title}
          path={props.path}
          choose_label={props.choose_label}
          pending={props.pending}
          invalid={props.invalid}
          invalid_message={props.invalid_message}
          on_choose={() => void props.on_choose()}
        />
      }
    />
  );
}
