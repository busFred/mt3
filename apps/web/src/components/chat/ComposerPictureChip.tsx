import { T, useGT } from "gt-react";
import { type ComponentProps, use, useId, useRef, useState } from "react";

import { useAtomValue } from "@effect/atom-react";
import {
  PICTURE_WORDS_MAX_CHARS,
  sanitizeInlineContextLabel,
} from "@t3tools/shared/composerContextReferences";
import { PencilIcon } from "lucide-react";
import { useClientSettings } from "~/hooks/useSettings";
import { clipboardPicture } from "~/lib/clipboardPicture";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { ComposerContextActionsContext } from "../composerContextActions";
import { ContextChipAction } from "../ContextChip";
import { ImageChipButton, useImageChipLabel } from "../contextChipParts";
import { PictureLabel } from "../media/PictureLabel";
import { Button } from "../ui/button";
import { Label } from "../ui/label";
import { Popover, PopoverPopup, PopoverTitle } from "../ui/popover";
import { InfoText } from "../ui/info-tip";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { cn } from "~/lib/utils";
import { HiddenThreadContext } from "./backgroundThread";
import { ComposerImageThumbnail } from "./ComposerImageThumbnail";
import {
  isInLabelWords,
  LabelWords,
  type LabelWordsEdits,
  NO_BREAK,
  WordsCount,
} from "./LabelWords";
import type { OptionNoteTools } from "./OptionNoteBox";
import { PictureWordsField } from "./PictureWordsField";
import { picturesToDescribeAtom } from "./picturesToDescribe";

export interface ComposerLabelEdits {
  readonly editable: () => boolean;
  /** The same words where they stand in the text. */
  readonly inPlace: LabelWordsEdits;
  /** `newPictures` joined the message with these words, so they leave with their undo. */
  readonly rename: (label: string, newPictures: ReadonlyArray<string>) => void;
  /** Words not saved yet, which the label takes if the text leaves before they are. */
  readonly typing: (words: string | null) => void;
  /** Marks the label, so that a new picture takes its place. */
  readonly select: () => void;
  readonly remove: () => void;
  readonly focusText: () => void;
  /** Puts the caret behind the label and scrolls to it. */
  readonly focusBehind: () => void;
}

const wordsAsStored = (words: string) =>
  words.trim() ? sanitizeInlineContextLabel(words, "image") : "";

/**
 * The label of a picture in the message box. Its words are edited where they stand, and in a small
 * window that has the picture too.
 */
