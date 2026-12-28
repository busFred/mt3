import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T, useGT, useMessages, type M, msg } from "gt-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { toastManager } from "~/components/ui/toast";
import { useEnvironments } from "~/state/environments";

import { useSettingsWindowLocation } from "../location";
import { ButtonControl } from "../ui/controls";
import { FoldedRows, ListRow } from "../ui/ListRow";
import { Row } from "../ui/Row";
import { Section } from "../ui/Section";
import { SubScreen } from "../ui/SubScreen";
import { SelectAllButton, TickRow } from "../ui/TickRow";
import { findClient } from "./ClientScreen";
import {
  cameThrough,
  isLooseLink,
  type ComputerRow,
  type LinkSignIn,
  type MachineClient,
} from "./machineList";
import { OpenRemovalScreenBody } from "./MachineListSection";
import { useKeepReason } from "./MachineScreen";
import { nameList, useOnMachines } from "./machineNames";
import { removalGoesOn } from "./machineRemoval";
import {
  answerTakenBack,
  canFinishRemovalOn,
  finishRemovals,
  machineListAtom,
  machineSourcesAtom,
  openToConnectAtom,
  startRemoval,
  stopRemoval,
} from "./machinesState";
import { removalStore } from "./machinesStore";
import { sharedRemovalsAtom, takenBackAtom } from "./removing";
import { useReadWait } from "./useReadWait";

