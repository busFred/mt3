import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { msg, T, useGT, useMessages, plural, part, Var } from "gt-react";
import { type ReactNode, type RefObject, useRef } from "react";
import { APP_VERSION } from "~/branding";
import { cn } from "~/lib/utils";
import { environmentIdsKey } from "~/state/environmentAtomList";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { MiddleTruncate } from "../ui/middle-truncate";
import { ScrollArea } from "../ui/scroll-area";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { machineWorkAtom } from "./machineWork";
import {
  inUpdateOrder,
  NO_UPDATE_CHOICE,
  type RestartingMachine,
  T3_CODE_UPDATE,
  tickUpdates,
  type UpdateChoice,
  type UpdateEverythingRow,
  updateKindsOf,
  updateTickState,
} from "./updateEverything.logic";

interface UpdateEverythingDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly version: string | null;
  /** `version` is where servers move to; this app has no update in this run. */
  readonly serversOnly?: boolean;
  readonly rows: ReadonlyArray<UpdateEverythingRow>;
  readonly restarts: ReadonlyArray<RestartingMachine>;
  readonly onConfirm: () => void;
  /** Overrides the "Update machines" title, for an update-track switch. */
  readonly title?: string;
  readonly confirmLabel?: string;
  readonly notes?: ReadonlyArray<string>;
  readonly releaseNotes?: ReactNode;
  /** Shown in place of running-thread counts; disables the confirm button. */
  readonly disabledReason?: string | null;
  /** The confirmed work is starting; it cannot be cancelled from here. */
  readonly busy?: boolean;
  /** Machines are still looking for provider updates, so more rows can appear. */
  readonly checking?: boolean;
  /** The columns: T3 Code, and each agent program with an update. */
  readonly kinds?: ReadonlyArray<{ readonly id: string; readonly label: string }>;
  /** Without it there are no ticks: a track switch moves all of the machines. */
  readonly choice?: UpdateChoice | null;
  readonly onChoiceChange?: (choice: UpdateChoice) => void;
}

type UpdateEverythingDialogContentProps = Omit<
  UpdateEverythingDialogProps,
  "open" | "onOpenChange"
> & {
  readonly cancelRef: RefObject<HTMLButtonElement | null>;
};

export function UpdateEverythingDialog({
  open,
  onOpenChange,
  ...content
}: UpdateEverythingDialogProps) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      {/* Refocusing the trigger after a pointer close shows its focus ring and opens its tooltip. */}
      <AlertDialogPopup
        // Starts at a fixed height, so a machine that turns up does not move the others.
        className="sm:row-start-1 sm:row-end-4 sm:mt-[12vh] sm:max-h-[calc(100%-12vh)] sm:max-w-3xl sm:self-start"
        data-plain-buttons=""
        initialFocus={cancelRef}
        finalFocus={(closeType) => closeType === "keyboard"}
      >
        <UpdateEverythingDialogContent {...content} cancelRef={cancelRef} />
      </AlertDialogPopup>
    </AlertDialog>
  );
}

const APP_LABELS = {
  server: msg("Server"),
  "desktop-app": msg("Server, app"),
  "server-and-app": msg("Server, app"),
  app: msg("App"),
} as const;

const cellClass =
  "h-9 border-b border-border pe-6 py-1.5 text-start align-middle font-normal whitespace-nowrap";
/** One height for ticks and words, so that they stand on one line. */
const lineClass = "flex h-5 items-center gap-2";
const machineCellClass = cn(cellClass, "sticky start-0 z-1 bg-background");

