import { msg } from "gt-react";

import type { SettingsGroupDefinition } from "./types";

export const BEADS_GROUP = {
  id: "beads",
  name: msg("Beads"),
  pages: [
    {
      id: "beads-projects",
      name: msg("Projects"),
      sections: [
        { id: "beads-projects-all", name: "", list: true, settings: [] },
        {
          id: "beads-new-projects-section",
          name: msg("New projects"),
          settings: [
            {
              id: "beads-new-projects",
              name: msg("Their notes"),
              help: msg("Whether a chat offers to set up notes for a project that has none."),
              keywords: [msg("bd issues memories agents offer")],
            },
          ],
        },
        {
          id: "beads-found",
          name: msg("Found on your machines, not set up here"),
          list: true,
          settings: [],
        },
      ],
    },
    {
      id: "beads-groups",
      name: msg("Groups and workspaces"),
      sections: [
        { id: "beads-groups-own", name: msg("With notes of their own"), list: true, settings: [] },
        {
          id: "beads-groups-gone",
          name: msg("Gone, their notes are still here"),
          list: true,
          settings: [],
        },
        {
          id: "beads-groups-later",
          name: msg("When one goes away"),
          settings: [
            {
              id: "beads-gone-notes",
              name: msg("Its notes"),
              help: msg("Its sessions use the notes of their projects from then on."),
            },
          ],
        },
      ],
    },
    {
      id: "beads-servers",
      name: msg("Servers"),
      sections: [{ id: "beads-servers-all", name: "", list: true, settings: [] }],
    },
    {
      id: "beads-agents",
      name: msg("What agents are told"),
      sections: [{ id: "beads-agents-all", name: "", list: true, settings: [] }],
    },
    {
      id: "beads-version",
      name: msg("Version and updates"),
      sections: [
        { id: "beads-version-all", name: "", list: true, settings: [] },
        {
          id: "beads-version-later",
          name: msg("Later"),
          settings: [
            {
              id: "beads-look-for-updates",
              name: msg("Look for new versions"),
              help: msg("Of the program bd. It is installed only when you press Update."),
            },
            {
              id: "beads-usage-counts",
              name: msg("Send usage counts to the makers of beads"),
              help: msg(
                "Which bd commands run, with its version and the system. bd notes the choice on each machine, for every list there. What mt3 itself runs is never counted.",
              ),
              keywords: [msg("bd metrics telemetry statistics privacy")],
            },
          ],
        },
      ],
    },
  ],
} as const satisfies SettingsGroupDefinition;
