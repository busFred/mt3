import { useState } from "react";
import { createPortal } from "react-dom";
import { expect, it, onTestFinished } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import appCss from "~/index.css?inline";
import { render } from "../../../test/render";
import { SidebarListParts } from "./SidebarListParts";

const noop = () => {};

function List(props: { readonly height: number }) {
  const [top, setTop] = useState<HTMLUListElement | null>(null);
  return (
    <div className="flex w-64 flex-col" style={{ height: props.height }}>
      <SidebarListParts
        label="Sessions"
        frameRef={null}
        before={null}
        heading={null}
        projectsFolded={false}
        topRef={setTop}
        workspacesRef={null}
        tabsRef={null}
        inert={false}
        onEmptyClick={noop}
      >
        <div data-testid="projects" className="overflow-y-auto">
          <div style={{ height: 300 }} />
        </div>
      </SidebarListParts>
      {top && createPortal(<li style={{ height: 300 }} />, top)}
    </div>
  );
}

it("makes the projects shorter and longer with the line above them", async () => {
  const styles = document.head.appendChild(document.createElement("style"));
  styles.textContent = appCss;
  onTestFinished(() => {
    styles.remove();
    localStorage.clear();
  });
  await using screen = await render(<List height={700} />);
  const top = screen.container.querySelector<HTMLElement>("[data-sidebar-list-top]")!;
  const projects = page.getByTestId("projects").element() as HTMLElement;
  const line = page.getByRole("separator").element() as HTMLElement;
  await expect.poll(() => top.offsetHeight).toBeGreaterThan(299);
  const whole = top.offsetHeight;
  const drag = async (by: number) => {
    const { left, top: y } = line.getBoundingClientRect();
    const at = (type: string, clientY: number) =>
      line.dispatchEvent(
        new PointerEvent(type, { bubbles: true, pointerId: 1, clientX: left + 5, clientY }),
      );
    at("pointerdown", y);
    at("pointermove", y + by);
    at("pointerup", y + by);
  };

  // With room for all, down makes the projects shorter, at the bottom, and up brings them back.
  await drag(120);
  await expect.poll(() => projects.offsetHeight).toBe(180);
  expect(top.offsetHeight).toBe(whole);
  expect(projects.scrollHeight).toBe(300);
  expect(projects.getBoundingClientRect().bottom).toBe(700 + projects.parentElement!.offsetTop);
  await drag(-60);
  await expect.poll(() => projects.offsetHeight).toBe(240);
  // Not past the last project, so no empty strip takes the sessions' room.
  await drag(-500);
  await expect.poll(() => projects.offsetHeight).toBe(300);
  expect(top.offsetHeight).toBe(whole);

  // Without room for all, the sessions have it until the projects are made longer.
  await screen.rerender(<List height={460} />);
  await expect.poll(() => projects.offsetHeight).toBeLessThan(170);
  expect(top.offsetHeight).toBe(whole);
  line.focus();
  await userEvent.keyboard("{End}");
  expect(projects.offsetHeight).toBe(300);
  expect(top.offsetHeight).toBeLessThan(165);
  await userEvent.keyboard("{Home}");
  expect(projects.offsetHeight).toBe(90);

  // A lower window leaves both parts in sight.
  await userEvent.keyboard("{End}");
  await screen.rerender(<List height={220} />);
  expect(top.offsetHeight).toBe(60);
  expect(projects.offsetHeight).toBeGreaterThan(89);
  await userEvent.dblClick(line);
  await screen.rerender(<List height={700} />);
  expect([top.offsetHeight, projects.offsetHeight]).toEqual([whole, 300]);
});
