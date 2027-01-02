import type { BeadsOwner } from "@t3tools/contracts/beads";
import { beadsBookId, type BookRecord } from "@t3tools/shared/beadsBooks";
import { useGT, useMessages } from "gt-react";
import { type Ref, useImperativeHandle, useState } from "react";

import { SelectControl } from "../ui/controls";
import { bookOnMachines, useBeadsBooks, useBeadsMachines } from "./beadsData";
import { notesText } from "./beadsTexts";
import { type GoneAnswer, settleGoneNotes, useGoneAnswer } from "./goneNotes";

/** The notes of a group or workspace that is about to go, or null without any of its own. */
export function useNotesInUse(owner: BeadsOwner | null): BookRecord | null {
  const id = owner === null ? null : beadsBookId(owner);
  return useBeadsBooks().find((book) => book.id === id && book.gone === null) ?? null;
}

export interface GoneNotesHandle {
  /** Does what was chosen, once the group or workspace is gone. */
  readonly settle: () => void;
}

/** What becomes of the notes, for the dialog that puts their group or workspace away. */
export function GoneNotesChoice({
  book,
  ref,
}: {
  readonly book: BookRecord;
  readonly ref: Ref<GoneNotesHandle>;
}) {
  const gt = useGT();
  const m = useMessages();
  const machines = useBeadsMachines();
  const usual = useGoneAnswer();
  const [chosen, setChosen] = useState<GoneAnswer>(usual);
  useImperativeHandle(ref, () => ({
    settle: () => void settleGoneNotes(book.id, chosen, machines, m),
  }));
  const counts = bookOnMachines(book, machines).find(({ here }) => here?.counts)?.here?.counts;
  const name = counts ? gt`Its ${{ notes: notesText(gt, counts) }}` : gt`Its notes`;
  return (
    <div className="flex min-h-9 items-center justify-between gap-3 text-sm">
      <span className="font-medium">{name}</span>
      <SelectControl
        label={name}
        value={chosen}
        options={[
          { value: "give", label: gt`Give to the projects` },
          { value: "keep", label: gt`Keep, only to read` },
        ]}
        onChange={setChosen}
        className="w-61 max-w-none"
      />
    </div>
  );
}
