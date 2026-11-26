import { type JSX, useId } from "react";

import { Input } from "@frontend/shadcn/input";
import { AppButton } from "@frontend/widgets/app-button";

type DirectoryPathFieldProps = {
  aria_label: string;
  path: string;
  choose_label: string;
  pending: boolean;
  invalid: boolean;
  invalid_message: string;
  on_choose: () => void;
};

/** 固定目录只做展示和原生选择；不可用时只读并给出标准内联错误。 */
export function DirectoryPathField(props: DirectoryPathFieldProps): JSX.Element {
  const error_id = useId();
  return (
    <div className="function-settings-page__directory-field">
      <div className="function-settings-page__backup-directory">
        <Input
          readOnly
          aria-label={props.aria_label}
          aria-invalid={props.invalid || undefined}
          aria-describedby={props.invalid ? error_id : undefined}
          value={props.path}
          placeholder="…"
          className="function-settings-page__backup-directory-input"
        />
        <AppButton
          type="button"
          variant="outline"
          size="sm"
          disabled={props.pending}
          onClick={props.on_choose}
        >
          {props.choose_label}
        </AppButton>
      </div>
      {props.invalid ? (
        <p id={error_id} className="function-settings-page__directory-error">
          {props.invalid_message}
        </p>
      ) : null}
    </div>
  );
}
