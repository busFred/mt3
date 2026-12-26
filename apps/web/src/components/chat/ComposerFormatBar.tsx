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
  ListIcon,
  ListOrderedIcon,
  ListTodoIcon,
  SquareCodeIcon,
  StrikethroughIcon,
  TextQuoteIcon,
} from "lucide-react";
import { Fragment, type RefObject, useRef, useState } from "react";

import { updateClientSettings, useClientSettings, useLayoutMode } from "~/hooks/useSettings";
import { formatShortcutLabel, resolveShortcutCommand } from "~/keybindings";
import { isMacPlatform } from "~/lib/utils";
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
import { type ComposerFormat, readComposerFormats } from "./composerFormatCommands";
import { countFittingFormatItems, type FormatBarSizes } from "./composerFormatFit";

type Item = { format: ComposerFormat | "attach"; group: number };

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
};
const KEYS: Partial<Record<ComposerFormat, { key: string; shiftKey?: boolean }>> = {
  bold: { key: "b" },
  italic: { key: "i" },
  strike: { key: "s", shiftKey: true },
  code: { key: "e" },
};
const NO_FORMATS: ComposerFormat[] = [];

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
}: {
  readonly editor: Editor | null;
  readonly editorRef: RefObject<ComposerPromptEditorHandle | null>;
  readonly attach: ComposerAttachActions | null;
  readonly disabled: boolean;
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
  };
  const items = ITEMS.filter((item) => item.format !== "attach" || attach !== null);
  const fit = countFittingFormatItems(
    items.map((item) => item.group),
    sizes,
  );
  const shown = items.slice(0, fit.count);
  const hidden = items.slice(fit.count);
  const inCode = active.includes("codeBlock");
  const isDisabled = (format: ComposerFormat) => disabled || (inCode && format !== "codeBlock");
  const run = (format: ComposerFormat) => editorRef.current?.format(format);
  const toggleListAssist = () => void updateClientSettings({ composerListAssist: !listAssist });
  const listAssistHint = listAssist
    ? gt`A new line in a list starts the next item`
    : gt`A new line in a list is plain text`;

  const observe = (node: HTMLDivElement | null) => {
    if (!node) return;
    const measure = () => {
      const button = node.querySelector<HTMLElement>("[data-format-item]");
      const assist = node.querySelector<HTMLElement>("[data-list-assist]");
      const style = getComputedStyle(node);
      const width =
        node.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      if (width <= 0 || !button) return;
      setSizes((previous) => {
        const next = {
          width,
          item: button.offsetWidth,
          assist: assist?.offsetWidth ?? previous?.assist ?? 0,
        };
        return previous &&
          previous.width === next.width &&
          previous.item === next.item &&
          previous.assist === next.assist
          ? previous
          : next;
      });
    };
    measure();
    return observeResize(node, measure);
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
        const Icon = format === "attach" ? null : ICONS[format];
        const shortcut =
          format === "attach" ? null : shortcutOf(format, keybindings, hasMarkedText);
        return (
          <Fragment key={format}>
            {index > 0 && shown[index - 1]!.group !== group ? (
              <Toolbar.Separator className="mx-1 h-4 w-px shrink-0 bg-foreground/25" />
            ) : null}
            {format === "attach" || Icon === null ? (
              attach ? (
                <ComposerAttachButton {...attach} inToolbar />
              ) : null
            ) : (
              <SharedTooltipTrigger
                render={
                  <Toolbar.Button
                    disabled={isDisabled(format)}
                    data-format-item=""
                    aria-label={labels[format]}
                    render={
                      format === "link" ? (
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
            )}
          </Fragment>
        );
      })}
      {hidden.length > 0 || !fit.assist ? (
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
              const Icon = ICONS[format];
              const shortcut = shortcutOf(format, keybindings, hasMarkedText);
              const select = () => {
                formattedRef.current = true;
                run(format);
              };
              return (
                <Fragment key={format}>
                  {divider ? <MenuSeparator /> : null}
                  {format === "link" ? (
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
            {fit.assist ? null : (
              <>
                {hidden.length > 0 ? <MenuSeparator /> : null}
                <MenuCheckboxItem
                  indicatorPlacement="end"
                  checked={listAssist}
                  onCheckedChange={toggleListAssist}
                >
                  {gt`List assist`}
                </MenuCheckboxItem>
              </>
            )}
          </MenuPopup>
        </Menu>
      ) : null}
      {fit.assist ? (
        <SharedTooltipTrigger
          render={
            <Toolbar.Button
              data-list-assist=""
              className="ms-auto"
              render={
                <Toggle
                  variant="framed"
                  size="compact"
                  pressed={listAssist}
                  onPressedChange={toggleListAssist}
                />
              }
            />
          }
          label={listAssistHint}
        >
          <span className="px-1">{gt`List assist`}</span>
        </SharedTooltipTrigger>
      ) : null}
    </Toolbar.Root>
  );
}
