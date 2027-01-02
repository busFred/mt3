import { useGT } from "gt-react";

import { ValueText } from "../ui/controls";
import { Row } from "../ui/Row";
import type { PlaceInput, PlaceWay } from "./placeDraft";

export function useGitPlace({ database }: PlaceInput): PlaceWay {
  const gt = useGT();
  return {
    rows: (
      <Row
        name={gt`Repository`}
        help={gt`Always a private one.`}
        control={<ValueText>{`${database}-notes`}</ValueText>}
      />
    ),
    draft: { missing: gt`Notes in a Git repository are not built yet.` },
  };
}