function UpdateEverythingDialogContent({
  version,
  serversOnly = false,
  rows,
  restarts,
  onConfirm,
  cancelRef,
  title,
  confirmLabel,
  notes = [],
  releaseNotes = null,
  disabledReason = null,
  busy = false,
  checking = false,
  kinds = [],
  choice = null,
  onChoiceChange,
}: UpdateEverythingDialogContentProps) {
  const gt = useGT();
  const work = useAtomValue(
    machineWorkAtom(environmentIdsKey(rows.flatMap(({ environmentId }) => environmentId ?? []))),
  );
  const runningOn = (environmentId: EnvironmentId) => work.get(environmentId)?.running ?? 0;
  const sum = (machines: ReadonlyArray<RestartingMachine>) =>
    machines.reduce((count, { environmentId }) => count + runningOn(environmentId), 0);
  const stopped = sum(restarts.filter((machine) => !machine.continuesThreads));
  const continuing = sum(restarts.filter((machine) => machine.continuesThreads));
  const running = stopped + continuing;
  const offered = rows.filter((row) => updateKindsOf(row).length > 0);
  const updating =
    choice === null
      ? offered.length
      : offered.filter((row) => updateTickState(choice, rows, { row }) !== "off").length;
  const offersNothing = title === undefined && offered.length === 0;
  const hasBody = notes.length > 0 || rows.length > 0 || releaseNotes !== null;

  return (
    <>
      <AlertDialogHeader className="shrink-0">
        <AlertDialogTitle>
          {title ??
            (offered.length > 0
              ? gt`Update machines`
              : checking
                ? gt`Checking for updates…`
                : hasBody
                  ? gt`Nothing to update`
                  : gt`Everything is up to date`)}
        </AlertDialogTitle>
        {title !== undefined || offered.length > 0 ? (
          <AlertDialogDescription>
            {version === null ? null : serversOnly ? (
              // Servers move to this app's version, which is not always the newest release.
              <T>
                Servers to{" "}
                <span className="font-mono text-xs">
                  <Var>{version}</Var>
                </span>
              </T>
            ) : (
              <>
                T3 Code <span className="font-mono text-xs">{version}</span>
              </>
            )}
            {version !== null && checking ? " · " : null}
            {checking ? gt`Checking for more…` : null}
          </AlertDialogDescription>
        ) : checking ? null : (
          <AlertDialogDescription>
            T3 Code <span className="font-mono text-xs">{APP_VERSION}</span>
          </AlertDialogDescription>
        )}
      </AlertDialogHeader>
      {hasBody ? (
        <ScrollArea scrollFade>
          <div className="flex flex-col gap-3 px-6 pb-4">
            {notes.map((note) => (
              <p key={note} className="text-muted-foreground text-sm">
                {note}
              </p>
            ))}
            {rows.length > 0 ? (
              <UpdateTable
                {...inUpdateOrder(choice ?? NO_UPDATE_CHOICE, rows, kinds)}
                runningOn={runningOn}
                choice={choice}
                onChoiceChange={onChoiceChange}
              />
            ) : null}
            {releaseNotes !== null ? (
              <section aria-label={gt`Update release notes`} className="border-t pt-3">
                {releaseNotes}
              </section>
            ) : null}
          </div>
        </ScrollArea>
      ) : null}
      <AlertDialogFooter>
        {disabledReason !== null ? (
          <p className="self-center text-sm max-sm:order-1 max-sm:text-center sm:flex-1">
            {disabledReason}
          </p>
        ) : running > 0 ? (
          <p className="self-center text-muted-foreground text-sm max-sm:order-1 max-sm:text-center sm:flex-1">
            {stopped === 0
              ? gt`${plural(
                  { count: running },
                  {
                    one: part`${{ count: running }} running thread will be interrupted and can resume after the restart.`,
                    other: part`${{ count: running }} running threads will be interrupted and can resume after the restart.`,
                  },
                )}`
              : continuing === 0
                ? gt`${plural(
                    { count: running },
                    {
                      one: part`${{ count: running }} running thread will be interrupted.`,
                      other: part`${{ count: running }} running threads will be interrupted.`,
                    },
                  )}`
                : `${gt`${plural(
                    { count: running },
                    {
                      one: part`${{ count: running }} running thread will be interrupted.`,
                      other: part`${{ count: running }} running threads will be interrupted.`,
                    },
                  )}`} ${gt`${plural(
                    { count: continuing },
                    {
                      one: part`${{ count: continuing }} can resume after the restart.`,
                      other: part`${{ count: continuing }} can resume after the restart.`,
                    },
                  )}`}`}
          </p>
        ) : updating > 0 ? (
          <p className="self-center text-muted-foreground text-sm max-sm:order-1 max-sm:text-center sm:flex-1">
            <T>Nothing running will be interrupted.</T>
          </p>
        ) : null}
        <AlertDialogClose ref={cancelRef} render={<Button variant="outline" disabled={busy} />}>
          {offersNothing ? <T context="verb, closes the window">Close</T> : <T>Cancel</T>}
        </AlertDialogClose>
        {offersNothing ? null : (
          <Button
            disabled={disabledReason !== null || busy || (title === undefined && updating === 0)}
            onClick={onConfirm}
          >
            {confirmLabel ??
              (updating === 0
                ? gt({ context: "verb, confirms the update" })`Update`
                : gt`Update ${{ count: updating }}`)}
          </Button>
        )}
      </AlertDialogFooter>
    </>
  );
}

