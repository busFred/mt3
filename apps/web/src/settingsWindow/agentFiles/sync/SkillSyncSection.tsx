import { useAtomValue } from "@effect/atom-react";
import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import type {
  SkillSyncAgent,
  SkillSyncAnswerInput,
  SkillSyncCopy,
} from "@t3tools/contracts/skillSync";
import { T, useGT, useMessages, Var } from "gt-react";
import { ChevronRightIcon } from "lucide-react";
import { Fragment, type ReactNode, useEffect, useState } from "react";

import { Button } from "~/components/ui/button";
import { DoneIcon } from "~/components/ui/done-icon";
import { Spinner } from "~/components/ui/spinner";
import { toastManager } from "~/components/ui/toast";
import { cn } from "~/lib/utils";

import { useSettingsWindowLocation } from "../../location";
import { nameList } from "../../machines/machineNames";
import { useSettingsSearch } from "../../searchContext";
import { ButtonControl, SwitchControl } from "../../ui/controls";
import { Row } from "../../ui/Row";
import { Section } from "../../ui/Section";
import {
  copyIn,
  errorOf,
  isOnNow,
  isUnfinished,
  rowsOf,
  type SyncCell,
  type SyncNeed,
  type SyncRow,
} from "./skillSync.logic";
import { isSyncingAtom, skillSyncStore, syncMachinesAtom, syncNeedsAtom } from "./skillSyncStore";
import { answerNeed, setSkillSync, syncSkills } from "./syncRunner";

const AGENT_NAMES: Record<SkillSyncAgent, string> = {
  claude: "Claude",
  codex: "Codex",
  muse: "Muse",
  antigravity: "Antigravity",
};
const LOOK_AGAIN_AFTER = 15 * 60_000;

/** The switch, what needs the user, and which machine and agent has which plugin. */
export function SkillSyncSection() {
  const gt = useGT();
  const m = useMessages();
  const { openScreen } = useSettingsWindowLocation();
  const isSearching = useSettingsSearch() !== null;
  const memory = useAtomValue(skillSyncStore.atom);
  const { ready, outdated, windows } = useAtomValue(syncMachinesAtom);
  const needs = useAtomValue(syncNeedsAtom);
  const isRunning = useAtomValue(isSyncingAtom);
  const machineKey = ready.map(({ id }) => id).join("\n");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the machines' agents change on their own; while the switch is off, only this page asks
  useEffect(() => {
    if (machineKey !== "") void syncSkills({ olderThan: LOOK_AGAIN_AFTER });
  }, [machineKey]);
  if (ready.length + outdated.length + windows.length === 0) return null;

  const { wanted, source, error, checkedAt } = memory;
  const isOn = isOnNow(memory);
  const rows = rowsOf(memory, ready);
  const isKnown = checkedAt !== null && !(wanted === null && isRunning);
  const count = ready.length;
  const failures = ready.flatMap((machine) => {
    const failure = errorOf(memory, machine);
    return failure === null ? [] : [{ label: machine.label, failure }];
  });
  // Tried: from a link, only Claude runs what a plugin wants to run by itself.
  const withScripts = (wanted?.plugins ?? []).filter(({ hasScripts }) => hasScripts);
  const isWithoutScripts = rows.some(({ cells }) =>
    cells.some(({ agent, total }) => (agent === "codex" || agent === "muse") && total > 0),
  );
  const isAllRight =
    needs.length === 0 &&
    rows.every(({ cells }) => cells.every(({ right, total }) => right === total));
  const summary = () => {
    if (ready.length === 0) {
      return outdated.length === 0
        ? gt`This does not work on Windows yet.`
        : gt`Update T3 Code on your machines first.`;
    }
    if (wanted === null) {
      return isKnown ? gt`Link the repo your plugins are in first.` : gt`Looking for your plugins…`;
    }
    if (!isOn) {
      return gt`Off. Turn it on and every machine gets the versions below, now and after each change you push.`;
    }
    if (isRunning) return gt`Updating…`;
    if (!ready.some(({ id }) => id === source?.environmentId)) {
      return gt`The computer with your repo is not connected. Updates wait for it.`;
    }
    if (error !== null) return gt`Your repo can't be read now. Nothing is updated until it can.`;
    if (isUnfinished(memory, ready)) return gt`Not finished yet. T3 Code tries again by itself.`;
    if (isAllRight) {
      return count === 1
        ? gt`Everything is the same on 1 machine.`
        : gt`Everything is the same on ${{ count }} machines.`;
    }
    return count === 1
      ? gt`Everything else is the same on 1 machine.`
      : gt`Everything else is the same on ${{ count }} machines.`;
  };

  return (
    <Section id="skills-same">
      <Row
        id="skill-sync"
        status={summary()}
        control={
          ready.length === 0 ? null : wanted === null && isKnown && !isOn ? (
            <ButtonControl onClick={() => openScreen("link")}>
              <T>Link repo</T>
            </ButtonControl>
          ) : (
            <SwitchControl
              checked={isOn}
              disabled={wanted === null && !isOn}
              onChange={setSkillSync}
            />
          )
        }
      />
      {isSearching ? null : (
        <div data-plain-buttons="" className="text-sm">
          {needs.length > 0 ? <Needs needs={needs} /> : null}
          {[
            ...(error === null
              ? []
              : [
                  {
                    label: ready.find(({ id }) => id === source?.environmentId)?.label ?? "",
                    failure: error,
                  },
                ]),
            ...failures,
          ].map(({ label, failure }) => (
            <p
              key={`${label} ${failure}`}
              role="alert"
              className="mt-2.5 text-destructive-foreground"
            >
              {label === "" ? failure : `${label}: ${failure}`}
            </p>
          ))}
          {ready.length > 0 && rows.length > 0 ? <PluginTable rows={rows} /> : null}
          {withScripts.length > 0 && isWithoutScripts ? (
            <p className="mt-2.5">
              {gt`Only Claude runs the scripts of ${{
                plugins: nameList(
                  withScripts.map(({ name }) => name),
                  m,
                ),
              }}. The skills work in every agent.`}
            </p>
          ) : null}
          {windows.length > 0 && ready.length > 0 ? (
            <p className="mt-2.5">
              {gt`Not on Windows yet: ${{
                machines: nameList(
                  windows.map(({ label }) => label),
                  m,
                ),
              }}`}
            </p>
          ) : null}
          {outdated.length > 0 ? (
            <p className="mt-2.5">
              {gt`Update T3 Code on ${{
                machines: nameList(
                  outdated.map(({ label }) => label),
                  m,
                ),
              }}`}
            </p>
          ) : null}
          {checkedAt === null || ready.length === 0 ? null : (
            <div className="mt-2.5 flex items-center justify-between gap-3">
              <span className="text-muted-foreground" role="status">
                {isRunning ? (
                  <T>Checking…</T>
                ) : (
                  gt`Checked ${{ when: formatRelativeTimeLabel(new Date(checkedAt).toISOString(), m) }}`
                )}
              </span>
              <Button
                size="sm"
                variant="outline"
                disabled={isRunning}
                onClick={() => void syncSkills({ asksNow: true })}
              >
                <T>Check now</T>
              </Button>
            </div>
          )}
        </div>
      )}
    </Section>
  );
}

