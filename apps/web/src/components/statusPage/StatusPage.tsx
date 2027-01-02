import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { SessionUpdateId } from "@t3tools/contracts/sessionUpdates";
import { Link } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";
import { T, useGT } from "gt-react";
import { ChevronRightIcon, ListIcon, NetworkIcon, PanelRightCloseIcon } from "lucide-react";
import { type ReactNode, useSyncExternalStore } from "react";

import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useNowMinute } from "~/hooks/useNowMinute";
import { useClientSettings, useLayoutMode } from "~/hooks/useSettings";
import { getDocumentActivity, subscribeDocumentActivity } from "~/lib/documentActivity";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { cn } from "~/lib/utils";
import { useQuietThreadShell } from "~/state/entities";
import { environmentThreadShells } from "~/state/threads";
import { textDirection } from "~/textDirection";
import { paneWindowIdOf } from "~/threadPopoutStore";
import { buildThreadRouteParams } from "~/threadRoutes";
import { dateTimeFormatOf, formatDayAwareTimestamp } from "~/timestampFormat";
import { useVscodeLayout } from "~/vscodeLayout";
import { figuresAndUpdatesEnabledAtom } from "../chat/figuresAndUpdatesEnabled";
import { Button } from "../ui/button";
import { ScrollArea } from "../ui/scroll-area";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
  WorkspaceBreadcrumbText,
} from "../WorkspaceBreadcrumb";
import { StatusDrawing } from "./StatusDrawing";
import { StatusList } from "./StatusList";
import { StateDot, StatusProjectsContext, useStateName } from "./StatusParts";
import { groupOfPage, isGroupStatusPage } from "./statusPageId";
import { STATUS_STATES, type StatusRoot, type StatusTree } from "./statusTree.logic";
import { useStatusPageName } from "./useStatusPage";
import { useStatusReading } from "./useStatusReading";
import { useStatusTree } from "./useStatusTree";

/** Whether one of these machines, by their ids in lines, has such pages switched on. */
const hasPagesAtom = Atom.family((machines: string) =>
  Atom.make((get) =>
    (machines.split("\n") as EnvironmentId[]).some((id) => get(figuresAndUpdatesEnabledAtom(id))),
  ).pipe(Atom.withLabel("web-status-page:enabled")),
);

const ViewKind = Schema.Literals(["list", "drawing"]);
type ViewKind = typeof ViewKind.Type;
const VIEW_KEY = "t3code:status-page:view";

function ViewSwitch({
  kind,
  onChange,
}: {
  readonly kind: ViewKind;
  readonly onChange: (kind: ViewKind) => void;
}) {
  const gt = useGT();
  return (
    <ToggleGroup
      aria-label={gt`How the page shows the sessions`}
      value={[kind]}
      onValueChange={([next]) => {
        if (next === "list" || next === "drawing") onChange(next);
      }}
    >
      <Toggle value="list">
        <ListIcon />
        {gt({ context: "the sessions as rows" })`List`}
      </Toggle>
      <Toggle value="drawing">
        <NetworkIcon />
        {gt({ context: "the sessions as boxes with lines" })`Drawing`}
      </Toggle>
    </ToggleGroup>
  );
}

