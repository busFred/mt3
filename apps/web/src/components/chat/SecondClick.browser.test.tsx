import "~/index.css";

import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { useRef } from "react";
import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import {
  __resetClientSettingsPersistenceForTests,
  __setClientSettingsForTests,
} from "~/hooks/useSettings";
import { render } from "../../../test/render";
import { PreviewMoreMenu } from "../preview/PreviewMoreMenu";
import { ComposerStashMenu } from "./ComposerStashMenu";

function plainLayout() {
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, layoutMode: "vscode" });
  return { [Symbol.dispose]: __resetClientSettingsPersistenceForTests };
}

const asks = () =>
  page
    .getByRole("status")
    .elements()
    .map((element) => element.textContent);

function Stash(props: {
  readonly ids: readonly string[];
  readonly onDelete: (id: string) => void;
  readonly onClose: () => void;
}) {
  const composerFormRef = useRef<HTMLFormElement>(null);
  return (
    <>
      <form ref={composerFormRef} />
      <ComposerStashMenu
        composerFormRef={composerFormRef}
        entries={props.ids.map((id) => ({
          id,
          createdAt: "2026-10-01T00:00:00.000Z",
          prompt: id,
          attachments: [],
          droppedImageNames: [],
        }))}
        stashShortcutLabel={null}
        onRestore={() => {}}
        onDelete={(entry) => props.onDelete(entry.id)}
        onClose={props.onClose}
      />
    </>
  );
}

it("keeps the first click on one list row when another row takes its place", async () => {
  using _layout = plainLayout();
  const did: string[] = [];
  const props = {
    onDelete: (id: string) => did.push(id),
    onClose: () => did.push("closed"),
  };
  await using screen = await render(<Stash {...props} ids={["first", "second", "third"]} />);
  const remove = (index: number) =>
    page.getByRole("button", { name: "Delete stashed prompt" }).nth(index);
  const question = "Not deleted. Click again to delete this prompt.";
  const list = document.querySelector("[data-slot=scroll-area-viewport]")!;
  expect(list.scrollWidth).toBe(list.clientWidth);
  await userEvent.click(remove(0));
  expect(asks()).toEqual([question, "", ""]);
  await screen.rerender(<Stash {...props} ids={["second", "third"]} />);
  expect(asks()).toEqual(["", ""]);

  await userEvent.click(remove(1));
  await screen.rerender(<Stash {...props} ids={["third"]} />);
  expect(asks()).toEqual([question]);
  await userEvent.keyboard("{Escape}");
  expect(asks()).toEqual([""]);
  expect(did).toEqual([]);

  await userEvent.click(remove(0));
  await userEvent.click(remove(0));
  expect(did).toEqual(["third"]);
});

it("keeps the menu open at the first click on its row, and forgets it with the menu", async () => {
  using _layout = plainLayout();
  let cleared = 0;
  const nothing = () => {};
  await using _screen = await render(
    <PreviewMoreMenu
      enabled
      actions={{
        hardReload: nothing,
        setColorScheme: nothing,
        zoomIn: nothing,
        zoomOut: nothing,
        resetZoom: nothing,
        clearCookies: () => cleared++,
        clearCache: nothing,
      }}
      zoomFactor={1}
      colorScheme="system"
      deviceToolbarVisible={false}
      onToggleDeviceToolbar={nothing}
      nativePictureInPicture={false}
      profileLabel={null}
    />,
  );
  const open = () => userEvent.click(page.getByRole("button", { name: "Preview menu" }));
  const row = page.getByRole("menuitem", { name: "Clear cookies" });
  const question = "Not cleared. Click again to clear the cookies.";
  await open();
  await userEvent.click(row);
  expect(asks()).toEqual([question]);
  await userEvent.hover(page.getByRole("menuitem", { name: "Clear cache" }));
  await expect.poll(asks).toEqual([""]);

  await userEvent.click(row);
  await userEvent.click(document.body, { position: { x: 5, y: 300 } });
  await expect.element(row).not.toBeInTheDocument();
  await open();
  expect(asks()).toEqual([""]);

  await userEvent.hover(row);
  await userEvent.keyboard("{ >3/}");
  expect(asks()).toEqual([question]);
  expect(cleared).toBe(0);
  await userEvent.keyboard("{Enter}");
  expect(cleared).toBe(1);
  await expect.element(row).not.toBeInTheDocument();
});
