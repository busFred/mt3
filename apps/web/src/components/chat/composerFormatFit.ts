export type FormatBarSizes = { width: number; item: number; assist: number };

const FEWEST_BESIDE_ASSIST = 4;

/** How many buttons fit beside "…" and List assist, which goes into "…" when it leaves too few. */
export function countFittingFormatItems(
  groups: readonly number[],
  sizes: FormatBarSizes | null,
): { count: number; assist: boolean } {
  if (sizes === null) return { count: groups.length, assist: true };
  // Gaps grow with the font size as the buttons do, which have 28 px at the usual one.
  const scale = sizes.item / 28;
  const gap = 2 * scale;
  const divider = 1 + 8 * scale;
  const widths = groups.map(
    (group, index) =>
      sizes.item + (index > 0 ? gap + (groups[index - 1] === group ? 0 : divider + gap) : 0),
  );
  const fitting = (room: number) => {
    let used = 0;
    const end = widths.findIndex((width) => (used += width) > room);
    return end < 0 ? widths.length : end;
  };
  const besideAssist = sizes.width - sizes.assist - 4 * gap;
  if (fitting(besideAssist) === groups.length) return { count: groups.length, assist: true };
  const more = gap + sizes.item;
  const count = fitting(besideAssist - more);
  return count >= FEWEST_BESIDE_ASSIST
    ? { count, assist: true }
    : { count: Math.max(1, fitting(sizes.width - more)), assist: false };
}
