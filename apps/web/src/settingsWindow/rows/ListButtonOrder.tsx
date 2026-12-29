import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { restrictToParentElement, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useGT } from "gt-react";
import {
  BellIcon,
  CalendarClockIcon,
  ChartNoAxesColumnIcon,
  GripVerticalIcon,
  SettingsIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import { type ListButtonId, listButtonsInOrder } from "~/components/frameBar/listButtonOrder";
import { Button } from "~/components/ui/button";
import { useHiddenNavigationEntries } from "~/hooks/useHiddenNavigationEntries";
import { cn } from "~/lib/utils";

import { useSettingValue } from "../rows";
import { SwitchControl } from "../ui/controls";

const ICONS = {
  settings: SettingsIcon,
  notices: BellIcon,
  tasks: CalendarClockIcon,
  usage: ChartNoAxesColumnIcon,
} satisfies Record<ListButtonId, unknown>;

/** The buttons under the session list of the VS Code-like layout, in an order of the user's own. */
export function ListButtonOrder() {
  const gt = useGT();
  const { value, set } = useSettingValue("listButtonOrder");
  const [hidden, setHidden] = useHiddenNavigationEntries();
  const order = listButtonsInOrder(value);
  const names = {
    settings: gt`Settings`,
    notices: gt`Notices`,
    tasks: gt`Scheduled tasks`,
    usage: gt`Usage`,
  } satisfies Record<ListButtonId, string>;
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    const from = order.findIndex((id) => id === active.id);
    const to = order.findIndex((id) => id === over?.id);
    if (from !== -1 && to !== -1 && from !== to) set(arrayMove([...order], from, to));
  };
  return (
    <DndContext
      sensors={sensors}
      modifiers={[restrictToVerticalAxis, restrictToParentElement]}
      collisionDetection={closestCenter}
      onDragEnd={handleDragEnd}
    >
      <SortableContext items={[...order]} strategy={verticalListSortingStrategy}>
        <ol aria-label={gt`Small buttons under the list`}>
          {order.map((id) => (
            <ButtonRow key={id} id={id} name={names[id]}>
              {id === "usage" ? (
                <SwitchControl
                  label={gt`Show ${{ name: names[id] }}`}
                  checked={!hidden.includes(id)}
                  onChange={(shown) =>
                    setHidden((current) =>
                      shown ? current.filter((entry) => entry !== id) : [...current, id],
                    )
                  }
                />
              ) : null}
            </ButtonRow>
          ))}
        </ol>
      </SortableContext>
    </DndContext>
  );
}

function ButtonRow({
  id,
  name,
  children,
}: {
  readonly id: ListButtonId;
  readonly name: string;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id });
  const Icon = ICONS[id];
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        "flex h-9 items-center gap-2 border-b border-border text-sm",
        isDragging && "relative z-10 bg-background shadow-sm",
      )}
    >
      <span className="flex touch-none">
        <Button
          ref={setActivatorNodeRef}
          size="icon-micro"
          variant="ghost-muted"
          {...attributes}
          {...listeners}
          aria-label={gt`Move ${{ name }}`}
        >
          <GripVerticalIcon aria-hidden />
        </Button>
      </span>
      <Icon aria-hidden className="size-4 shrink-0" />
      <span className="min-w-0 flex-1">{name}</span>
      {children}
    </li>
  );
}
