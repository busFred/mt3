import type { DesktopBridge } from "@t3tools/contracts/ipc";
import { expect, it, vi } from "vite-plus/test";
import { fakeTimers } from "../../test/render";
import { trackFingerRoom } from "./fingerRoom";

const root = document.documentElement;
const roomy = () => root.hasAttribute("data-finger-room");
const pointer = (type: string, pointerType: string) =>
  document.body.dispatchEvent(new PointerEvent(type, { pointerType, bubbles: true }));

/** `coarse` is what the page's media query says; it can keep an old answer after a flip. */
function start(
  stack: DisposableStack,
  coarse: boolean,
  isInLaptopPosition: () => Promise<boolean | null>,
  { knowsThatItFolds = false } = {},
) {
  let changed = () => {};
  if (!knowsThatItFolds) localStorage.removeItem("t3code:laptop-folds:v1");
  const saved = window.desktopBridge;
  stack.defer(() => void Object.assign(window, { desktopBridge: saved }));
  Object.assign(window, {
    desktopBridge: {
      isInLaptopPosition,
      onLaptopPositionChange: (listener) => {
        changed = listener;
        return () => {};
      },
    } as Partial<DesktopBridge>,
  });
  const media = Object.assign(new EventTarget(), { matches: coarse }) as MediaQueryList;
  const matchMedia = vi.spyOn(window, "matchMedia").mockReturnValue(media);
  stack.defer(() => matchMedia.mockRestore());
  stack.defer(trackFingerRoom());
  return { flip: () => changed() };
}

/** Every change of the mark while the user works by turns with a finger and a mouse. */
async function changesWhileWorking(stack: DisposableStack) {
  const changes: MutationRecord[] = [];
  const observer = new MutationObserver((records) => changes.push(...records));
  observer.observe(root, { attributes: true, attributeFilter: ["data-finger-room"] });
  stack.defer(() => observer.disconnect());
  using _timers = fakeTimers();
  for (const pointerType of ["touch", "mouse", "touch", "pen", "mouse"]) {
    pointer("pointermove", pointerType);
    pointer("pointerdown", pointerType);
    pointer("pointerup", pointerType);
    vi.advanceTimersByTime(1500);
  }
  await vi.advanceTimersByTimeAsync(1500);
  return changes;
}

it("keeps every size in laptop mode, whatever touches the screen", async () => {
  using stack = new DisposableStack();
  start(stack, true, async () => true);
  await vi.waitFor(() => expect(roomy()).toBe(false));
  expect(await changesWhileWorking(stack)).toEqual([]);
});

it("keeps every size in tablet mode, whatever touches the screen", async () => {
  using stack = new DisposableStack();
  start(stack, true, async () => false);
  expect(roomy()).toBe(true);
  expect(await changesWhileWorking(stack)).toEqual([]);
  expect(roomy()).toBe(true);
});

it("changes the sizes at the flip and not at the first touch after it", async () => {
  using stack = new DisposableStack();
  let laptop = true;
  // The media query misses the flip.
  const { flip } = start(stack, false, async () => laptop);
  await vi.waitFor(() => expect(roomy()).toBe(false));
  pointer("pointermove", "mouse");
  laptop = false;
  flip();
  await vi.waitFor(() => expect(roomy()).toBe(true));
  expect(await changesWhileWorking(stack)).toEqual([]);
  laptop = true;
  flip();
  await vi.waitFor(() => expect(roomy()).toBe(false));
});

it("has room at once in a window that opens on the folded laptop", async () => {
  using stack = new DisposableStack();
  {
    using before = new DisposableStack();
    start(before, false, async () => true);
    await vi.waitFor(() => expect(localStorage.getItem("t3code:laptop-folds:v1")).toBe("true"));
  }
  start(stack, false, async () => false, { knowsThatItFolds: true });
  await vi.waitFor(() => expect(roomy()).toBe(true));
});
