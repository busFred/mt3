import { mSource, msg, part, plural, useGT, useMessages } from "gt-react";

/** Names in a sentence, as many as fit a line. */
export function nameList(names: ReadonlyArray<string>, resolve = mSource): string {
  const [first, second, ...rest] = names;
  if (first === undefined) return "";
  if (second === undefined) return first;
  if (rest.length === 0) return resolve(msg`${{ first }} and ${{ second }}`);
  if (rest.length === 1)
    return resolve(msg`${{ first }}, ${{ second }} and ${{ third: rest[0]! }}`);
  return resolve(msg`${{ first }}, ${{ second }} and ${{ count: rest.length }} more`);
}

/** Where something is signed in: the machines by name while they fit a line, else how many. */
export function useOnMachines() {
  const gt = useGT();
  const m = useMessages();
  return (names: ReadonlyArray<string>) => {
    const all = [...new Set(names)];
    return all.length > 2
      ? gt`${plural(
          { count: all.length },
          {
            one: part`on ${{ count: all.length }} machine`,
            other: part`on ${{ count: all.length }} machines`,
          },
        )}`
      : gt`on ${{ machines: nameList(all, m) }}`;
  };
}
