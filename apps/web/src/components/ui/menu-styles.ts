/** The look of a menu and its rows, for `menu.tsx` and the right-click menus drawn without React. */
export const menuClasses = {
  popup: [
    "dropdown-glass relative flex origin-(--transform-origin) rounded-lg shadow-[0_16px_40px_-18px_rgb(0_0_0/55%)] outline-none focus:outline-none dark:shadow-[0_18px_44px_-18px_rgb(0_0_0/80%)]",
    // Electron drag hit-testing ignores z-index; opt portaled menus out to keep overlapping rows
    // hoverable.
    "[-webkit-app-region:no-drag]",
    "max-w-[calc(100vw-2rem)]",
  ].join(" "),
  popupWidth: "min-w-[min(10rem,calc(100vw-2rem))]",
  scroll: "max-h-(--available-height) w-full overflow-y-auto p-1",
  item: "[&>svg]:-mx-0.5 flex min-h-8 cursor-pointer select-none items-center gap-2 rounded-sm px-2 py-1 text-base text-foreground outline-none data-disabled:pointer-events-none data-disabled:cursor-not-allowed data-highlighted:bg-accent data-disabled:hover:bg-transparent data-inset:ps-8 data-[variant=destructive]:text-destructive-foreground data-highlighted:text-accent-foreground data-disabled:opacity-64 sm:min-h-7 sm:text-sm [&>svg:not([class*='opacity-'])]:opacity-80 [&>svg:not([class*='size-'])]:size-4.5 sm:[&>svg:not([class*='size-'])]:size-4 [&>svg:not([class*='text-'])]:text-muted-foreground data-[variant=destructive]:[&>svg:not([class*='text-'])]:text-current [&>svg]:pointer-events-none [&>svg]:shrink-0",
  itemMain: "min-w-0 truncate",
  itemDetail: "ms-auto shrink-0 ps-4 text-secondary-label tabular-nums",
  checkItem:
    "grid min-h-8 in-data-[side=none]:min-w-[calc(var(--anchor-width)+1.25rem)] cursor-pointer items-center gap-2 rounded-sm py-1 ps-2 text-base text-foreground outline-none data-disabled:pointer-events-none data-disabled:cursor-not-allowed data-highlighted:bg-accent data-highlighted:text-accent-foreground data-disabled:opacity-64 sm:min-h-7 sm:text-sm [&_svg:not([class*='size-'])]:size-4.5 sm:[&_svg:not([class*='size-'])]:size-4 [&_svg]:pointer-events-none [&_svg]:shrink-0",
  checkItemColumns: "grid-cols-[1rem_minmax(0,1fr)] pe-4",
  checkMark: "M5.252 12.7 10.2 18.63 18.748 5.37",
  subTrigger:
    // Exclude the last SVG so leading-icon margin rules cannot remove the chevron's ms-auto alignment.
    "[&>svg:not(:last-child)]:-mx-0.5 flex min-h-8 cursor-pointer items-center gap-2 rounded-sm px-2 py-1 text-base text-foreground outline-none data-disabled:cursor-not-allowed data-disabled:pointer-events-none data-highlighted:bg-accent data-popup-open:bg-accent data-inset:ps-8 data-highlighted:text-accent-foreground data-popup-open:text-accent-foreground data-disabled:opacity-64 sm:min-h-7 sm:text-sm [&_svg:not([class*='size-'])]:size-4.5 sm:[&_svg:not([class*='size-'])]:size-4 [&_svg:not([class*='text-'])]:text-muted-foreground [&>svg:not(:last-child):not([class*='opacity-'])]:opacity-80 [&_svg]:pointer-events-none [&>svg]:shrink-0",
  subTriggerArrow: "-me-0.5 ms-auto opacity-80",
  groupLabel: "px-2 py-1.5 font-medium text-muted-foreground text-xs",
  separator: "mx-2 my-1 h-px bg-border forced-colors:bg-[GrayText]",
  shortcut: "ms-auto font-medium font-sans text-secondary-label text-xs tracking-widest",
  forcedColorsHighlight:
    "forced-colors:data-highlighted:bg-[Highlight]! forced-colors:data-highlighted:text-[HighlightText]! forced-colors:data-highlighted:forced-color-adjust-none forced-colors:data-highlighted:[&_*]:text-[HighlightText]! forced-colors:data-highlighted:[&_[data-slot=kbd]]:bg-transparent!",
  forcedColorsOpenSubmenu:
    "forced-colors:data-popup-open:bg-[Highlight]! forced-colors:data-popup-open:text-[HighlightText]! forced-colors:data-popup-open:forced-color-adjust-none forced-colors:data-popup-open:[&_*]:text-[HighlightText]! forced-colors:data-popup-open:[&_[data-slot=kbd]]:bg-transparent!",
} as const;
