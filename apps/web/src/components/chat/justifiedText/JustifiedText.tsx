import { useRef } from "react";

import { useJustifiedText, useJustifiedTextEnabled } from "./useJustifiedText";

/** Plain text of one paragraph, set like the paragraphs of Markdown. */
export function JustifiedText({
  text,
  ...props
}: {
  readonly text: string;
  readonly className?: string;
  readonly dir?: "ltr" | "rtl" | undefined;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const enabled = useJustifiedTextEnabled();
  useJustifiedText(ref, { enabled, streamed: false });
  return (
    <span ref={ref} {...props}>
      <span data-justify="" className="block">
        {text}
      </span>
    </span>
  );
}
