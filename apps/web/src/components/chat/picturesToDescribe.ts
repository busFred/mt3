import * as Atom from "effect/reactivity/Atom";

import { appAtomRegistry } from "../../rpc/atomRegistry";

/** Pictures whose labels open their window by themselves, one after the other, because they were just added. */
export const picturesToDescribeAtom = Atom.make<ReadonlyArray<string>>([]).pipe(Atom.keepAlive);

/** For a picture that left before its turn, so the ones after it still get theirs. */
export function skipPictureToDescribe(imageId: string): void {
  const ids = appAtomRegistry.get(picturesToDescribeAtom);
  if (ids.includes(imageId))
    appAtomRegistry.set(
      picturesToDescribeAtom,
      ids.filter((id) => id !== imageId),
    );
}
