import { T } from "gt-react";

import { useSettingsWindowLocation } from "../location";
import { ButtonControl } from "../ui/controls";
import type { BookPartProps } from "./bookParts";

/** Opens the screen that takes the notes to another place. */
export function MoveButton({ book }: BookPartProps) {
  const { openScreen } = useSettingsWindowLocation();
  return (
    <ButtonControl onClick={() => openScreen("move", book.id)}>
      <T>Move</T>
    </ButtonControl>
  );
}
