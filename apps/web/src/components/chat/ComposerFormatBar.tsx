import { Toolbar } from "@base-ui/react/toolbar";
import { useAtomValue } from "@effect/atom-react";
import type { ResolvedKeybindingsConfig } from "@t3tools/contracts/keybindings";
import type { Editor } from "@tiptap/core";
import { useEditorState } from "@tiptap/react";
import { useGT } from "gt-react";
import {
  BoldIcon,
  CodeIcon,
  EllipsisIcon,
  ItalicIcon,
  LinkIcon,
  ListEndIcon,
  ListIcon,
  ListOrderedIcon,
  ListTodoIcon,
  SquareCodeIcon,
  StrikethroughIcon,
  TableIcon,
  TextQuoteIcon,
} from "lucide-react";
import { Fragment, type RefObject, useRef, useState } from "react";

import { updateClientSettings, useClientSettings, useLayoutMode } from "~/hooks/useSettings";
import {
  formatShortcutLabel,
  resolveShortcutCommand,
  shortcutLabelForCommand,
} from "~/keybindings";
import { cn, isMacPlatform } from "~/lib/utils";
import { primaryServerKeybindingsAtom } from "~/state/server";
import { observeResize } from "~/lib/observeResize";

import type { ComposerPromptEditorHandle } from "../ComposerPromptEditorTiptap";
import { Button } from "../ui/button";
import {
  Menu,
  MenuCheckboxItem,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuShortcut,
  MenuTrigger,
} from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Toggle } from "../ui/toggle";
import {
  ComposerAttachButton,
  ComposerAttachMenuItems,
  type ComposerAttachActions,
} from "./ComposerAttachmentStrip";
import { composerFloatingLayerProps } from "./composerEventScope";
import { type ComposerFormat, isMark, readComposerFormats } from "./composerFormatCommands";
import { countFittingFormatItems, type FormatBarSizes } from "./composerFormatFit";

type Item = { format: ComposerFormat | "attach" | "listAssist"; group: number };

const ITEMS: readonly Item[] = [
  { format: "bold", group: 0 },
  { format: "italic", group: 0 },
  { format: "strike", group: 0 },
  { format: "code", group: 1 },
  { format: "codeBlock", group: 1 },
  { format: "blockquote", group: 1 },
  { format: "link", group: 2 },
  { format: "attach", group: 2 },
  { format: "bulletList", group: 3 },
  { format: "orderedList", group: 3 },
  { format: "taskList", group: 3 },
  { format: "listAssist", group: 3 },
  { format: "table", group: 4 },
];
const ICONS = {
  bold: BoldIcon,
  italic: ItalicIcon,
  strike: StrikethroughIcon,
  code: CodeIcon,
  codeBlock: SquareCodeIcon,
  blockquote: TextQuoteIcon,
  link: LinkIcon,
  bulletList: ListIcon,
  orderedList: ListOrderedIcon,
  taskList: ListTodoIcon,
  table: TableIcon,
};
const KEYS: Partial<Record<ComposerFormat, { key: string; shiftKey?: boolean }>> = {
  bold: { key: "b" },
  italic: { key: "i" },
  strike: { key: "s", shiftKey: true },
  code: { key: "e" },
};
const NO_FORMATS: ComposerFormat[] = [];

/** Puts something into the text, so it has no pressed state. */
const isInsertion = (format: ComposerFormat) => format === "link" || format === "table";

/** The text style's own shortcut, unless a command of the app has the same keys and takes them. */
function shortcutOf(
  format: ComposerFormat,
  keybindings: ResolvedKeybindingsConfig,
  hasMarkedText: boolean,
): string | null {
  const keys = KEYS[format];
  if (!keys) return null;
  const isMac = isMacPlatform(navigator.platform);
  const event = {
    key: keys.key,
    shiftKey: keys.shiftKey ?? false,
    altKey: false,
    metaKey: isMac,
    ctrlKey: !isMac,
  };
  const taken =
    resolveShortcutCommand(event, keybindings, { context: { composerFocus: true } }) !== null;
  // The app leaves Mod+B to the text only while some of it is marked.
  if (taken && !(format === "bold" && hasMarkedText)) return null;
  return formatShortcutLabel({
    key: keys.key,
    shiftKey: event.shiftKey,
    altKey: false,
    metaKey: false,
    ctrlKey: false,
    modKey: true,
  });
}

/** The message box has its row of buttons only where it shows formatting, in the VS Code-like layout. */
export function useShowsComposerFormatBar(): boolean {
  const vscodeLayout = useLayoutMode() === "vscode";
  const enabled = useClientSettings(
    (settings) => settings.composerRichTextEnabled && settings.composerFormattingButtons,
  );
  return vscodeLayout && enabled;
}

