import type { BeadsSend } from "@t3tools/contracts/beads";
import { notesName } from "@t3tools/shared/beadsBooks";
import { useGT } from "gt-react";
import { useState } from "react";

import { SelectControl, TextControl } from "../ui/controls";
import { Row } from "../ui/Row";
import type { PlaceInput, PlaceWay } from "./placeDraft";
import { useSendOptions } from "./useSendOptions";

const SUFFIX = "-notes";

export function useGitPlace({ machines, database }: PlaceInput): PlaceWay {
  const gt = useGT();
  const sendOptions = useSendOptions();
  const [kind, setKind] = useState<"new" | "existing">("new");
  const [ownName, setOwnName] = useState<string | null>(null);
  const [address, setAddress] = useState("");
  const [send, setSend] = useState<BeadsSend>("turn");
  const [chosen, setChosen] = useState(machines[0]?.id);
  const at = (machines.find(({ id }) => id === chosen) ?? machines[0])?.id;
  const suggested = `${notesName(database, 30 - SUFFIX.length) ?? "agent"}${SUFFIX}`;
  const name = ownName ?? suggested;

  const rows = (
    <>
      <Row
        name={gt`Repository`}
        help={gt`Always a private one of its own. If it ever turns public, mt3 stops sending and says so.`}
        control={
          <SelectControl
            value={kind}
            options={[
              { value: "new", label: gt`New, private` },
              { value: "existing", label: gt`One I have` },
            ]}
            onChange={setKind}
            className="w-52.5"
          />
        }
      />
      {kind === "new" ? (
        <Row
          name={gt`Its name`}
          help={gt`mt3 makes it at GitHub or GitLab, where the machine is signed in.`}
          control={<TextControl value={name} onCommit={setOwnName} className="w-52.5" />}
        />
      ) : (
        <Row
          name={gt`Its address`}
          help={gt`A private one without notes of another project. It may be empty.`}
          control={
            <TextControl
              value={address}
              onCommit={(text) => setAddress(text.trim())}
              placeholder="https://github.com/me/notes"
              className="w-72"
            />
          }
        />
      )}
      {machines.length > 1 ? (
        <Row
          name={gt`Set up on`}
          help={gt`This machine makes the notes and sends them. The others fetch them from there.`}
          control={
            <SelectControl
              value={at ?? null}
              options={machines.map(({ id, label }) => ({ value: id, label }))}
              onChange={setChosen}
              className="w-52.5"
            />
          }
        />
      ) : null}
      <Row
        name={gt`Send and fetch`}
        control={
          <SelectControl value={send} options={sendOptions} onChange={setSend} className="w-52.5" />
        }
      />
    </>
  );

  if (at === undefined) {
    return { rows, draft: { missing: gt`No machine with a folder of this project is on.` } };
  }
  if (kind === "existing") {
    return address === ""
      ? { rows, draft: { missing: gt`The address of the repository is missing.` } }
      : {
          rows,
          draft: { place: { kind: "git", repository: { kind, url: address } }, at, send },
        };
  }
  return notesName(name) === name
    ? { rows, draft: { place: { kind: "git", repository: { kind, name } }, at, send } }
    : {
        rows,
        draft: {
          missing: gt`The name of the repository has small letters, digits and single dashes, begins with a letter and has at most 30.`,
        },
      };
}
