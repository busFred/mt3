/**
 * This fork is called mt3, while its source keeps upstream's "T3 Code" so that upstream's changes
 * merge cleanly. The web and desktop builds rename the app in the texts they show.
 */
export const APP_NAME = "mt3";

const KEPT = [
  // Notes the server writes into a message, and the code that finds them again.
  String.raw`\[T3 Code: [^\]\n]*`,
  // A linked machine's session label, which both sides compare.
  "T3 Code · ",
  // Folders, programs and extensions with the old name.
  String.raw`T3 Code \\?\((?:Alpha|Beta|Dev|Nightly)\b`,
  String.raw`T3 Code \\\(`,
  String.raw`T3 Code\.(?:exe|app|AppImage)\b`,
  "/T3 Code/",
  "T3 Code SnapShots",
  "T3 Code (?:GNOME )?extension",
  // Upstream's own: its releases, its layout, its phone apps, its report to its team.
  "[Uu]pstream T3 Code",
  "[Oo]fficial T3 Code",
  "T3 Code's own layout",
  "T3 Code app for iPhone",
  "T3 Code for phones",
  "T3 Code Mobile",
  "(?:Install|Use) T3 Code on your phone",
  String.raw`· T3 Code \$`,
  "T3 Code Wrapped",
  "(?:report|feedback) about T3 Code",
  "T3 Code problem",
];
const NAME = new RegExp(String.raw`(${KEPT.join("|")})|\b([Aa]) T3 Code\b|T3 Code\b`, "g");

/** Whole files about upstream's service, theme or project. */
const KEPT_FILES =
  /\/(?:components\/wrapped\/|GitHubStarPrompt|ThemePreviewCircles|ThemeImportDialog|state\/wrapped|accessMatrix)/;
const RENAMED_FILES = /\/(?:apps\/(?:web|desktop)|packages\/client-runtime)\/src\/.*\.[cm]?tsx?$/;

export const withAppName = (text: string): string =>
  text.replace(NAME, (_match, kept?: string, article?: string) =>
    kept !== undefined ? kept : article !== undefined ? `${article}n ${APP_NAME}` : APP_NAME,
  );

export const showsAppName = (id: string): boolean => {
  const file = id.split("?", 1)[0]!.replaceAll("\\", "/");
  return RENAMED_FILES.test(file) && !KEPT_FILES.test(file);
};

/** For Vite and Rolldown. First in the list, before a compiler reads the texts. */
export const appNamePlugin = {
  name: "mt3:app-name",
  enforce: "pre" as const,
  transform(code: string, id: string) {
    if (!code.includes("T3 Code") || !showsAppName(id)) return null;
    return { code: withAppName(code), map: null };
  },
};
