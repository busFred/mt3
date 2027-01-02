import { shownBelow, type StatusNode, type StatusView } from "./statusTree.logic";

export const BOX_WIDTH = 214;
export const BOX_HEIGHT = 62;
const COLUMN = 250;
const ROW = 74;
/** A box stands in the middle of those below it, but near their first row: a page opens at the top. */
const MAX_DROP = 5.5 * ROW;

export interface StatusBox {
  readonly key: string;
  readonly x: number;
  readonly y: number;
  readonly of:
    | {
        readonly kind: "node";
        readonly node: StatusNode;
        readonly isFolded: boolean;
        readonly isFinished: boolean;
      }
    | { readonly kind: "finished"; readonly above: StatusNode; readonly count: number }
    | { readonly kind: "more"; readonly listKey: string; readonly count: number };
}
type Placed = Omit<StatusBox, "x" | "y"> & { readonly below: ReadonlyArray<Placed> };

function shownBoxes(
  node: StatusNode,
  isFinished: boolean,
  view: StatusView,
  limitOf: (listKey: string) => number,
): Placed {
  const { isFolded, below, finished } = shownBelow(node, view);
  const inList = (
    nodes: ReadonlyArray<StatusNode>,
    listKey: string,
    areFinished: boolean,
  ): ReadonlyArray<Placed> => {
    const limit = limitOf(listKey);
    return [
      ...nodes.slice(0, limit).map((inner) => shownBoxes(inner, areFinished, view, limitOf)),
      ...(nodes.length > limit
        ? [
            {
              key: `more:${listKey}`,
              of: { kind: "more", listKey, count: nodes.length - limit } as const,
              below: [],
            },
          ]
        : []),
    ];
  };
  return {
    key: node.key,
    of: { kind: "node", node, isFolded, isFinished },
    below: [
      ...inList(below, `below:${node.key}`, view.only === "done"),
      ...(finished
        ? [
            {
              key: `finished:${node.key}`,
              of: { kind: "finished", above: node, count: finished.count } as const,
              below: inList(finished.rows ?? [], `finished:${node.key}`, true),
            },
          ]
        : []),
    ],
  };
}

/** Where each box and line of the drawing goes. */
export function drawStatus(
  top: StatusNode,
  view: StatusView,
  limitOf: (listKey: string) => number,
) {
  const boxes: StatusBox[] = [];
  const lines: Array<{ readonly key: string; readonly path: string }> = [];
  let rows = 0;
  let columns = 0;
  const put = ({ below, ...box }: Placed, depth: number): number => {
    columns = Math.max(columns, depth + 1);
    const x = depth * COLUMN;
    const firstRow = rows * ROW;
    const places = below.map((inner) => put(inner, depth + 1));
    const y =
      places.length === 0
        ? rows++ * ROW
        : Math.min((places[0]! + places.at(-1)!) / 2, firstRow + MAX_DROP);
    boxes.push({ ...box, x, y });
    const middle = x + BOX_WIDTH + (COLUMN - BOX_WIDTH) / 2;
    for (const [index, place] of places.entries()) {
      lines.push({
        key: below[index]!.key,
        path: `M${x + BOX_WIDTH} ${y + BOX_HEIGHT / 2}H${middle}V${place + BOX_HEIGHT / 2}H${x + COLUMN}`,
      });
    }
    return y;
  };
  put(shownBoxes(top, false, view, limitOf), 0);
  return {
    // From the top down and then to the right, as the keyboard goes through them.
    boxes: boxes.toSorted((left, right) => left.x - right.x || left.y - right.y),
    lines,
    width: columns * COLUMN - (COLUMN - BOX_WIDTH),
    height: rows * ROW - (ROW - BOX_HEIGHT),
  };
}
