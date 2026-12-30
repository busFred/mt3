import type { useGT } from "gt-react";
import { expect, it } from "vite-plus/test";

import { resolveConfirmDialogCopy } from "../../components/ConfirmDialogHost";
import { askWithSessions } from "./workingSessions";

const gt = String.raw as unknown as ReturnType<typeof useGT>;

it("asks its own question, also when a session's title is one", () => {
  const question = "Remove Claude from T3 Code? The account itself stays as it is.";
  const asked = askWithSessions(question, ["Why is it slow?"], gt);
  expect(resolveConfirmDialogCopy(asked, String as never)).toEqual({
    title: "Remove Claude from T3 Code?",
    description:
      "The account itself stays as it is.\n\nThis session is working and stops:\n• Why is it slow?",
  });
});
