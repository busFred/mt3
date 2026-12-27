import { PointerSensor, type PointerSensorProps } from "@dnd-kit/core";

/**
 * A pointer drag that also works in a window the chat was moved to. Its nodes were made in the main
 * window, and dnd-kit takes a node that is no `HTMLElement` of its own window for one of the main
 * document, so it would wait there for the pointer. The window itself it reads right.
 */
export class WindowPointerSensor extends PointerSensor {
  constructor(props: PointerSensorProps) {
    const { target, clientX, clientY } = props.event as PointerEvent;
    const view = (target as Node | null)?.ownerDocument?.defaultView;
    super(
      view
        ? { ...props, event: { target: view, clientX, clientY } as unknown as PointerEvent }
        : props,
    );
  }
}
