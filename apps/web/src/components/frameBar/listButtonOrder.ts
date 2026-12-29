const LIST_BUTTONS = ["settings", "notices", "tasks", "usage"] as const;
export type ListButtonId = (typeof LIST_BUTTONS)[number];

/** The saved order. A button that it does not know, such as a newer one, comes where the standard has it. */
export function listButtonsInOrder(saved: ReadonlyArray<string>): ReadonlyArray<ListButtonId> {
  const order = LIST_BUTTONS.filter((id) => saved.includes(id)).sort(
    (a, b) => saved.indexOf(a) - saved.indexOf(b),
  );
  LIST_BUTTONS.forEach((id, index) => {
    if (!order.includes(id)) order.splice(index, 0, id);
  });
  return order;
}
