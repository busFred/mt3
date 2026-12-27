import "~/index.css";

import { SessionDraftId, type SessionDraft } from "@t3tools/contracts/sessionDrafts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { expect, it, onTestFinished } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import {
  __resetClientSettingsPersistenceForTests,
  __setClientSettingsForTests,
} from "~/hooks/useSettings";
import { render } from "../../../test/render";
import { DRAFTS_OPEN_STORAGE_KEY, DraftsBar } from "./DraftsControl";

function draft(id: string, overrides: Partial<SessionDraft> = {}): SessionDraft {
  return {
    id: SessionDraftId.make(id),
    preview: id,
    fileCount: 0,
    sendAt: null,
    isSending: false,
    error: null,
    revision: 1,
    createdAt: "2026-12-26T12:00:00.000Z",
    ...overrides,
  };
}

function openBar(drafts: ReadonlyArray<SessionDraft>, onRemove = (_draft: SessionDraft) => {}) {
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, layoutMode: "vscode" });
  localStorage.setItem(DRAFTS_OPEN_STORAGE_KEY, "true");
  onTestFinished(() => {
    localStorage.removeItem(DRAFTS_OPEN_STORAGE_KEY);
    __resetClientSettingsPersistenceForTests();
  });
  return render(
    <DraftsBar
      drafts={drafts}
      disabled={false}
      timestampFormat="24-hour"
      editBlockedReason={null}
      onSendNow={() => {}}
      onEdit={() => {}}
      onSetTime={() => {}}
      onRemove={onRemove}
    />,
  );
}

it("removes a draft only on the second click", async () => {
  const removed: SessionDraft[] = [];
  const idea = draft("idea");
  await using _bar = await openBar([idea], (removedDraft) => removed.push(removedDraft));
  const remove = page.getByRole("button", { name: "Remove draft" });
  await userEvent.click(remove);
  await expect
    .element(page.getByRole("status"))
    .toHaveTextContent("Not removed. Click again to remove this draft.");
  expect(removed).toEqual([]);
  await userEvent.click(remove);
  expect(removed).toEqual([idea]);
});

it("says in the row, and in the folded bar, why a draft did not go out", async () => {
  await using _bar = await openBar([
    draft("sent-later", { sendAt: "2099-12-28T14:00:00.000Z" }),
    draft("stuck", { error: "This session is archived." }),
  ]);
  await expect
    .element(page.getByRole("listitem").nth(1))
    .toMatchTextContent("Not sent: This session is archived.");
  await userEvent.click(page.getByRole("button", { name: "2 drafts" }));
  await expect.element(page.getByRole("region")).toMatchTextContent(/Not sent.*Next goes out 2099/);
});
