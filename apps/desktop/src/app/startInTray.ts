/** On the command line of a start at sign-in: the app stays in the tray until the user opens it. */
export const START_IN_TRAY_ARGUMENT = "--start-in-tray";

export const startsInTray = (args: ReadonlyArray<string>) => args.includes(START_IN_TRAY_ARGUMENT);
