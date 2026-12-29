import {
  NAVIGATION_ENTRY_LABELS,
  OPTIONAL_NAVIGATION_ENTRIES,
} from "@t3tools/client-runtime/navigation-entries";
import { DEFAULT_UNIFIED_SETTINGS, MAX_WAIT_MINUTES } from "@t3tools/contracts/settings";
import { T, useGT, useMessages } from "gt-react";

import { useHiddenNavigationEntries } from "~/hooks/useHiddenNavigationEntries";

import { useLayoutMode } from "~/hooks/useSettings";
import { useSettingsWindowLocation } from "../location";
import { Lockable, SelectRow, SwitchRow, useSettingValue } from "../rows";
import { ListButtonOrder } from "../rows/ListButtonOrder";
import { ProjectColorRow } from "../rows/ProjectColorRow";
import { ButtonControl, NumberControl, SwitchControl, ValueText } from "../ui/controls";
import { Page } from "../ui/Page";
import { Row } from "../ui/Row";
import { Section } from "../ui/Section";
import { SubScreen } from "../ui/SubScreen";

export default function LookSessionList() {
  const gt = useGT();
  const { screen, openScreen } = useSettingsWindowLocation();
  const layoutMode = useLayoutMode();
  if (screen?.name === "links") return <LinksScreen />;
  return (
    <Page id="look-session-list">
      <Section id="session-list-projects">
        <SelectRow
          id="project-grouping"
          setting="sidebarProjectGroupingMode"
          options={[
            { value: "repository", label: gt`By repository` },
            { value: "repository_path", label: gt`By folder` },
            { value: "separate", label: gt`Keep separate` },
          ]}
        />
        <SelectRow
          id="project-order"
          setting="sidebarProjectSortOrder"
          options={[
            { value: "updated_at", label: gt`Last used` },
            { value: "created_at", label: gt`Newest` },
            { value: "manual", label: gt`My own order` },
          ]}
        />
        <ProjectColorRow />
      </Section>
      {layoutMode === "vscode" ? (
        <Section id="session-list-workspaces">
          <SelectRow
            id="workspaces-shown"
            setting="workspacesShown"
            options={[
              { value: "always", label: gt`Always` },
              { value: "used", label: gt`Only when I have one` },
              { value: "off", label: gt({ context: "workspaces are switched off" })`Off` },
            ]}
          />
        </Section>
      ) : null}
      <Section id="session-list-sessions">
        <SwitchRow id="working-shelf" setting="sidebarWorkingShelfEnabled" />
        {layoutMode === "vscode" ? (
          <SelectRow
            id="session-shelves-place"
            setting="sessionShelvesPlace"
            options={[
              { value: "projects", label: gt`Inside each project` },
              { value: "bottom", label: gt`At the bottom` },
            ]}
          />
        ) : null}
        {layoutMode === "vscode" ? <LongWaitRows /> : null}
      </Section>
      <Section id="session-list-buttons">
        <Row
          id="navigation-entries"
          control={
            <ButtonControl onClick={() => openScreen("links")}>
              <T>Choose</T>
            </ButtonControl>
          }
        />
      </Section>
    </Page>
  );
}

function LongWaitRows() {
  const gt = useGT();
  const { value, mixed, lockedReason, set } = useSettingValue("longWaitMinutes");
  return (
    <>
      <Row
        id="long-wait"
        control={
          <Lockable reason={lockedReason}>
            <SwitchControl
              checked={mixed ? false : value !== null}
              mixed={mixed}
              onChange={(on) => set(on ? (DEFAULT_UNIFIED_SETTINGS.longWaitMinutes ?? 15) : null)}
            />
          </Lockable>
        }
      />
      {value === null ? null : (
        <Row
          id="long-wait-minutes"
          control={
            <Lockable reason={lockedReason}>
              <NumberControl
                value={mixed ? null : value}
                unit={gt`minutes`}
                min={1}
                max={MAX_WAIT_MINUTES}
                onCommit={set}
              />
            </Lockable>
          }
        />
      )}
    </>
  );
}

function LinksScreen() {
  const gt = useGT();
  const m = useMessages();
  const [hidden, setHidden] = useHiddenNavigationEntries();
  const layoutMode = useLayoutMode();
  if (layoutMode === "vscode") {
    return (
      <SubScreen title={gt`Small buttons under the list`}>
        <Section title={gt`Drag to change the order`}>
          <ListButtonOrder />
        </Section>
      </SubScreen>
    );
  }
  return (
    <SubScreen title={gt`Small buttons under the list`}>
      <Section title={gt`Show`}>
        {OPTIONAL_NAVIGATION_ENTRIES.map((entry) => (
          <Row
            key={entry}
            name={m(NAVIGATION_ENTRY_LABELS[entry])}
            control={
              <SwitchControl
                checked={!hidden.includes(entry)}
                onChange={(shown) =>
                  setHidden((current) =>
                    shown ? current.filter((value) => value !== entry) : [...current, entry],
                  )
                }
              />
            }
          />
        ))}
        <Row
          name={gt`Settings`}
          help={gt`Always there.`}
          control={
            <ValueText>
              <T>Always</T>
            </ValueText>
          }
        />
      </Section>
    </SubScreen>
  );
}
