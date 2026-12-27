import * as Atom from "effect/reactivity/Atom";

/** Pictures whose labels open their window by themselves, one after the other, because they were just added. */
export const picturesToDescribeAtom = Atom.make<ReadonlyArray<string>>([]).pipe(Atom.keepAlive);
