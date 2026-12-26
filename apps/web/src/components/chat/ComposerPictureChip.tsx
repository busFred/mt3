import { T, useGT } from "gt-react";
import { type ComponentProps, use, useId, useRef, useState } from "react";

import { ComposerContextActionsContext } from "../composerContextActions";
import { ImageChipButton } from "../contextChipParts";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Popover, PopoverPopup, PopoverTitle } from "../ui/popover";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

export interface ComposerLabelEdits {
  readonly editable: () => boolean;
  readonly rename: (label: string) => void;
  /** Marks the label, so that a new picture takes its place. */
  readonly select: () => void;
  readonly remove: () => void;
  readonly focusText: () => void;
}

/** The label of a picture in the message box. It opens a small window for its words and picture. */
export function ComposerPictureChip({
  imageId,
  label,
  previewUrl,
  edits,
  tooltip,
  ...chip
}: {
  imageId: string;
  label: string;
  previewUrl: string | null;
  edits: ComposerLabelEdits | undefined;
  tooltip: string;
} & Pick<ComponentProps<typeof ImageChipButton>, "size" | "suffix" | "number">) {
  const gt = useGT();
  const actions = use(ComposerContextActionsContext);
  const { replacePicture } = actions;
  const [open, setOpen] = useState(false);
  const [words, setWords] = useState(label);
  const inputId = useId();
  const chipRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const rename = () => {
    const next = words.trim();
    if (next && next !== label) edits?.rename(next);
  };
  const save = () => {
    rename();
    setOpen(false);
  };

  return (
    <>
      <SharedTooltipTrigger
        render={
          <ImageChipButton
            {...chip}
            ref={chipRef}
            name={label}
            aria-haspopup={edits ? "dialog" : undefined}
            aria-expanded={edits ? open : undefined}
            onClick={() => {
              if (!edits?.editable()) {
                actions.expandImage(imageId);
                return;
              }
              setWords(label);
              setOpen(true);
            }}
          />
        }
        label={tooltip}
        className="whitespace-pre-wrap"
        disabled={open}
      />
      {edits ? (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverPopup
            anchor={chipRef}
            align="start"
            padding="compact"
            data-picture-label=""
            initialFocus={inputRef}
            finalFocus={() => {
              edits.focusText();
              return false;
            }}
            onPointerDown={(event) => event.stopPropagation()}
          >
            <PopoverTitle className="sr-only">
              <T>Picture</T>
            </PopoverTitle>
            <div className="flex w-112 max-w-full gap-3 py-1 max-sm:flex-col">
              <button
                type="button"
                className="flex h-24 w-32 shrink-0 cursor-zoom-in items-center justify-center overflow-hidden border border-border bg-muted"
                aria-label={gt`Preview ${{ name: label }}`}
                onClick={() => {
                  setOpen(false);
                  actions.expandImage(imageId);
                }}
              >
                {previewUrl ? (
                  <img src={previewUrl} alt="" className="max-h-full max-w-full object-contain" />
                ) : null}
              </button>
              <div className="flex min-w-0 flex-1 flex-col gap-2">
                <div className="flex flex-col gap-1">
                  <Label htmlFor={inputId}>
                    <T>Description</T>
                  </Label>
                  <Input
                    id={inputId}
                    ref={inputRef}
                    size="sm"
                    value={words}
                    maxLength={200}
                    onFocus={(event) => event.currentTarget.select()}
                    onChange={(event) => setWords(event.currentTarget.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Escape" || event.nativeEvent.isComposing) return;
                      // The message box around it would take the key as its own.
                      event.stopPropagation();
                      if (event.key !== "Enter") return;
                      event.preventDefault();
                      save();
                    }}
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {replacePicture ? (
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
                      label={gt`You can also mark the label in the text and paste another picture over it. The words stay.`}
                    >
                      <T>Replace picture…</T>
                    </SharedTooltipTrigger>
                  ) : null}
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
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
                if (!file) return;
                save();
                edits.select();
                replacePicture?.(file);
              }}
            />
          </PopoverPopup>
        </Popover>
      ) : null}
    </>
  );
}
