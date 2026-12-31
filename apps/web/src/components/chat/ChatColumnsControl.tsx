import {
  CHAT_LINE_WIDTH_STEP,
  HIGHEST_CHAT_MIN_LINE_WIDTH,
  LOWEST_CHAT_MIN_LINE_WIDTH,
  MAX_CHAT_COLUMNS,
  MAX_CHAT_LINE_WIDTH,
  MIN_CHAT_LINE_WIDTH,
  type ChatColumnsButtonScope,
  type ChatColumnsWhenNarrow,
} from "@t3tools/contracts/settings";
import { part, plural, T, useGT } from "gt-react";
import { Columns2Icon, MinusIcon, PlusIcon } from "lucide-react";
import { type ComponentProps, type CSSProperties, type ReactNode, useState } from "react";

import { useClientSettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { useChatCanvas } from "./ChatCanvasContext";
import type { ChatColumns, ChatColumnsRequest } from "./chatColumns";
import {
  resetOwnChatColumns,
  setEveryChatColumns,
  setOwnChatColumns,
  useChatColumnsRequest,
  useHasOwnChatColumns,
} from "./chatColumnsStore";
import { useComposerMenuProps } from "./composerEventScope";

function StepButton(props: {
  readonly label: string;
  readonly disabled: boolean;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <Button
      type="button"
      size="icon-xs"
      variant="outline"
      aria-label={props.label}
      disabled={props.disabled}
      onClick={props.onClick}
    >
      {props.children}
    </Button>
  );
}

/** Splits chats into columns and sets their line width, beside the numbers this pane shows. */
export function ChatColumnsControl() {
  const canvas = useChatCanvas();
  const menuProps = useComposerMenuProps();
  const chatKey = canvas?.chatKey ?? "";
  if (!canvas?.columns || chatKey === "") return null;
  return (
    <ColumnsControl
      columns={canvas.columns}
      chatKey={chatKey}
      isBesidePage={canvas.isBesidePage}
      popupProps={{ ...menuProps, side: "top" }}
    />
  );
}

/** The button with the numbers and its popover, for a chat, or for one `page` with its own. */
export function ColumnsControl({
  columns,
  chatKey,
  page,
  isBesidePage = false,
  popupProps,
}: {
  readonly columns: ChatColumns & { readonly request: ChatColumnsRequest };
  readonly chatKey: string;
  /** An update page follows its session's chat, by key, and a file the settings. */
  readonly page?: { readonly follows: string | null };
  /** An update page has the last of the chat's columns, which these numbers leave out. */
  readonly isBesidePage?: boolean | undefined;
  readonly popupProps?: ComponentProps<typeof PopoverPopup>;
}) {
  const gt = useGT();
  const hasOwn = useHasOwnChatColumns(chatKey);
  const chosen = useChatColumnsRequest(chatKey, page?.follows).columns;
  const defaultScope = useClientSettings((settings) => settings.chatColumnsButtonScope);
  const [pickedScope, setPickedScope] = useState<ChatColumnsButtonScope | null>(null);
  // What a short chat does not fill yet still counts as chosen.
  const { fullCount: count, count: shown, maxCount, chars, maxChars, request } = columns;
  // A pane with room for one narrow column, such as a phone's, leaves nothing to choose.
  if (maxCount === 1 && maxChars <= MIN_CHAT_LINE_WIDTH && !(request.columns > 1)) return null;

  const scope = page ? "tab" : (pickedScope ?? defaultScope);
  const change = (next: {
    readonly columns?: number;
    readonly lineWidth?: number;
    readonly minLineWidth?: number;
    readonly whenNarrow?: ChatColumnsWhenNarrow;
  }) => {
    const choice = {
      columns:
        next.columns === undefined
          ? chosen
          : Math.min(MAX_CHAT_COLUMNS, next.columns + (isBesidePage ? 1 : 0)),
      lineWidth: next.lineWidth ?? request.lineWidth,
      fit: next.columns === undefined && request.fit,
      minLineWidth: next.minLineWidth ?? request.minLineWidth,
      whenNarrow: next.whenNarrow ?? request.whenNarrow,
    };
    if (scope === "tab") setOwnChatColumns(chatKey, choice, page?.follows);
    else setEveryChatColumns(choice);
  };
  const setCount = (next: number) => change({ columns: next });
  const setLineWidth = (next: number) =>
    change({ lineWidth: Math.max(MIN_CHAT_LINE_WIDTH, Math.min(maxChars, next)) });
  // A chat width preset can sit between two steps, or past the slider's end.
  const stepDown = Math.ceil(chars / CHAT_LINE_WIDTH_STEP - 1) * CHAT_LINE_WIDTH_STEP;
  const stepUp = Math.floor(chars / CHAT_LINE_WIDTH_STEP + 1) * CHAT_LINE_WIDTH_STEP;
  const { minLineWidth } = request;
  // Settings take any number, so one can sit between two steps.
  const minStep = (direction: 1 | -1) => {
    const steps = minLineWidth / CHAT_LINE_WIDTH_STEP;
    const next = direction === 1 ? Math.floor(steps + 1) : Math.ceil(steps - 1);
    return Math.max(
      LOWEST_CHAT_MIN_LINE_WIDTH,
      Math.min(HIGHEST_CHAT_MIN_LINE_WIDTH, next * CHAT_LINE_WIDTH_STEP),
    );
  };
  const whenNarrowNames = {
    keep: gt`Keep my columns`,
    one: gt`Go to 1 column`,
    fewer: gt`Reduce by 1 column`,
  };
  const progress =
    (Math.max(MIN_CHAT_LINE_WIDTH, Math.min(MAX_CHAT_LINE_WIDTH, chars)) - MIN_CHAT_LINE_WIDTH) /
    (MAX_CHAT_LINE_WIDTH - MIN_CHAT_LINE_WIDTH);
  const missing = !request.fit && request.columns > count;
  const label = gt`Columns and line width`;
  const hint = missing
    ? gt`${{ asked: request.columns }} columns, ${plural(
        { count },
        { one: part`${{ count }} fits here`, other: part`${{ count }} fit here` },
      )}`
    : label;

  return (
    <div
      className={cn("flex shrink-0 items-center", !page && "ms-auto")}
      data-composer-context-control={page ? undefined : true}
    >
      <Popover onOpenChange={(open) => open && setPickedScope(null)}>
        <SharedTooltipTrigger
          render={
            <PopoverTrigger
              render={
                <Button
                  type="button"
                  size="xs"
                  variant="ghost-muted"
                  aria-label={`${hint}: ${count} × ${chars}`}
                />
              }
            />
          }
          label={hint}
        >
          <Columns2Icon aria-hidden />
          <span className="tabular-nums group-data-[compact]/composer-context:@max-[15rem]/composer-surface:hidden">
            {count} × {chars}
          </span>
        </SharedTooltipTrigger>
        <PopoverPopup {...popupProps} align="end" width="lg" padding="compact">
          <div className="flex flex-col gap-2 text-sm">
            <div className="flex items-center justify-between gap-2">
              <T>Columns</T>
              <div className="flex items-center gap-1">
                <StepButton
                  label={gt`Fewer columns`}
                  disabled={count <= 1}
                  onClick={() => setCount(count - 1)}
                >
                  <MinusIcon />
                </StepButton>
                <output className="w-8 text-center tabular-nums">{count}</output>
                <StepButton
                  label={gt`More columns`}
                  disabled={count >= maxCount}
                  onClick={() => setCount(count + 1)}
                >
                  <PlusIcon />
                </StepButton>
              </div>
            </div>
            <div className="flex items-center justify-between gap-2">
              <T>Line width</T>
              <output className="text-muted-foreground tabular-nums">
                {gt`${{ count: chars }} characters`}
              </output>
            </div>
            <div className="flex items-center gap-2">
              <StepButton
                label={gt`Narrower lines`}
                disabled={chars <= MIN_CHAT_LINE_WIDTH}
                onClick={() => setLineWidth(stepDown)}
              >
                <MinusIcon />
              </StepButton>
              <input
                type="range"
                aria-label={gt`Characters per line`}
                className="settings-slider min-w-0 flex-1"
                style={
                  {
                    "--settings-slider-progress": `${progress * 100}%`,
                    "--settings-slider-fill-offset": `${0.5 - progress}rem`,
                  } as CSSProperties
                }
                min={MIN_CHAT_LINE_WIDTH}
                max={MAX_CHAT_LINE_WIDTH}
                step={CHAT_LINE_WIDTH_STEP}
                value={chars}
                onChange={(event) => setLineWidth(Number(event.currentTarget.value))}
              />
              <StepButton
                label={gt`Wider lines`}
                disabled={chars >= maxChars}
                onClick={() => setLineWidth(stepUp)}
              >
                <PlusIcon />
              </StepButton>
            </div>
            <div className="flex items-center justify-between gap-2">
              <T>When narrow</T>
              <Select
                value={request.whenNarrow}
                onValueChange={(whenNarrow) => whenNarrow && change({ whenNarrow })}
              >
                <SelectTrigger size="xs" className="w-auto" aria-label={gt`When narrow`}>
                  <SelectValue>{whenNarrowNames[request.whenNarrow]}</SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  {(["keep", "one", "fewer"] as const).map((value) => (
                    <SelectItem key={value} value={value}>
                      {whenNarrowNames[value]}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
            {request.whenNarrow === "keep" ? null : (
              <div className="flex items-center justify-between gap-2">
                <T>Shortest line</T>
                <div className="flex items-center gap-1">
                  <StepButton
                    label={gt`Allow shorter lines`}
                    disabled={minLineWidth <= LOWEST_CHAT_MIN_LINE_WIDTH}
                    onClick={() => change({ minLineWidth: minStep(-1) })}
                  >
                    <MinusIcon />
                  </StepButton>
                  <output className="w-8 text-center tabular-nums">{minLineWidth}</output>
                  <StepButton
                    label={gt`Allow only longer lines`}
                    disabled={minLineWidth >= HIGHEST_CHAT_MIN_LINE_WIDTH}
                    onClick={() => change({ minLineWidth: minStep(1) })}
                  >
                    <PlusIcon />
                  </StepButton>
                </div>
              </div>
            )}
            {shown < count ? (
              <p role="status" className="text-xs text-muted-foreground">
                {page
                  ? gt`This page is still short: ${{ shown }} of ${{ count }} for now.`
                  : gt`This chat is still short: ${{ shown }} of ${{ count }} for now.`}
              </p>
            ) : null}
            {missing ? (
              <p role="status" className="text-xs text-muted-foreground">
                {gt`Too narrow for ${{ count: request.columns }} columns.`}
              </p>
            ) : null}
            {page ? null : (
              <ToggleGroup
                aria-label={gt`What this changes`}
                className="w-full *:flex-1"
                value={[scope]}
                onValueChange={([next]) => {
                  if (next === "tab" || next === "every") setPickedScope(next);
                }}
              >
                <Toggle value="tab">
                  <T>Only this tab</T>
                </Toggle>
                <Toggle value="every">
                  <T>Every chat</T>
                </Toggle>
              </ToggleGroup>
            )}
            {hasOwn ? (
              <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                {page ? (
                  page.follows === null ? (
                    <T>This file differs from your settings.</T>
                  ) : (
                    <T>This page differs from its session's chat.</T>
                  )
                ) : (
                  <T>This tab differs from your settings.</T>
                )}
                <Button
                  type="button"
                  size="xs"
                  variant="link"
                  onClick={() => resetOwnChatColumns(chatKey)}
                >
                  <T>Reset</T>
                </Button>
              </div>
            ) : null}
          </div>
        </PopoverPopup>
      </Popover>
    </div>
  );
}
