import { useGT } from "gt-react";

import { ValueText } from "../ui/controls";
import { Row } from "../ui/Row";
import { useBeadsServers } from "./beadsData";
import type { PlaceWay } from "./placeDraft";

export function useServerPlace(): PlaceWay {
  const gt = useGT();
  const [server] = useBeadsServers().values();
  return {
    rows: <Row name={gt`Server`} control={<ValueText>{server?.name ?? gt`None yet`}</ValueText>} />,
    draft: { missing: gt`Notes on a server are not built yet.` },
  };
}
