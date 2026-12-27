import type { TimestampFormat } from "@t3tools/contracts/settings";
import { T, useGT } from "gt-react";
import { useId, useState, type ComponentProps } from "react";

import { formatTimeOfDay } from "../../timestampFormat";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { PopoverPopup, PopoverTitle } from "../ui/popover";
import { draftTimeText, isAhead, quickDraftTimes, resolveDraftTime } from "./draftTime";

/** Asks when a draft goes out, in this computer's time zone. */
export function SendTimePopup({
  sendAt,
  timestampFormat,
  isSaving,
  onSave,
  onRemoveTime,
  onCancel,
  ...props
}: {
  readonly sendAt: string | null;
  readonly timestampFormat: TimestampFormat;
  readonly isSaving: boolean;
  readonly onSave: (sendAt: string) => void;
  /** Set for a draft that has a time. */
  readonly onRemoveTime?: (() => void) | undefined;
  readonly onCancel: () => void;
} & Pick<ComponentProps<typeof PopoverPopup>, "anchor" | "finalFocus">) {
  return (
    <PopoverPopup side="top" align="end" className="max-w-[calc(100vw-1rem)]" {...props}>
      <SendTimeForm
        sendAt={sendAt}
        timestampFormat={timestampFormat}
        isSaving={isSaving}
        onSave={onSave}
        onRemoveTime={onRemoveTime}
        onCancel={onCancel}
      />
    </PopoverPopup>
  );
}

function SendTimeForm(props: {
  readonly sendAt: string | null;
  readonly timestampFormat: TimestampFormat;
  readonly isSaving: boolean;
  readonly onSave: (sendAt: string) => void;
  readonly onRemoveTime: (() => void) | undefined;
  readonly onCancel: () => void;
}) {
  const gt = useGT();
  const id = useId();
  const { timestampFormat } = props;
  const [opened] = useState(() => new Date());
  const quick = quickDraftTimes(opened);
  const [text, setText] = useState(() =>
    draftTimeText(isAhead(props.sendAt, opened) ? new Date(props.sendAt) : quick.tomorrow),
  );
  const [problem, setProblem] = useState<ReturnType<typeof resolveDraftTime>["problem"]>();
  const change = (next: string) => {
    setText(next);
    setProblem(undefined);
  };
  const save = () => {
    if (props.isSaving) return;
    const time = resolveDraftTime(text, new Date());
    if (time.problem === undefined) props.onSave(time.sendAt);
    else setProblem(time.problem);
  };
  const quickChoice = (label: string, at: Date) => (
    <Button
      size="xs"
      variant="outline"
      disabled={at <= opened}
      onClick={() => change(draftTimeText(at))}
    >
      {label}
    </Button>
  );
  return (
    <div
      className="flex flex-col gap-2.5"
      onKeyDown={(event) => {
        if (event.key !== "Enter" || (event.target as Element).tagName !== "INPUT") return;
        event.preventDefault();
        if (!event.repeat) save();
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <PopoverTitle id={id}>
          <T>Send at</T>
        </PopoverTitle>
        <Input
          // Browsers show the date and the hours by their own language, so 24-hour needs a text field.
          {...(timestampFormat === "24-hour"
            ? { type: "text", value: text, placeholder: "2026-12-28 09:00", autoComplete: "off" }
            : { type: "datetime-local", value: text.replace(" ", "T") })}
          nativeInput
          autoFocus
          className={timestampFormat === "24-hour" ? "w-40" : "w-52"}
          aria-labelledby={id}
          aria-invalid={problem === undefined ? undefined : true}
          onChange={(event) => change(event.target.value)}
        />
      </div>
      <div className="flex flex-wrap gap-2">
        {quickChoice(gt`In 1 hour`, quick.inOneHour)}
        {quickChoice(
          gt`Tonight ${{ time: formatTimeOfDay("20:00", timestampFormat) }}`,
          quick.tonight,
        )}
        {quickChoice(
          gt`Tomorrow ${{ time: formatTimeOfDay("09:00", timestampFormat) }}`,
          quick.tomorrow,
        )}
      </div>
      {problem === undefined ? null : (
        <p role="alert" className="text-destructive-foreground text-sm">
          {problem === "past"
            ? gt`This time has passed.`
            : problem === "skipped"
              ? gt`The clock skips this time on that day.`
              : gt`Write a date and time, such as 2026-12-28 09:00.`}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        {props.onRemoveTime ? (
          <Button
            size="sm"
            variant="ghost"
            className="me-auto"
            disabled={props.isSaving}
            onClick={props.onRemoveTime}
          >
            <T>Remove the time</T>
          </Button>
        ) : null}
        <Button size="sm" variant="outline" onClick={props.onCancel}>
          <T>Cancel</T>
        </Button>
        <Button size="sm" variant="outline" disabled={props.isSaving} onClick={save}>
          <T>Save</T>
        </Button>
      </div>
    </div>
  );
}