export function ComposerFormatBar({
  editor,
  editorRef,
  attach,
  disabled,
  answer,
}: {
  readonly editor: Editor | null;
  readonly editorRef: RefObject<ComposerPromptEditorHandle | null>;
  readonly attach: ComposerAttachActions | null;
  readonly disabled: boolean;
  /** While a question waits: whether the box holds its answer or the user's own message. */
  readonly answer: { readonly isOpen: boolean; readonly onSwitch: () => void } | null;
}) {
  const gt = useGT();
  const listAssist = useClientSettings((settings) => settings.composerListAssist);
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const text = useEditorState({
    editor,
    selector: ({ editor: current }) =>
      current
        ? {
            formats: readComposerFormats(current.state),
            hasMarkedText: !current.state.selection.empty,
          }
        : null,
  });
  const active = text?.formats ?? NO_FORMATS;
  const hasMarkedText = text?.hasMarkedText ?? false;
  const [sizes, setSizes] = useState<FormatBarSizes | null>(null);
  const [tabsWidth, setTabsWidth] = useState(0);
  const formattedRef = useRef(false);

  const labels: Record<ComposerFormat, string> = {
    bold: gt({ context: "text style" })`Bold`,
    italic: gt({ context: "text style" })`Italic`,
    strike: gt({ context: "text style" })`Strikethrough`,
    code: gt`Code`,
    codeBlock: gt`Code block`,
    blockquote: gt({ context: "noun, a quoted paragraph" })`Quote`,
    link: gt({ context: "noun" })`Link`,
    bulletList: gt`Bulleted list`,
    orderedList: gt`Numbered list`,
    taskList: gt`Task list`,
    table: gt({ context: "noun, rows and columns" })`Table`,
  };
  const items = ITEMS.filter((item) => item.format !== "attach" || attach !== null);
  const count = countFittingFormatItems(
    items.map((item) => item.group),
    sizes === null ? null : { ...sizes, width: sizes.width - tabsWidth },
  );
  const shown = items.slice(0, count);
  const hidden = items.slice(count);
  const inCode = active.includes("codeBlock");
  const inTable = active.includes("table");
  const isDisabled = (format: ComposerFormat) =>
    disabled ||
    (inCode && format !== "codeBlock") ||
    (inTable && format !== "link" && !isMark(format));
  const run = (format: ComposerFormat) => editorRef.current?.format(format);
  const toggleListAssist = () => void updateClientSettings({ composerListAssist: !listAssist });
  const listAssistHint = listAssist
    ? gt`List assist is on: a new line in a list starts the next item`
    : gt`List assist is off: a new line in a list is plain text`;

  const observe = (node: HTMLDivElement | null) => {
    if (!node) return;
    const measure = () => {
      const button = node.querySelector<HTMLElement>("[data-format-item]");
      const style = getComputedStyle(node);
      const width =
        node.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      if (width <= 0 || !button) return;
      setSizes((previous) => {
        const next = { width, item: button.offsetWidth };
        return previous && previous.width === next.width && previous.item === next.item
          ? previous
          : next;
      });
    };
    measure();
    return observeResize(node, measure);
  };
  const observeTabs = (node: HTMLDivElement) => {
    const measure = () => setTabsWidth(node.offsetWidth);
    measure();
    const stop = observeResize(node, measure);
    return () => {
      stop();
      setTabsWidth(0);
    };
  };
  const switchShortcut = shortcutLabelForCommand(keybindings, "composer.toggleQuestion");
  const answerTab = (selected: boolean, label: string) => {
    const tab = (
      <Toolbar.Button
        render={
          <button
            type="button"
            role="tab"
            aria-selected={selected}
            data-composer-answer-tab=""
            className={cn(
              "flex h-full min-w-0 cursor-pointer items-center border-s border-t-2 border-s-(--chat-composer-contrast-outline) px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring @max-[24rem]/composer-surface:px-2",
              selected
                ? "border-t-primary bg-(--surface-raised) font-semibold text-foreground forced-colors:outline-2 forced-colors:outline-solid forced-colors:-outline-offset-2"
                : "border-t-transparent font-medium text-muted-foreground hover:bg-(--surface-raised) forced-colors:border-t-0",
            )}
            onClick={selected ? undefined : answer?.onSwitch}
          />
        }
      />
    );
    return (
      <SharedTooltipTrigger
        render={tab}
        label={switchShortcut ? `${label} (${switchShortcut})` : label}
      >
        <span className="min-w-0 truncate">{label}</span>
      </SharedTooltipTrigger>
    );
  };

  return (
    <Toolbar.Root
      ref={observe}
      data-composer-format-bar=""
      aria-label={gt`Formatting`}
      className="flex min-w-0 items-center gap-0.5 overflow-hidden rounded-t-2xl border-b px-2 py-1"
      // Keeps the focus and the selection in the text.
      onMouseDown={(event) => event.preventDefault()}
    >
      {shown.map(({ format, group }, index) => {
        const divider =
          index > 0 && shown[index - 1]!.group !== group ? (
            <Toolbar.Separator className="mx-1 h-4 w-px shrink-0 bg-foreground/25" />
          ) : null;
        if (format === "attach") {
          return (
            <Fragment key={format}>
              {divider}
              {attach ? <ComposerAttachButton {...attach} inToolbar /> : null}
            </Fragment>
          );
        }
        if (format === "listAssist") {
          return (
            <SharedTooltipTrigger
              key={format}
              render={
                <Toolbar.Button
                  aria-label={gt`List assist`}
                  render={
                    <Toggle
                      variant="ghost"
                      size="sm"
                      pressed={listAssist}
                      onPressedChange={toggleListAssist}
                    />
                  }
                />
              }
              label={listAssistHint}
            >
              <ListEndIcon className="opacity-100" />
            </SharedTooltipTrigger>
          );
        }
        const Icon = ICONS[format];
        const shortcut = shortcutOf(format, keybindings, hasMarkedText);
        return (
          <Fragment key={format}>
            {divider}
            {
              <SharedTooltipTrigger
                render={
                  <Toolbar.Button
                    disabled={isDisabled(format)}
                    data-format-item=""
                    aria-label={labels[format]}
                    render={
                      isInsertion(format) ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          onClick={() => run(format)}
                        />
                      ) : (
                        <Toggle
                          variant="ghost"
                          size="sm"
                          pressed={active.includes(format)}
                          onPressedChange={() => run(format)}
                        />
                      )
                    }
                  />
                }
                label={shortcut ? `${labels[format]} (${shortcut})` : labels[format]}
              >
                <Icon className="opacity-100" />
              </SharedTooltipTrigger>
            }
          </Fragment>
        );
      })}
      {hidden.length > 0 ? (
        <Menu>
          <SharedTooltipTrigger
            render={
              <Toolbar.Button
                aria-label={gt`More formatting`}
                render={
                  <MenuTrigger render={<Button type="button" variant="ghost" size="icon-sm" />} />
                }
              />
            }
            label={gt`More formatting`}
          >
            <EllipsisIcon />
          </SharedTooltipTrigger>
          <MenuPopup
            align="end"
            {...composerFloatingLayerProps}
            finalFocus={() => {
              const formatted = formattedRef.current;
              formattedRef.current = false;
              return formatted ? (editor?.view.dom ?? true) : true;
            }}
          >
            {hidden.map(({ format, group }, index) => {
              const divider = index > 0 && hidden[index - 1]!.group !== group;
              if (format === "attach") {
                return (
                  <Fragment key={format}>
                    {divider ? <MenuSeparator /> : null}
                    {attach ? <ComposerAttachMenuItems {...attach} /> : null}
                  </Fragment>
                );
              }
              if (format === "listAssist") {
                return (
                  <MenuCheckboxItem
                    key={format}
                    indicatorPlacement="end"
                    checked={listAssist}
                    onCheckedChange={toggleListAssist}
                  >
                    <span className="flex items-center gap-2">
                      <ListEndIcon className="-mx-0.5" />
                      {gt`List assist`}
                    </span>
                  </MenuCheckboxItem>
                );
              }
              const Icon = ICONS[format];
              const shortcut = shortcutOf(format, keybindings, hasMarkedText);
              const select = () => {
                formattedRef.current = true;
                run(format);
              };
              return (
                <Fragment key={format}>
                  {divider ? <MenuSeparator /> : null}
                  {isInsertion(format) ? (
                    <MenuItem disabled={isDisabled(format)} onClick={select}>
                      <Icon />
                      {labels[format]}
                    </MenuItem>
                  ) : (
                    <MenuCheckboxItem
                      indicatorPlacement="end"
                      closeOnClick
                      disabled={isDisabled(format)}
                      checked={active.includes(format)}
                      onCheckedChange={select}
                    >
                      <span className="flex items-center gap-2">
                        <Icon className="-mx-0.5" />
                        {labels[format]}
                        {shortcut ? <MenuShortcut>{shortcut}</MenuShortcut> : null}
                      </span>
                    </MenuCheckboxItem>
                  )}
                </Fragment>
              );
            })}
          </MenuPopup>
        </Menu>
      ) : null}
      {answer === null ? null : (
        <div
          ref={observeTabs}
          role="tablist"
          aria-label={gt`What the message box holds`}
          className="ms-auto -me-2 -my-1 flex min-w-0 self-stretch"
        >
          {answerTab(answer.isOpen, gt({ context: "noun, the answer to a question" })`Answer`)}
          {answerTab(!answer.isOpen, gt`My message`)}
        </div>
      )}
    </Toolbar.Root>
  );
}
