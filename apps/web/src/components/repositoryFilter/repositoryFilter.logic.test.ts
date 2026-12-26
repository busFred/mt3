import type { RepositoryIdentity } from "@t3tools/contracts/environment";
import { SourceControlProviderKind } from "@t3tools/contracts/sourceControl";
import { expect, it } from "vite-plus/test";

import {
  issueRepositoryReads,
  repositoryChoices,
  shownRepositories,
  toggleRepository,
} from "./repositoryFilter.logic";

const project = (repository: string, fork?: string) => ({
  repositoryIdentity: {
    canonicalKey: `github.com/${repository}`,
    displayName: repository,
    provider: SourceControlProviderKind.make("github"),
    locator: {
      source: "git-remote",
      remoteName: fork === undefined ? "origin" : "upstream",
      remoteUrl: `https://github.com/${repository}.git`,
    },
    ...(fork === undefined
      ? {}
      : { origin: { canonicalKey: `github.com/${fork}`, displayName: fork } }),
  } satisfies RepositoryIdentity,
});
const FORK = project("acme/web", "me/web");
const choicesOf = (...projects: ReadonlyArray<ReturnType<typeof project>>) =>
  repositoryChoices(issueRepositoryReads(projects), undefined);

it("lists a repository once for all machines, with the original of a fork below it", () => {
  expect(
    choicesOf(FORK, project("me/api"), FORK, project("me/zoo")).map(({ label, original }) => [
      label,
      original,
    ]),
  ).toEqual([
    ["me/api", false],
    ["me/web", false],
    ["acme/web", true],
    ["me/zoo", false],
  ]);
});

it("hides an older server's rows of an original, unless it is a project itself", () => {
  const shows = shownRepositories("own", choicesOf(FORK));
  expect(shows("github.com", "acme/web")).toBe(false);
  expect(shows("github.com", "me/web")).toBe(true);
  // Another machine can have it.
  expect(
    shownRepositories("own", choicesOf(FORK, project("acme/web")))("github.com", "acme/web"),
  ).toBe(true);
});

it("goes from my own to single repositories and back to all", () => {
  const choices = choicesOf(FORK, project("me/api"));
  const one = toggleRepository("own", "github.com me/api", choices);
  expect(one).toEqual(["github.com me/web"]);
  expect(toggleRepository(one, "github.com me/web", choices)).toBeUndefined();
  expect(toggleRepository(undefined, "github.com acme/web", choices)).toEqual([
    "github.com acme/web",
  ]);
});
