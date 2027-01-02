import type { BeadsNewPlace, BeadsSend } from "@t3tools/contracts/beads";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ReactNode } from "react";

/** One way to keep notes, as a hook of its own gives it to the form. */
export interface PlaceWay {
  readonly rows: ReactNode;
  readonly draft:
    | {
        readonly place: BeadsNewPlace;
        /** The machine that makes the notes there. */
        readonly at: EnvironmentId;
        readonly send?: BeadsSend;
      }
    /** In words for the user. */
    | { readonly missing: string };
}

export interface PlaceInput {
  /** Machines that are on and have a folder of the owner. */
  readonly machines: ReadonlyArray<{ readonly id: EnvironmentId; readonly label: string }>;
  /** The name of the database, which a new repository is named after. */
  readonly database: string;
}
