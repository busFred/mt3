import type { BeadsCounts, BeadsServer, BeadsStep } from "@t3tools/contracts/beads";
import type { BookRecord } from "@t3tools/shared/beadsBooks";
import { msg, part, plural } from "gt-react";
import type { useGT } from "gt-react";

import { type BeadsMachine, bookOnMachines } from "./beadsData";

type GT = ReturnType<typeof useGT>;

export const STEP_TEXTS = {
  checking: msg("Checking"),
  making: msg("Making the notes"),
  waiting: msg("Waiting for turns to end"),
  copying: msg("Copying"),
  comparing: msg("Comparing every note"),
  switching: msg("Switching"),
  connecting: msg("Connecting"),
  sending: msg("Sending"),
  fetching: msg("Fetching"),
  downloading: msg("Downloading"),
  installing: msg("Installing"),
  changing: msg("Changing how notes are stored"),
} as const satisfies Record<BeadsStep, unknown>;

/** Entries and saved facts together. */
export function notesText(gt: GT, { entries, facts }: BeadsCounts): string {
  const count = entries + facts;
  return gt`${plural(
    { count },
    { one: part`${{ count }} note`, other: part`${{ count }} notes` },
  )}`;
}

export const placeTag = (gt: GT, { place }: BookRecord): string =>
  place.kind === "machine" ? gt`One machine` : place.kind === "git" ? gt`Git` : gt`Server`;

export function placeName(
  gt: GT,
  { place }: BookRecord,
  machines: ReadonlyArray<BeadsMachine>,
  servers: ReadonlyMap<string, BeadsServer>,
): string {
  switch (place.kind) {
    case "machine":
      return machines.find(({ id }) => id === place.machine)?.label ?? gt`Another machine`;
    case "git":
      return gt`Repository ${{ name: place.url.replace(/^.*[/:]|\.git$/g, "") }}`;
    case "server":
      return servers.get(place.serverId)?.name ?? gt`A server that is not known here`;
  }
}

export type BookDot = "ok" | "off" | "ask" | "none";

/** One line on how a book is, for a list. */
export function bookSummary(
  gt: GT,
  book: BookRecord,
  machines: ReadonlyArray<BeadsMachine>,
): { readonly dot: BookDot; readonly detail: string } {
  const all = bookOnMachines(book, machines);
  const conflicts = Math.max(0, ...all.map(({ here }) => here?.conflicts ?? 0));
  if (conflicts > 0) {
    return {
      dot: "ask",
      detail: gt`${plural(
        { count: conflicts },
        {
          one: part`${{ count: conflicts }} note needs your choice`,
          other: part`${{ count: conflicts }} notes need your choice`,
        },
      )}`,
    };
  }
  const trouble = all.find(({ here }) => here?.state === "trouble");
  if (trouble)
    return { dot: "ask", detail: gt`Needs a look on ${{ machine: trouble.machine.label }}` };
  const ready = all.find(({ here }) => here?.state === "ready" && here.counts !== null);
  const [only] = all;
  if (ready === undefined) {
    return only?.machine.state === "off"
      ? { dot: "off", detail: gt`${{ machine: only.machine.label }} is off` }
      : { dot: "off", detail: gt`Not read yet` };
  }
  const notes = notesText(gt, ready.here!.counts!);
  if (book.place.kind === "machine")
    return { dot: "ok", detail: `${notes}, ${ready.machine.label}` };
  const count = all.length;
  return {
    dot: "ok",
    detail: gt`${{ notes }}, ${plural(
      { count },
      { one: part`${{ count }} machine`, other: part`${{ count }} machines` },
    )}`,
  };
}