function Needs({ needs }: { readonly needs: ReadonlyArray<SyncNeed> }) {
  const gt = useGT();
  return (
    <section
      aria-label={gt`Needs you`}
      className="mt-3 border border-attention-edge bg-attention-ground px-3.5 pt-2.5 pb-1"
    >
      <h3 className="font-semibold">
        {needs.length === 1
          ? gt`1 thing needs you`
          : gt`${{ count: needs.length }} things need you`}
      </h3>
      <ul>
        {needs.map((need) => (
          <Need key={need.key} need={need} />
        ))}
      </ul>
    </section>
  );
}

function Need({ need }: { readonly need: SyncNeed }) {
  const gt = useGT();
  const m = useMessages();
  const [isBusy, setIsBusy] = useState(false);
  const { plugin, agent, account, asks } = need;
  const names = asks.map(({ machine }) => machine.label);
  const where = (
    <b className="font-semibold">
      {names.length > 2 ? gt`${{ count: names.length }} machines` : nameList(names, m)}
    </b>
  );
  const agentName = agent === undefined ? "" : AGENT_NAMES[agent];
  const placed = account === undefined ? agentName : `${agentName} (${account})`;

  const settle = async (answer: SkillSyncAnswerInput["answer"]) => {
    setIsBusy(true);
    const moved = await answerNeed(need, answer);
    setIsBusy(false);
    if (moved.length === 0) return;
    toastManager.add({
      type: "success",
      title: gt`What was there is moved, not deleted`,
      description: moved.map(({ machine, keptAt }) => `${machine}: ${keptAt}`).join("\n"),
    });
  };
  const button = (label: ReactNode, answer: SkillSyncAnswerInput["answer"]) => (
    <Button size="sm" variant="outline" disabled={isBusy} onClick={() => void settle(answer)}>
      {label}
    </Button>
  );
  const texts: Record<SyncNeed["kind"], ReactNode> = {
    edited: (
      <T>
        You changed <Var>{plugin}</Var> yourself on <Var>{where}</Var>.
      </T>
    ),
    own: (
      <T>
        <Var>{placed}</Var> on <Var>{where}</Var> already has its own <Var>{plugin}</Var>.
      </T>
    ),
    left: (
      <T>
        <Var>{plugin}</Var> is no longer in your repository. It is still on <Var>{where}</Var>.
      </T>
    ),
  };
  return (
    <li className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-attention-edge py-1.5">
      <p className="min-w-0 flex-1 basis-60 [overflow-wrap:anywhere]">{texts[need.kind]}</p>
      <div className="ms-auto flex items-center gap-2">
        {isBusy ? <Spinner className="size-3.5" /> : null}
        {need.kind === "left" ? (
          <>
            {button(<T>Keep it</T>, "keep")}
            {button(<T>Remove it</T>, "remove")}
          </>
        ) : (
          <>
            {button(<T>Keep mine</T>, "keep")}
            {button(<T>Use the new one</T>, "replace")}
          </>
        )}
      </div>
    </li>
  );
}