/** The page below its bar. It reads nothing itself. */
export function StatusPageContent({
  pageKey,
  title,
  tree,
  projects,
  notices,
}: {
  /** What the reader folded is kept under it. */
  readonly pageKey: string;
  readonly title: string;
  readonly tree: StatusTree;
  readonly projects: ReadonlyMap<string, EnvironmentProject>;
  readonly notices: ReadonlyArray<string>;
}) {
  const gt = useGT();
  const stateName = useStateName();
  const reading = useStatusReading(pageKey);
  const timestampFormat = useClientSettings(dateTimeFormatOf);
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const [kind, setKind] = useLocalStorage(VIEW_KEY, "list", ViewKind);
  const { top, counts, changedAt } = tree;
  const { only } = reading.view;
  const states = STATUS_STATES.filter((state) => counts[state] > 0 || state === only);
  const head = (
    <>
      {notices.map((notice) => (
        <p key={notice} role="status" dir="auto" className="mb-3 border px-3 py-1.5 wrap-anywhere">
          {notice}
        </p>
      ))}
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <h1
          dir={textDirection(title)}
          className="min-w-0 flex-1 basis-48 text-lg font-semibold wrap-anywhere"
        >
          {gt({
            context: "title of the page that shows who works on what",
          })`Status of ${{ name: title }}`}
        </h1>
        <ViewSwitch kind={kind} onChange={setKind} />
      </div>
      <p className="mt-2 text-muted-foreground">
        {gt`Filled in by T3 Code from the sessions and their notes.`}
        {changedAt === null
          ? null
          : ` ${gt`Last change ${{ time: formatDayAwareTimestamp(changedAt, timestampFormat, now) }}.`}`}
      </p>
      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1">
        {states.map((state) => (
          <button
            key={state}
            type="button"
            aria-pressed={only === state}
            onClick={() => reading.toggleOnly(state)}
            className={cn(
              "flex cursor-pointer items-center gap-1.5 rounded-sm outline-none hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
              only === state && "font-semibold underline",
              only !== null && only !== state && "text-muted-foreground",
            )}
          >
            <StateDot state={state} />
            <span aria-hidden>
              {counts[state]} {stateName(state)}
            </span>
            <span className="sr-only">{counts[state]}</span>
          </button>
        ))}
      </div>
      {tree.isCut ? (
        <p className="mt-3 text-muted-foreground">
          {gt`There are more sessions than this page shows.`}
        </p>
      ) : null}
    </>
  );
  return (
    <StatusProjectsContext value={projects}>
      {kind === "list" || top === null ? (
        <ScrollArea radius="none" className="min-h-0 flex-1" focusRing={false}>
          <div className="px-4 pt-6 pb-16 select-text @2xl/update:px-8">
            <article className="chat-content-lane chat-text text-sm">
              {head}
              {top ? <StatusList top={top} reading={reading} /> : null}
            </article>
          </div>
        </ScrollArea>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col text-sm">
          <div className="shrink-0 px-4 pt-6 pb-3 @2xl/update:px-8">
            <div className="chat-content-lane chat-text">{head}</div>
          </div>
          <ScrollArea radius="none" className="min-h-0 flex-1" focusRing={false}>
            <div className="w-max min-w-full px-4 pt-1 pb-8 @2xl/update:px-8">
              <StatusDrawing top={top} reading={reading} />
            </div>
          </ScrollArea>
        </div>
      )}
    </StatusProjectsContext>
  );
}

/** Says in one sentence why there is nothing to see. */
function PageNotice({ children }: { readonly children: ReactNode }) {
  return (
    <p
      role="status"
      dir="auto"
      className="m-auto max-w-120 px-6 py-12 text-center text-sm text-balance wrap-anywhere"
    >
      {children}
    </p>
  );
}

function StatusOfRoot({
  root,
  title,
  pageKey,
  visible,
}: {
  readonly root: StatusRoot;
  readonly title: string;
  readonly pageKey: string;
  readonly visible: boolean;
}) {
  const gt = useGT();
  const view = useOwnerWindow();
  const inSight = useSyncExternalStore(
    (listener) => subscribeDocumentActivity(listener, view),
    () => getDocumentActivity(view).visible,
  );
  const { tree, projects, away, problems } = useStatusTree(root, visible && inSight);
  const thisMachine = gt`this machine`;
  const notices = [
    ...away.map(
      (machine) =>
        gt`${{ machine: machine ?? gt`A machine` }} is not connected, so its rows may be old.`,
    ),
    ...problems.map(
      ({ machine, problem }) =>
        gt`The notes on ${{ machine: machine ?? thisMachine }} could not be read: ${{ reason: problem }}`,
    ),
  ];
  return (
    <StatusPageContent
      pageKey={pageKey}
      title={title}
      tree={tree}
      projects={projects}
      notices={notices}
    />
  );
}

