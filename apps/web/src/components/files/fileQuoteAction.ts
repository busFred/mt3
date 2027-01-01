import { createContext, type RefObject, useContext, useImperativeHandle } from "react";

/** Cites or copies the selected lines; false when nothing is selected. */
export type QuoteFileSelection = (copies?: boolean) => boolean;

export interface FileQuoteAction {
  readonly shortcutLabel: string | null;
  readonly quoteSelection: RefObject<QuoteFileSelection | null>;
}

/** Lets the file panel's shortcut reach the source view it shows, however deep that is mounted. */
export const FileQuoteActionContext = createContext<FileQuoteAction | null>(null);

export function useRegisterFileQuote(quote: QuoteFileSelection): void {
  const action = useContext(FileQuoteActionContext);
  useImperativeHandle(action?.quoteSelection ?? null, () => quote);
}
