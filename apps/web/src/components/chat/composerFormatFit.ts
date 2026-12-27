export type FormatBarSizes = { width: number; item: number };

/** How many buttons fit; the others go into "…", which then needs room too. */
export function countFittingFormatItems(
  groups: readonly number[],
  sizes: FormatBarSizes | null,
): number {
  if (sizes === null) return groups.length;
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
  if (fitting(sizes.width) === groups.length) return groups.length;
  return Math.max(1, fitting(sizes.width - gap - sizes.item));
}