function UpdateTable({
  rows,
  kinds,
  runningOn,
  choice,
  onChoiceChange,
}: {
  readonly rows: ReadonlyArray<UpdateEverythingRow>;
  readonly kinds: ReadonlyArray<{ readonly id: string; readonly label: string }>;
  readonly runningOn: (environmentId: EnvironmentId) => number;
  readonly choice: UpdateChoice | null;
  readonly onChoiceChange: ((choice: UpdateChoice) => void) | undefined;
}) {
  const gt = useGT();
  const providers = kinds.filter(({ id }) => id !== T3_CODE_UPDATE);

  const tick = (part: { row?: UpdateEverythingRow; kind?: string }, name: string) => {
    if (choice === null) return null;
    const isOffered = (part.row ? [part.row] : rows).some((row) =>
      updateKindsOf(row).some((kind) => part.kind === undefined || part.kind === kind),
    );
    const state = updateTickState(choice, rows, part);
    return (
      <Checkbox
        aria-label={name}
        variant="contrast"
        disabled={!isOffered}
        checked={state === "on"}
        indeterminate={state === "some"}
        onCheckedChange={() => onChoiceChange?.(tickUpdates(choice, rows, part))}
      />
    );
  };
  // A native label also ticks from the words beside the box.
  const labelClass = cn(lineClass, choice !== null && "cursor-pointer");

  return (
    <div className="overflow-x-auto pb-1">
      <table className="w-full border-separate border-spacing-0 text-sm">
        <thead className="text-muted-foreground">
          <tr>
            <th scope="col" className={machineCellClass}>
              <label className={labelClass}>
                {tick({}, gt`Everything`)}
                <T>Machine</T>
              </label>
            </th>
            <th scope="col" className={cellClass}>
              <label className={labelClass}>
                {tick({ kind: T3_CODE_UPDATE }, gt`T3 Code on all machines`)}
                T3 Code
              </label>
            </th>
            {providers.map(({ id, label }) => (
              <th key={id} scope="col" className={cellClass}>
                <label className={labelClass}>
                  {tick({ kind: id }, gt`${{ name: label }} on all machines`)}
                  {label}
                </label>
              </th>
            ))}
            {/* Takes the width that is left, so the other columns are as wide as their content. */}
            <th scope="col" className={cn(cellClass, "w-full pe-0")}>
              <span className="sr-only">
                <T>Running threads</T>
              </span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const isSkipped = updateKindsOf(row).length === 0;
            const running = row.environmentId === null ? 0 : runningOn(row.environmentId);
            return (
              <tr key={row.environmentId ?? "this-app"}>
                <th scope="row" className={machineCellClass}>
                  <label className={labelClass}>
                    {tick({ row }, gt`Everything on ${{ machine: row.label }}`)}
                    <span className={cn("max-w-24 min-w-0 sm:max-w-40", isSkipped && "opacity-64")}>
                      <span className="sr-only">{row.label}</span>
                      <MiddleTruncate value={row.label} aria-hidden />
                    </span>
                  </label>
                </th>
                {isSkipped ? (
                  <td
                    className={cn(cellClass, "max-w-0 whitespace-normal")}
                    colSpan={providers.length + 1}
                  >
                    <span className="opacity-64">{row.skipped}</span>
                  </td>
                ) : (
                  <>
                    <td className={cellClass}>
                      <T3CodeCell
                        row={row}
                        stays={
                          choice !== null &&
                          updateTickState(choice, rows, { row, kind: T3_CODE_UPDATE }) === "off"
                        }
                        labelClass={labelClass}
                      >
                        {tick(
                          { row, kind: T3_CODE_UPDATE },
                          gt`T3 Code on ${{ machine: row.label }}`,
                        )}
                      </T3CodeCell>
                    </td>
                    {providers.map(({ id, label }) => {
                      const provider = row.providers.find(({ kind }) => kind === id);
                      const name = gt`${{ name: label }} on ${{ machine: row.label }}`;
                      return (
                        <td key={id} className={cellClass}>
                          {provider === undefined ? (
                            <span className={cn(lineClass, "text-muted-foreground")}>–</span>
                          ) : provider.needsIdle ? (
                            <Tooltip>
                              <TooltipTrigger render={<span className={cn(lineClass, "w-fit")} />}>
                                {tick({ row, kind: id }, name) ?? label}
                              </TooltipTrigger>
                              <TooltipPopup>
                                <T>
                                  This update needs the <Var>{label}</Var> chats there to end first.
                                </T>
                              </TooltipPopup>
                            </Tooltip>
                          ) : (
                            <span className={lineClass}>
                              {tick({ row, kind: id }, name) ?? label}
                            </span>
                          )}
                        </td>
                      );
                    })}
                  </>
                )}
                <td className={cn(cellClass, "pe-0 text-end")}>
                  {running > 0 ? (
                    <span
                      className={cn(lineClass, "justify-end font-semibold text-warning-foreground")}
                    >
                      {gt`${plural(
                        { count: running },
                        {
                          one: part`${{ count: running }} running`,
                          other: part`${{ count: running }} running`,
                        },
                      )}`}
                    </span>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Which parts of T3 Code move on a machine. What else is worth knowing is in its hint. */
function T3CodeCell({
  row,
  stays,
  labelClass,
  children,
}: {
  readonly row: UpdateEverythingRow;
  readonly stays: boolean;
  readonly labelClass: string;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const m = useMessages();
  if (row.app === null && row.skipped === null) {
    return <span className={cn(lineClass, "text-muted-foreground")}>–</span>;
  }
  const parts =
    row.app === "this-app"
      ? // Its server, when it runs one, moves with it.
        row.environmentId === null
        ? "app"
        : "server-and-app"
      : row.app;
  const hint =
    row.app === null
      ? row.skipped
      : row.app === "this-app"
        ? stays
          ? gt`This app stays on ${{ version: APP_VERSION }}.`
          : gt`This app restarts last.`
        : row.appNote
          ? gt`Its app ${{ reason: row.appNote }}.`
          : null;
  const content =
    parts === null ? (
      <span className={cn(lineClass, "text-muted-foreground")}>
        <T>Skipped</T>
      </span>
    ) : (
      <label className={labelClass}>
        {children}
        {m(APP_LABELS[parts])}
      </label>
    );
  return hint === null ? (
    content
  ) : (
    <Tooltip>
      <TooltipTrigger render={<span className="flex w-fit" />}>{content}</TooltipTrigger>
      <TooltipPopup>{hint}</TooltipPopup>
    </Tooltip>
  );
}
