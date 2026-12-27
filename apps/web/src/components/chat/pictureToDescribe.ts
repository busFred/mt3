import * as Atom from "effect/reactivity/Atom";

/** The picture whose label opens its window by itself, because it was just cited in the message. */
export const pictureToDescribeAtom = Atom.make<string | null>(null).pipe(Atom.keepAlive);