/** Who works on what below a session or in a group. mt3 fills it in; nobody writes it. */
export default function StatusPage({
  threadRef,
  pageId,
  visible,
  besideChat = null,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly pageId: SessionUpdateId;
  readonly visible: boolean;
  /** Set in its chat's column, which has its name and buttons. */
  readonly besideChat?: "beside" | "covers" | null;
}) {
  const gt = useGT();
  const view = useOwnerWindow();
  const name = useStatusPageName();
  const layout = useVscodeLayout(useLayoutMode() === "vscode");
  const shell = useQuietThreadShell(threadRef);
  const threads = useAtomValue(environmentThreadShells.quietThreadShellsAtom);
  const isOfGroup = isGroupStatusPage(pageId);
  const group = isOfGroup ? groupOfPage(pageId, threads, shell?.group ?? null) : null;
  const machines = isOfGroup
    ? threads.flatMap((thread) =>
        thread.group && thread.group.id === group?.id ? [thread.environmentId] : [],
      )
    : [threadRef.environmentId];
  const isEnabled = useAtomValue(hasPagesAtom([...new Set(machines)].sort().join("\n")));
  const key = scopedThreadKey(threadRef);
  const title = group?.name ?? (shell?.title.trim() || gt`Session`);
  const root: StatusRoot | null = isOfGroup
    ? group && { kind: "group", group }
    : shell && { kind: "session", key };
  return (
    <div className="@container/update relative flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      {besideChat ? null : (
        <header className="flex h-10 shrink-0 items-center gap-1.5 ps-3 pe-3">
          <WorkspaceBreadcrumb
            ariaLabel={gt`Place of the page`}
            density="compact"
            className="flex-1"
          >
            <WorkspaceBreadcrumbItem className="min-w-0 shrink">
              {isOfGroup ? (
                <WorkspaceBreadcrumbText dir={textDirection(title)}>
                  {title}
                </WorkspaceBreadcrumbText>
              ) : (
                <Link
                  to="/$environmentId/$threadId"
                  params={buildThreadRouteParams(threadRef)}
                  className="min-w-0 rounded-sm outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <WorkspaceBreadcrumbText dir={textDirection(title)}>
                    {title}
                  </WorkspaceBreadcrumbText>
                </Link>
              )}
            </WorkspaceBreadcrumbItem>
            <WorkspaceBreadcrumbSeparator>
              <ChevronRightIcon className="size-3.5" />
            </WorkspaceBreadcrumbSeparator>
            <WorkspaceBreadcrumbItem current className="shrink-0">
              <WorkspaceBreadcrumbText>{name}</WorkspaceBreadcrumbText>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
          {layout && !isOfGroup ? (
            <Button
              variant="ghost"
              size="sm"
              aria-label={gt`Back to its chat`}
              onClick={() =>
                layout.openUpdatePageInChat(
                  threadRef,
                  { id: pageId, name },
                  { windowId: paneWindowIdOf(view) },
                )
              }
            >
              <PanelRightCloseIcon />
              <span className="@max-md/update:hidden">
                <T>Back to its chat</T>
              </span>
            </Button>
          ) : null}
        </header>
      )}
      {root === null ? (
        <PageNotice>
          {isOfGroup
            ? gt`This group does not exist any more.`
            : gt`The session of this page is not here any more.`}
        </PageNotice>
      ) : !isEnabled ? (
        <PageNotice>{gt`Figures and updates are switched off in the settings of its machine.`}</PageNotice>
      ) : (
        <StatusOfRoot
          key={`${key}:${pageId}`}
          root={root}
          title={title}
          pageKey={`${key}:${pageId}`}
          visible={visible}
        />
      )}
    </div>
  );
}
