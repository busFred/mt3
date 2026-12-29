import type { DesktopBridge } from "@t3tools/contracts/ipc";
import { expect, it, vi } from "vite-plus/test";
import { trackFingerRoom } from "./fingerRoom";

const root = document.documentElement;
const roomy = () => root.hasAttribute("data-finger-room");
const pointer = (type: string, pointerType: string) =>
  document.body.dispatchEvent(new PointerEvent(type, { pointerType, bubbles: true }));

/** The page still says tablet, as it can after the laptop was folded back. */
function start(stack: DisposableStack, isTabletMode: () => Promise<boolean | null>) {
  const saved = window.desktopBridge;
  stack.defer(() => void Object.assign(window, { desktopBridge: saved }));
  Object.assign(window, { desktopBridge: { isTabletMode } as Partial<DesktopBridge> });
  const media = Object.assign(new EventTarget(), { matches: true }) as MediaQueryList;
  const matchMedia = vi.spyOn(window, "matchMedia").mockReturnValue(media);
  stack.defer(() => matchMedia.mockRestore());
  stack.defer(trackFingerRoom());
}

it("keeps every size on a tap in laptop mode", async () => {
  using stack = new DisposableStack();
  const isTabletMode = vi.fn(async () => false);
  start(stack, isTabletMode);
  await vi.waitFor(() => expect(roomy()).toBe(false));

  pointer("pointermove", "mouse");
  const changes: MutationRecord[] = [];
  const observer = new MutationObserver((records) => changes.push(...records));
  observer.observe(root, { attributes: true, attributeFilter: ["data-finger-room"] });
  stack.defer(() => observer.disconnect());
  pointer("pointerdown", "touch");
  pointer("pointerup", "touch");
  await vi.waitFor(() => expect(isTabletMode).toHaveBeenCalledTimes(2));
  await isTabletMode.mock.results[1]!.value;
  await vi.waitFor(() => expect(roomy()).toBe(false));
  expect(changes).toEqual([]);
});

it("makes room for a finger while the laptop is folded, and not for a mouse", async () => {
  using stack = new DisposableStack();
  start(stack, async () => true);
  expect(roomy()).toBe(true);
  pointer("pointermove", "mouse");
  expect(roomy()).toBe(false);
  pointer("pointerup", "touch");
  await vi.waitFor(() => expect(roomy()).toBe(true));
});