export function ComposerPictureChip({
  imageId,
  label,
  hasOwnWords,
  previewUrl,
  file,
  edits,
  tooltip,
  ...chip
}: {
  imageId: string;
  label: string;
  /** The label is what the user wrote, not the name of the file. */
  hasOwnWords: boolean;
  /** Null while the picture is still being prepared, and shown from its file until then. */
  previewUrl: string | null;
  file: File | null;
  edits: ComposerLabelEdits | undefined;
  tooltip: string;
} & Pick<ComponentProps<typeof ImageChipButton>, "size" | "suffix" | "number">) {
  const gt = useGT();
  const actions = use(ComposerContextActionsContext);
  const { replacePicture } = actions;
  const [opened, setOpened] = useState(false);
  const [described, ...others] = useAtomValue(picturesToDescribeAtom);
  const isCited = described === imageId;
  const hidden = use(HiddenThreadContext);
  const open = !hidden && (opened || (isCited && edits !== undefined));
  const setOpen = (next: boolean, skipOthers = false) => {
    setOpened(next);
    if (!next) edits?.typing(null);
    if (isCited) appAtomRegistry.set(picturesToDescribeAtom, skipOthers ? [] : others);
  };
  // The large picture lies over this window, which stays as it is until that one closes.
  const [enlarged, setEnlarged] = useState(false);
  const [words, setWords] = useState(label);
  const inputId = useId();
  const chipRef = useRef<HTMLElement>(null);
  const [editing, setEditing] = useState(false);
  // The name of the file is the label then, but not something to go on typing behind.
  const [emptied, setEmptied] = useState(false);
  const accessibleName = useImageChipLabel({ ...chip, name: label });
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const inEditorLayout = useClientSettings((settings) => settings.layoutMode === "vscode");
  const [clipboardProblem, setClipboardProblem] = useState<"empty" | "unreadable" | null>(null);
  const newPicturesRef = useRef<ReadonlyArray<string>>([]);
  // From the open window: reading the tools here would draw every label anew on each key press.
  const movePicturesRef = useRef<OptionNoteTools["onMovePictures"]>(null);
  const takeNewPictures = () => {
    const taken = newPicturesRef.current;
    newPicturesRef.current = [];
    return taken;
  };

  const rename = () => {
    const next = words.trim();
    const newPictures = takeNewPictures();
    if ((next && next !== label) || newPictures.length > 0) {
      edits?.rename(next || label, newPictures);
    }
  };
  // Closing takes a moment, in which the next keys already belong to the text.
  const leftRef = useRef(false);
  const leave = (skipOthers = false) => {
    leftRef.current = true;
    setOpen(false, skipOthers);
    if (!hidden) edits?.focusBehind();
  };
  const save = () => {
    rename();
    leave();
  };

  const replaceWith = (picture: File) => {
    rename();
    setOpen(false);
    edits?.select();
    replacePicture?.(picture);
  };
  const replaceFromClipboard = async (view: Window | null) => {
    setClipboardProblem(null);
    const picture = await clipboardPicture(view);
    // The window can have closed meanwhile, as with Escape.
    if (leftRef.current || !inputRef.current) return;
    if (picture instanceof File) replaceWith(picture);
    else setClipboardProblem(picture);
  };

  const openWindow = () => {
    if (!edits?.editable()) {
      actions.expandImage(imageId);
      return;
    }
    setWords(label);
    setClipboardProblem(null);
    setEnlarged(false);
    setOpen(true);
  };

  return (
    <>
      <SharedTooltipTrigger
        render={
          edits && (hasOwnWords || editing) ? (
            <PictureLabel
              ref={chipRef}
              number={chip.number}
              runsOn
              role="group"
              aria-label={accessibleName}
              onClick={({ target }) => {
                if (!isInLabelWords(target) || !edits.editable()) openWindow();
              }}
              onDoubleClick={openWindow}
            >
              <LabelWords
                words={!hasOwnWords && emptied ? "" : label}
                asStored={wordsAsStored}
                maxLength={PICTURE_WORDS_MAX_CHARS}
                label={gt`Description`}
                edits={{
                  ...edits.inPlace,
                  write: (next, isPaste) => {
                    setEmptied(!next.trim());
                    edits.inPlace.write(next, isPaste);
                  },
                }}
                onEditing={(next) => {
                  setEditing(next);
                  if (!next) setEmptied(false);
                }}
              />
              {editing ? (
                <WordsCount length={label.length} max={PICTURE_WORDS_MAX_CHARS} className="ms-1" />
              ) : null}
              {chip.suffix ? <span className="ms-[0.33em] text-3xs">{chip.suffix}</span> : null}
              {NO_BREAK}
              <ContextChipAction
                data-label-pencil=""
                aria-label={gt`Edit description`}
                aria-haspopup="dialog"
                aria-expanded={open}
              >
                <PencilIcon aria-hidden="true" />
              </ContextChipAction>
            </PictureLabel>
          ) : (
            <ImageChipButton
              {...chip}
              ref={chipRef}
              name={label}
              inFull={hasOwnWords}
              trailing={edits ? <PencilIcon aria-hidden="true" data-label-pencil="" /> : null}
              aria-haspopup={edits ? "dialog" : undefined}
              aria-expanded={edits ? open : undefined}
              onClick={openWindow}
            />
          )
        }
        label={tooltip}
        className="whitespace-pre-wrap"
        disabled={open || editing}
      />
      {edits ? (
        <Popover
          open={open}
          onOpenChange={(next, { reason, cancel }) => {
            if (enlarged) {
              cancel();
              return;
            }
            if (leftRef.current) return;
            if (!next && reason !== "escape-key") rename();
            const dropped = next ? [] : takeNewPictures();
            if (dropped.length > 0)
              movePicturesRef.current?.({ pictureIds: dropped, joins: false }, "");
            if (reason === "escape-key") leave(true);
            else setOpen(next);
          }}
        >
          <PopoverPopup
            anchor={chipRef}
            // The message box stands at the lower edge, where long words have no room.
            side="top"
            align="start"
            padding="compact"
            data-picture-label={enlarged ? "behind" : ""}
            onFocusCapture={() => {
              if (enlarged) setEnlarged(false);
            }}
            initialFocus={() => {
              leftRef.current = false;
              const input = inputRef.current;
              // A file name is there to be typed over, words are there to go on with.
              if (hasOwnWords) input?.setSelectionRange(label.length, label.length);
              else input?.select();
              return input;
            }}
            finalFocus={() => {
              if (!hidden && !leftRef.current) edits.focusText();
              return false;
            }}
            onPointerDown={(event) => event.stopPropagation()}
          >
            <PopoverTitle className="sr-only">
              <T>Picture</T>
            </PopoverTitle>
            <div className="flex w-128 max-w-full gap-3 py-1 max-sm:flex-col">
              <button
                type="button"
                className="flex h-24 w-32 shrink-0 cursor-zoom-in items-center justify-center overflow-hidden border border-border bg-muted"
                aria-label={gt`Preview ${{ name: label }}`}
                onClick={() => {
                  if (!previewUrl) return;
                  // The large picture gives the focus back to where it was.
                  inputRef.current?.focus();
                  setEnlarged(true);
                  actions.expandImage(imageId);
                }}
              >
                {previewUrl ? (
                  <img src={previewUrl} alt="" className="max-h-full max-w-full object-contain" />
                ) : file ? (
                  <ComposerImageThumbnail
                    file={file}
                    alt=""
                    className="size-full object-contain"
                    fallback={null}
                  />
                ) : null}
              </button>
              <div className="flex min-w-0 flex-1 flex-col gap-2">
                <div className="flex flex-col gap-1">
                  <Label htmlFor={inputId}>
                    <T>Description</T>
                  </Label>
                  <PictureWordsField
                    id={inputId}
                    inputRef={inputRef}
                    words={words}
                    onChange={(next) => {
                      setWords(next);
                      edits.typing(next);
                    }}
                    onNewPictures={(contextIds, movePictures) => {
                      movePicturesRef.current = movePictures;
                      newPicturesRef.current = [...newPicturesRef.current, ...contextIds];
                    }}
                    onSave={save}
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {replacePicture && inEditorLayout ? (
                    <>
                      <span className="text-sm">
                        <T context="followed by the buttons Clipboard and File">Replace with</T>
                      </span>
                      <span className="flex gap-1">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          aria-label={gt`Replace with the picture in the clipboard`}
                          onClick={(event) =>
                            void replaceFromClipboard(event.currentTarget.ownerDocument.defaultView)
                          }
                        >
                          <T>Clipboard</T>
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          aria-label={gt`Replace with a picture from a file`}
                          onClick={() => fileRef.current?.click()}
                        >
                          <T context="button, chooses a picture from a file">File…</T>
                        </Button>
                      </span>
                    </>
                  ) : replacePicture ? (
                    <SharedTooltipTrigger
                      render={
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => fileRef.current?.click()}
                        />
                      }
                      side="bottom"
                      label={
                        <InfoText
                          info={gt`You can also mark the label in the text and paste another picture over it. The words stay.`}
                        />
                      }
                    >
                      <T>Replace picture…</T>
                    </SharedTooltipTrigger>
                  ) : null}
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className={cn(inEditorLayout && "ms-4")}
                    onClick={() => {
                      setOpen(false);
                      edits.remove();
                    }}
                  >
                    <T>Remove</T>
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="ms-auto"
                    onClick={save}
                  >
                    <T>Save</T>
                  </Button>
                </div>
                {clipboardProblem ? (
                  <p role="alert" className="text-sm text-destructive-foreground">
                    {clipboardProblem === "empty" ? (
                      <T>The clipboard has no picture.</T>
                    ) : (
                      <T>The clipboard could not be read.</T>
                    )}
                  </p>
                ) : null}
              </div>
            </div>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              hidden
              aria-hidden
              tabIndex={-1}
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                if (file) replaceWith(file);
              }}
            />
          </PopoverPopup>
        </Popover>
      ) : null}
    </>
  );
}