export function RemoveComputerScreen({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const list = useAtomValue(machineListAtom);
  const row = list.rows.find(
    (candidate): candidate is ComputerRow =>
      candidate.type === "computer" && candidate.environmentId === environmentId,
  );
  return row === undefined ? (
    <SubScreen title={gt`Remove`} help={gt`This machine is no longer in the list.`} />
  ) : (
    <RemoveForm name={row.name} computer={row} own={row.clients.map(({ device }) => device)} />
  );
}

export function RemoveClientScreen({ id }: { readonly id: string }) {
  const gt = useGT();
  const device = findClient(useAtomValue(machineListAtom), id);
  return device === undefined ? (
    <SubScreen title={gt`Remove`} help={gt`It is no longer signed in.`} />
  ) : (
    <RemoveForm name={device.name} computer={null} own={[device]} />
  );
}

/** Sign-ins that no machine of the list has as its own: all that is known is the name they gave. */
export function RemoveLinkScreen({ name }: { readonly name: string }) {
  return <RemoveForm key={name} name={name} computer={null} own={[]} linkOnly />;
}

const linkId = (link: LinkSignIn) => `${link.environmentId}>${link.session.sessionId}`;

/** Says everything a removal signs out before it starts, and what it cannot promise. */
function RemoveForm({
  name,
  computer,
  own,
  linkOnly = false,
}: {
  readonly name: string;
  readonly computer: ComputerRow | null;
  readonly own: ReadonlyArray<MachineClient>;
  readonly linkOnly?: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const onMachines = useOnMachines();
  const { go } = useSettingsWindowLocation();
  const { rows, links } = useAtomValue(machineListAtom);
  const sources = useAtomValue(machineSourcesAtom);
  const { environments } = useEnvironments();
  const keepReason = useKeepReason(
    computer ?? { environmentId: "" as EnvironmentId, thisComputer: false },
  );
  // Its sign-ins are known only from these lists: without them it would stay signed in somewhere.
  const waited = useReadWait();
  const isReading =
    !waited &&
    sources.some((source) => source.online && (source.access === null || source.links === null));
  // A machine that goes off no longer says which are its own. What this screen opened for stays.
  const [atOpen, setAtOpen] = useState<ReadonlySet<string> | null>(null);
  if (linkOnly && atOpen === null && !isReading) {
    setAtOpen(new Set(links.filter((link) => isLooseLink(link, name)).map(linkId)));
  }
  // One that a machine called its own, seen here, is still that one's once it goes off.
  const [ofOthers, setOfOthers] = useState<ReadonlySet<string>>(new Set());
  const newOfOthers = !linkOnly
    ? []
    : links.flatMap((link) =>
        link.saysFrom === name && !isLooseLink(link, name) && !ofOthers.has(linkId(link))
          ? [linkId(link)]
          : [],
      );
  if (newOfOthers.length > 0) setOfOthers(new Set([...ofOthers, ...newOfOthers]));
  // The removed computer's own claims go anyway. What any other machine claims is only its word.
  const linkSignIns = links.filter(
    (link) =>
      (link.claimedBy === null || link.claimedBy.environmentId !== computer?.environmentId) &&
      (!linkOnly ||
        (isLooseLink(link, name) &&
          !ofOthers.has(linkId(link)) &&
          atOpen?.has(linkId(link)) !== false)),
  );
  const linkNames =
    computer === null && !linkOnly ? [] : [...new Set(linkSignIns.map(({ saysFrom }) => saysFrom))];
  /** Each is claimed by another machine that goes by that name, so it is most likely that one's. */
  const isOfOther = (saysFrom: string) =>
    saysFrom !== name && linkSignIns.every((link) => link.saysFrom !== saysFrom || link.nameFits);
  const likelyNames = linkNames.filter((saysFrom) => !isOfOther(saysFrom));
  const otherNames = linkNames.filter(isOfOther);
  const claimers = (saysFrom: string) => [
    ...new Set(
      linkSignIns.flatMap((link) =>
        link.saysFrom === saysFrom && link.claimedBy !== null ? [link.claimedBy.label] : [],
      ),
    ),
  ];
  const [pickedNames, setPickedNames] = useState<ReadonlyMap<string, boolean>>(new Map());
  const isPicked = (saysFrom: string) =>
    pickedNames.get(saysFrom) ??
    (saysFrom === name || (saysFrom === computer?.hostname && claimers(saysFrom).length === 0));
  const openToConnect = useAtomValue(openToConnectAtom).filter(
    (id) => !linkOnly || linkSignIns.some((link) => link.environmentId === id),
  );
  const [askConnect, setAskConnect] = useState(true);
  const [also, setAlso] = useState<ReadonlySet<string>>(new Set());
  const labelOf = (id: EnvironmentId) =>
    environments.find((environment) => environment.environmentId === id)?.label ?? id;
  const reachedByLink = links.flatMap((link) =>
    computer !== null && link.claimedBy?.environmentId === computer.environmentId
      ? [labelOf(link.environmentId)]
      : [],
  );
  const others = sources.filter((source) => source.environmentId !== computer?.environmentId);
  // What such a sign-in may also have on a machine that is off shows up once that one is on.
  const off = linkOnly ? [] : others.filter((source) => !source.online);
  const refused = others.filter(
    (source) =>
      source.online &&
      !canFinishRemovalOn(source.environmentId) &&
      (!linkOnly || linkSignIns.some((link) => link.environmentId === source.environmentId)),
  );
  const notSaved = rows.flatMap((row) =>
    !linkOnly &&
    row.type === "computer" &&
    !row.saved &&
    row.environmentId !== computer?.environmentId
      ? [row.name]
      : [],
  );
  const through =
    computer === null
      ? []
      : rows.flatMap((row) =>
          row.type === "client" && !row.device.thisClient && cameThrough(row.device, name)
            ? [row.device]
            : [],
        );
  const pick = (names: ReadonlyArray<string>, on: boolean) =>
    setPickedNames((current) => new Map([...current, ...names.map((each) => [each, on] as const)]));
  const linkRow = (saysFrom: string, indent = false) => {
    const machines = [
      ...new Set(
        linkSignIns.flatMap((link) =>
          link.saysFrom === saysFrom ? [labelOf(link.environmentId)] : [],
        ),
      ),
    ];
    const claimed = claimers(saysFrom);
    return (
      <TickRow
        key={saysFrom}
        indent={indent}
        name={saysFrom}
        detail={indent ? gt`${{ machines: nameList(claimed, m) }} says so` : onMachines(machines)}
        info={[
          gt`Signed in under this name on ${{ machines: machines.join(", ") }}.`,
          off.some(({ label, hostname }) => label === saysFrom || hostname === saysFrom)
            ? gt`Probably your own ${{ machine: saysFrom }}, which is off now.`
            : null,
          claimed.length === 0
            ? null
            : gt`${{ machines: nameList(claimed, m) }} says it is its own. Any machine can say that.`,
          gt`Tick it if it is the machine you are removing.`,
        ]}
        checked={isPicked(saysFrom)}
        onChange={(on) => pick([saysFrom], on)}
      />
    );
  };
  const flip = (set: ReadonlySet<string>, value: string, on: boolean) => {
    const next = new Set(set);
    if (on) next.add(value);
    else next.delete(value);
    return next;
  };
  const blocked = computer !== null && keepReason !== null;
  return (
    <SubScreen
      title={gt`Remove ${{ name }}`}
      help={blocked ? keepReason : undefined}
      footer={
        <>
          <Button
            size="sm"
            variant="destructive"
            disabled={
              blocked ||
              isReading ||
              own.some((device) => device.thisClient) ||
              (linkOnly && (linkSignIns.length === 0 || !isPicked(name)))
            }
            onClick={() => {
              const isMarked = startRemoval({
                name,
                computer,
                clients: [...own, ...through.filter((device) => also.has(device.id))],
                // Its own name goes along unasked: a machine that has not answered may know it too.
                linkNames: linkOnly
                  ? []
                  : [...new Set([...linkNames, ...(computer === null ? [] : [name])])].filter(
                      isPicked,
                    ),
                // Not by name: a machine that works can go by the same one.
                onlyLinks: linkOnly ? linkSignIns : null,
                askConnect: askConnect && openToConnect.length > 0,
              });
              if (!isMarked) sayNotMarked(name, m);
              go({ page: "machines-list" });
            }}
          >
            <T>Remove</T>
          </Button>
          <ButtonControl onClick={() => go({ page: "machines-list" })}>
            <T>Cancel</T>
          </ButtonControl>
          {isReading && !blocked ? (
            <p role="status" className="self-center text-sm text-muted-foreground">
              <T>Reading your machines. This takes a few seconds.</T>
            </p>
          ) : null}
        </>
      }
    >
      <Section title={<T>Signs out</T>}>
        {own.map((device) => {
          const machines = [
            ...new Set(device.places.map(({ environmentId }) => labelOf(environmentId))),
          ];
          return (
            <ListRow
              key={device.id}
              name={
                computer?.clients.some(
                  (client) => client.device === device && client.by === "proven",
                )
                  ? gt`Its T3 Code app`
                  : device.name
              }
              detail={onMachines(machines)}
              info={machines.length > 2 ? machines.join(", ") : undefined}
            />
          );
        })}
        {computer === null ? null : (
          <ListRow
            name={gt`Its agents`}
            detail={reachedByLink.length === 0 ? undefined : onMachines(reachedByLink)}
            info={gt`Its agents can no longer work on your other machines, and agents there can no longer work on it.`}
          />
        )}
        <ListRow
          name={gt`Codes that were not used yet`}
          detail={
            linkOnly
              ? onMachines([...new Set(linkSignIns.map((link) => labelOf(link.environmentId)))])
              : gt`All of them, on every machine`
          }
          info={gt`Which device asked for a code is not known, so none of them works any more.`}
        />
      </Section>
      {linkNames.length === 0 ? null : (
        <Section
          title={<T>Other sign-ins that may be this machine</T>}
          action={
            likelyNames.length < 2 ? null : (
              <SelectAllButton
                all={likelyNames.every(isPicked)}
                onChange={(on) => pick(likelyNames, on)}
              />
            )
          }
        >
          {likelyNames.map((saysFrom) => linkRow(saysFrom))}
          <FoldedRows label={<T>Belong to your other machines</T>} count={otherNames.length}>
            {otherNames.map((saysFrom) => linkRow(saysFrom, true))}
          </FoldedRows>
        </Section>
      )}
      {openToConnect.length === 0 ? null : (
        <Section title={<T>T3 Connect</T>}>
          <TickRow
            name={gt`Ask before a new T3 Connect device joins`}
            info={gt`Without this it can come straight back to ${{ machines: nameList(openToConnect.map(labelOf), m) }} while it is signed in to your T3 Connect account.`}
            checked={askConnect}
            onChange={setAskConnect}
          />
        </Section>
      )}
      {through.length === 0 ? null : (
        <Section
          title={<T>Came in through it, stay signed in unless ticked</T>}
          action={
            through.length < 2 ? null : (
              <SelectAllButton
                all={through.every(({ id }) => also.has(id))}
                onChange={(on) => setAlso(new Set(on ? through.map(({ id }) => id) : []))}
              />
            )
          }
        >
          {through.map((device) => (
            <TickRow
              key={device.id}
              name={device.name}
              checked={also.has(device.id)}
              onChange={(on) => setAlso(flip(also, device.id, on))}
            />
          ))}
        </Section>
      )}
      <Section title={<T>Good to know</T>}>
        {off.length === 0 ? null : (
          <ListRow
            name={gt`${{
              machines: nameList(
                off.map(({ label }) => label),
                m,
              ),
            }}: off now`}
            detail={gt`Signed out there later`}
            info={gt`${{ name }} keeps its access there until this app reaches it, and may still get in to your other machines through it. The list shows it until then.`}
          />
        )}
        {refused.length + notSaved.length === 0 ? null : (
          <ListRow
            name={nameList([...refused.map(({ label }) => label), ...notSaved], m)}
            detail={gt`Sign it out on that machine itself`}
            info={gt`This app can't sign anyone out there. Do it on that machine itself.`}
          />
        )}
        <ListRow
          name={gt`What stays`}
          detail={gt`Work it already started, files, accounts`}
          info={gt`Work it already started keeps running. Files it copied and accounts signed in on it, such as Claude or GitHub, are not signed out: do that with the account itself.`}
        />
      </Section>
    </SubScreen>
  );
}

function sayNotMarked(name: string, m: M) {
  toastManager.add({
    type: "error",
    title: m(msg("Your other devices don't know")),
    description: m(
      msg`There was no room to note that ${{ name }} was removed. It is signed out, but your other devices still count it as yours. Remove it on each of them too.`,
    ),
  });
}

/** A removal under way: this device's own, or one another device started. */
export function OpenRemovalScreen({ id }: { readonly id: string }) {
  const gt = useGT();
  const m = useMessages();
  const { go, openScreen } = useSettingsWindowLocation();
  const own = useAtomValue(removalStore.atom).find((removal) => removal.id === id);
  const shared = useAtomValue(sharedRemovalsAtom).find((removal) => removal.id === id);
  const { rows } = useAtomValue(machineListAtom);
  const takenBack = useAtomValue(takenBackAtom);
  const removal = own ?? shared;
  if (removal === undefined) {
    return <SubScreen title={gt`Removed`} help={gt`Every machine signed it out.`} />;
  }
  const target = removal.environmentId;
  const inList = rows.some((row) => row.type === "computer" && row.environmentId === target);
  const isTakenBack = own !== undefined && takenBack.has(own.id);
  const answer = (isMine: boolean) => {
    if (!answerTakenBack(id, isMine)) sayNotMarked(removal.name, m);
    go({ page: "machines-list" });
  };
  const stop = (
    <ButtonControl
      onClick={() => {
        stopRemoval(id);
        go({ page: "machines-list" });
      }}
    >
      <T>Stop removing</T>
    </ButtonControl>
  );
  return (
    <SubScreen
      title={gt`Removing ${{ name: removal.name }}`}
      help={
        isTakenBack ? (
          gt`${{ name: removal.name }} was added again on another device. Is that right? If you did not do that, keep it removed. Until you answer, it counts as removed here.`
        ) : (
          <T>
            Until every machine has signed it out, it may still get in to your other machines
            through the ones below. Nothing links it again by itself meanwhile.
          </T>
        )
      }
      footer={
        isTakenBack ? (
          <>
            <Button size="sm" onClick={() => answer(false)}>
              <T>Keep it removed</T>
            </Button>
            <ButtonControl onClick={() => answer(true)}>
              <T>Yes, it's mine</T>
            </ButtonControl>
          </>
        ) : (
          <>
            {own !== undefined ? (
              <ButtonControl onClick={() => void finishRemovals()}>
                <T>Try again now</T>
              </ButtonControl>
            ) : target !== null && inList ? (
              <ButtonControl onClick={() => openScreen("remove", target)}>
                <T>Finish it here</T>
              </ButtonControl>
            ) : null}
            {stop}
          </>
        )
      }
    >
      {isTakenBack && removalGoesOn(own, true).length === 0 ? null : (
        <OpenRemovalScreenBody removal={removal} />
      )}
      {own === undefined ? (
        <Row
          name={<T>Started on another of your devices</T>}
          status={
            inList ? (
              <T>That device finishes it, or you can from here. Stop it if that device is gone.</T>
            ) : (
              <T>
                That device finishes it when it reaches the machines above. Stop it if that device
                is gone, or to add this machine again.
              </T>
            )
          }
        />
      ) : null}
    </SubScreen>
  );
}
