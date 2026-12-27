import { useGT } from "gt-react";
import type { KeyboardEvent, ReactNode } from "react";

import { observeResize } from "../../lib/observeResize";
import type { ChatImageAttachment } from "../../types";
import { AttachmentImage } from "../media/AttachmentImage";
import { hoverPreviewProps } from "../media/hoverPreview";
import { MediaActions } from "../media/MediaActions";
import { PictureNumber } from "../media/PictureLabel";

/** Says at which side pictures are cut off, for the fade there. */
function watchCutSides(row: HTMLElement) {
  const update = () => {
    const hidden = row.scrollWidth - row.clientWidth;
    const from = Math.abs(row.scrollLeft);
    row.toggleAttribute("data-cut-start", from > 1);
    row.toggleAttribute("data-cut-end", hidden - from > 1);
  };
  const stopResize = observeResize(row, update);
  row.addEventListener("scroll", update, { passive: true });
  return () => {
    stopResize();
    row.removeEventListener("scroll", update);
  };
}

function moveByArrow(event: KeyboardEvent<HTMLDivElement>) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const buttons = [...event.currentTarget.querySelectorAll<HTMLElement>("button:enabled")];
  const index = buttons.findIndex((button) => button.contains(event.target as Node));
  const next =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? buttons.length - 1
        : event.key === "ArrowRight"
          ? index + 1
          : event.key === "ArrowLeft"
            ? index - 1
            : -1;
  const button = index < 0 ? undefined : buttons[next];
  if (button === undefined) return;
  event.preventDefault();
  button.focus();
}

/**
 * The pictures of a sent message: small and whole in one row, numbered when there are several. The
 * frames have a fixed size, so nothing moves while a picture loads.
 */
export function SentPictures({
  pictures,
  onOpen,
  children,
}: {
  pictures: ReadonlyArray<ChatImageAttachment>;
  onOpen: (picture: ChatImageAttachment) => void;
  /** Videos, after the pictures. */
  children?: ReactNode;
}) {
  const gt = useGT();
  const count = pictures.length;
  return (
    <div data-timeline-whole="picture" className="flex min-w-0 flex-col items-end gap-1">
      <div
        ref={(row) => (row ? watchCutSides(row) : undefined)}
        role="group"
        aria-label={count === 1 ? gt`1 picture` : gt`${{ count }} pictures`}
        onKeyDown={moveByArrow}
        className="sent-pictures-row flex max-w-full overflow-x-auto overflow-y-hidden overscroll-x-contain"
      >
        {pictures.map((picture, index) => (
          <MediaActions
            key={picture.id}
            showTooltip={false}
            source={{ kind: "image", name: picture.name, src: picture.previewUrl ?? null }}
          >
            <button
              type="button"
              disabled={!picture.previewUrl}
              className="picture-frame relative h-20 w-[6.625rem] shrink-0 cursor-zoom-in overflow-hidden rounded-md focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring disabled:cursor-default"
              {...hoverPreviewProps(picture.previewUrl)}
              aria-label={
                count === 1
                  ? gt`Preview ${{ label: picture.name }}`
                  : gt`Picture ${{ number: index + 1 }} of ${{ count }}: ${{ name: picture.name }}`
              }
              onClick={() => onOpen(picture)}
            >
              {picture.previewUrl ? (
                <AttachmentImage
                  name={picture.name}
                  mimeType={picture.mimeType}
                  src={picture.previewUrl}
                  alt=""
                  decoding="async"
                  loading="lazy"
                  className="block size-full transform-gpu object-contain"
                />
              ) : (
                <span className="flex size-full items-center justify-center px-1 pt-4 text-center text-2xs break-all text-muted-foreground">
                  {picture.name}
                </span>
              )}
              {count === 1 ? null : (
                <PictureNumber value={index + 1} className="absolute start-0 top-0" />
              )}
            </button>
          </MediaActions>
        ))}
        {children}
      </div>
      {count === 1 ? null : (
        <p aria-hidden className="pe-1 text-xs text-muted-foreground">
          {gt`${{ count }} pictures`}
        </p>
      )}
    </div>
  );
}
