import { useGT } from "gt-react";
import { useState } from "react";

import { SelectControl } from "../ui/controls";
import { Row } from "../ui/Row";
import type { PlaceInput, PlaceWay } from "./placeDraft";

export function useMachinePlace({ machines }: PlaceInput): PlaceWay {
  const gt = useGT();
  const [chosen, setChosen] = useState(machines[0]?.id);
  const at = (machines.find(({ id }) => id === chosen) ?? machines[0])?.id;
  return {
    rows: (
      <Row
        name={gt`Machine`}
        control={
          <SelectControl
            value={at ?? null}
            options={machines.map(({ id, label }) => ({ value: id, label }))}
            onChange={setChosen}
            placeholder={gt`None`}
            disabled={machines.length === 0}
            className="w-52.5"
          />
        }
      />
    ),
    draft:
      at === undefined
        ? { missing: gt`No machine with a folder of this project is on.` }
        : { place: { kind: "machine" }, at },
  };
}
