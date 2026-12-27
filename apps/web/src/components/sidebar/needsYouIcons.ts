import {
  CircleQuestionMarkIcon,
  HandIcon,
  type LucideIcon,
  MessageSquareIcon,
  ShieldCheckIcon,
} from "lucide-react";

import type { NeedsYouKind } from "./needsYouKind";

export const NEEDS_YOU_ICONS = {
  approval: ShieldCheckIcon,
  input: CircleQuestionMarkIcon,
  beside: CircleQuestionMarkIcon,
  action: HandIcon,
  request: MessageSquareIcon,
} satisfies Record<NeedsYouKind, LucideIcon>;
