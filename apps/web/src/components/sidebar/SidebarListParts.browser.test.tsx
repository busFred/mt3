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

it("takes room from the upper part only as far as the projects need it", async () => {
  const styles = document.head.appendChild(document.createElement("style"));
  styles.textContent = appCss;
  onTestFinished(() => {
    styles.remove();
    localStorage.clear();
  });
  await using screen = await render(<List height={700} />);
  const top = screen.container.querySelector<HTMLElement>("[data-sidebar-list-top]")!;
  const line = page.getByRole("separator").element() as HTMLElement;
  const lowerTop = () => page.getByTestId("projects").element().getBoundingClientRect().top;
  const gap = () => lowerTop() - top.getBoundingClientRect().bottom;
  await expect.poll(() => top.offsetHeight).toBeGreaterThan(299);
  const whole = top.offsetHeight;

  line.focus();
  await userEvent.keyboard("{Home}");
  expect(top.offsetHeight).toBe(whole);

  await screen.rerender(<List height={460} />);
  await userEvent.keyboard("{Home}");
  expect(top.offsetHeight).toBeGreaterThan(100);
  expect(top.offsetHeight).toBeLessThan(200);
  expect(gap()).toBeLessThan(12);

  await screen.rerender(<List height={300} />);
  await userEvent.keyboard("{Home}");
  expect(top.offsetHeight).toBe(60);
  expect(gap()).toBeLessThan(12);
  await screen.rerender(<List height={700} />);
  expect(top.offsetHeight).toBe(whole);
});
