import { useAtomValue } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";
import { useEffect } from "react";

import { isOnNow } from "./skillSync.logic";
import { skillSyncStore, syncMachinesAtom } from "./skillSyncStore";
import { syncSkills } from "./syncRunner";

/** Which machines take part now; empty while the switch is off. */
const takesPartAtom = Atom.make((get) =>
  isOnNow(get(skillSyncStore.atom))
    ? get(syncMachinesAtom)
        .ready.map(({ id }) => id)
        .join("\n")
    : "",
).pipe(Atom.withLabel("skill-sync:takes-part"));

const MINUTE = 60_000;
const LOOK_EVERY = 15 * MINUTE;
/** A connection that comes and goes asks for no round each time. */
const REST = 2 * MINUTE;

/** Keeps the machines the same while the app is open. The two windows take turns. */
export function SkillSyncCoordinator() {
  const takesPart = useAtomValue(takesPartAtom);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- machines connect on their own, and the repository changes elsewhere
  useEffect(() => {
    if (takesPart === "") return;
    void syncSkills({ olderThan: REST });
    const timer = setInterval(() => void syncSkills({ olderThan: LOOK_EVERY }), MINUTE);
    return () => clearInterval(timer);
  }, [takesPart]);
  return null;
}
