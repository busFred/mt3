import type { SVGProps } from "react";

import { APP_MARK_PATH, APP_MARK_VIEWBOX } from "./appMark";

const { x, y, width, height } = APP_MARK_VIEWBOX;

export function T3Wordmark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...props} viewBox={`${x} ${y} ${width} ${height}`} xmlns="http://www.w3.org/2000/svg">
      <path d={APP_MARK_PATH} fill="currentColor" />
    </svg>
  );
}