function PluginTable({ rows }: { readonly rows: ReadonlyArray<SyncRow> }) {
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const agents = (rows[0]?.cells ?? [])
    .map(({ agent }) => agent)
    .filter((agent) =>
      rows.some(({ cells }) =>
        cells.some((cell) => cell.agent === agent && (cell.total > 0 || cell.isUnsupported)),
      ),
    );
  const toggle = (plugin: string) => {
    const next = new Set(opened);
    if (!next.delete(plugin)) next.add(plugin);
    setOpened(next);
  };
  return (
    <div className="mt-2 overflow-x-auto">
      <table className="w-full min-w-xl table-fixed border-collapse text-sm [&_:is(th,td)]:py-2 [&_:is(th,td)]:pe-4 [&_:is(th,td)]:text-start">
        <thead>
          <tr className="border-b border-foreground/50 text-muted-foreground [&>th]:font-normal">
            <th>
              <T>Plugin</T>
            </th>
            <th>
              <T>Version</T>
            </th>
            {agents.map((agent) => (
              <th key={agent}>{AGENT_NAMES[agent]}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ plugin, version, cells, machines }) => {
            const isOpen = opened.has(plugin);
            return (
              <Fragment key={plugin}>
                <tr className="border-b border-border">
                  <th scope="row" className="font-normal">
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      className="-m-1 flex cursor-pointer items-center gap-1.5 rounded-sm p-1 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset pointer-coarse:min-h-11"
                      onClick={() => toggle(plugin)}
                    >
                      <ChevronRightIcon
                        aria-hidden
                        className={cn("size-3 shrink-0", isOpen ? "rotate-90" : "rtl:rotate-180")}
                      />
                      {plugin}
                    </button>
                  </th>
                  <td>{version ?? "–"}</td>
                  {agents.map((agent) => (
                    <td key={agent}>
                      <Count cell={cells.find((cell) => cell.agent === agent)} />
                    </td>
                  ))}
                </tr>
                {(isOpen ? machines : []).map(({ machine, copies }) => (
                  <tr key={machine.id} className="border-b border-border text-xs">
                    <td colSpan={2} className="ps-5.5">
                      {machine.label}
                    </td>
                    {agents.map((agent) => (
                      <td key={agent}>
                        {copies === null ? (
                          <T>Not checked</T>
                        ) : (
                          <CopyState copy={copyIn(copies, agent)} />
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const Dot = () => (
  <span aria-hidden className="size-3 shrink-0 rounded-full border border-black/80 bg-attention" />
);

function Count({ cell }: { readonly cell: SyncCell | undefined }) {
  const gt = useGT();
  if (cell?.isUnsupported) return <T>Not supported</T>;
  if (cell === undefined || cell.total === 0) return "–";
  const { right, total } = cell;
  return (
    <span className="flex items-center gap-1.5 whitespace-nowrap">
      {right === total ? <DoneIcon className="size-3.5" /> : <Dot />}
      {gt`${{ right }} of ${{ total }}`}
    </span>
  );
}

function CopyState({ copy }: { readonly copy: SkillSyncCopy | undefined }) {
  const gt = useGT();
  if (copy === undefined) return "–";
  const words: Record<SkillSyncCopy["state"], string> = {
    current: gt`Up to date`,
    behind: gt`Older`,
    missing: gt`Not there yet`,
    edited: gt`Changed by you`,
    own: gt`Its own copy`,
    "own-link": gt`Your own link`,
    unsupported: gt`Not supported`,
    unknown: gt`Not checked`,
  };
  const hasNoMark = ["own-link", "unsupported", "unknown"].includes(copy.state);
  return (
    <span className="flex items-center gap-1.5">
      {hasNoMark ? null : copy.state === "current" ? <DoneIcon className="size-3" /> : <Dot />}
      {words[copy.state]}
    </span>
  );
}

/** At the Skills entry of the settings, while something there needs the user. */
export function SkillNeedsDot() {
  const gt = useGT();
  const needs = useAtomValue(syncNeedsAtom);
  return needs.length === 0 ? null : (
    <span
      role="img"
      aria-label={gt`Needs you`}
      className="size-2.5 shrink-0 rounded-full border border-black/80 bg-attention"
    />
  );
}
