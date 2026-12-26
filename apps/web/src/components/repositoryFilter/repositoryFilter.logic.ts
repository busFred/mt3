import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import type { RepositoryIdentity } from "@t3tools/contracts/environment";
import { REPOSITORY_FILTER_MAX, RepositoryFilter } from "@t3tools/contracts/repositoryFilter";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** A repository one project reads. */
export interface RepositoryRead {
  readonly host: string;
  readonly repository: string;
  /** Read because the project is a fork of it. */
  readonly original: boolean;
  /** The fork it is listed under. */
  readonly fork?: string | undefined;
}

export interface RepositoryChoice {
  /** As the filter names it. */
  readonly key: string;
  readonly label: string;
  /** No project is this repository itself. */
  readonly original: boolean;
}

interface ReadingProject {
  readonly repositoryIdentity?: RepositoryIdentity | null | undefined;
}

const repositoryKey = (host: string, repository: string) => `${host} ${repository}`.toLowerCase();

const decodeFilter = Schema.decodeUnknownOption(RepositoryFilter);
export const repositoryFilterFromUrl = (raw: unknown): RepositoryFilter | undefined =>
  Option.getOrUndefined(decodeFilter(raw));

/** The issues of a fork are its own and the original's. */
export const issueRepositoryReads = (
  projects: ReadonlyArray<ReadingProject>,
): ReadonlyArray<RepositoryRead> =>
  projects.flatMap(({ repositoryIdentity }) =>
    sourceControlClients.issueBindings(repositoryIdentity).map(({ host, scope }, index, all) => ({
      host,
      repository: scope,
      original: index === 0 && repositoryIdentity?.origin !== undefined,
      fork: all[1]?.scope,
    })),
  );

/** The pull requests of a fork are the original's alone. */
export const pullRequestRepositoryReads = (
  projects: ReadonlyArray<ReadingProject>,
): ReadonlyArray<RepositoryRead> =>
  projects.flatMap(({ repositoryIdentity }) => {
    const repository = sourceControlClients.repositorySelector(repositoryIdentity);
    if (!repositoryIdentity?.provider || repository === null) return [];
    return [
      {
        host: sourceControlClients.changeRequestHost(
          repositoryIdentity,
          repositoryIdentity.provider,
        ),
        repository,
        original: repositoryIdentity.origin !== undefined,
      },
    ];
  });

/** Each repository once, whichever machines and projects read it, an original below its fork. */
export function repositoryChoices(
  reads: ReadonlyArray<RepositoryRead>,
  filter: RepositoryFilter | undefined,
): ReadonlyArray<RepositoryChoice> {
  const byKey = new Map<string, RepositoryRead>();
  for (const read of reads) {
    const key = repositoryKey(read.host, read.repository);
    const known = byKey.get(key);
    if (known === undefined || (known.original && !read.original)) byKey.set(key, read);
  }
  // A picked one nothing reads any more stays listed, so it can be unticked.
  for (const key of typeof filter === "object" ? filter : []) {
    const space = key.indexOf(" ");
    if (!byKey.has(key) && space > 0)
      byKey.set(key, {
        host: key.slice(0, space),
        repository: key.slice(space + 1),
        original: false,
      });
  }
  const place = (read: RepositoryRead) =>
    ((read.original ? read.fork : undefined) ?? read.repository).toLowerCase();
  const read = [...byKey].toSorted(
    ([, left], [, right]) =>
      place(left).localeCompare(place(right)) || Number(left.original) - Number(right.original),
  );
  return read.map(([key, { host, repository, original }]) => ({
    key,
    label: read.some(
      ([other, each]) =>
        other !== key && each.repository.toLowerCase() === repository.toLowerCase(),
    )
      ? `${repository} · ${host}`
      : repository,
    original,
  }));
}

export const isRepositoryPicked = (
  filter: RepositoryFilter | undefined,
  choice: RepositoryChoice,
): boolean => (filter === "own" ? !choice.original : filter?.includes(choice.key) === true);

/** Picking one from "All" shows it alone; the last one unpicked shows all again. */
export function toggleRepository(
  filter: RepositoryFilter | undefined,
  key: string,
  choices: ReadonlyArray<RepositoryChoice>,
): RepositoryFilter | undefined {
  const picked = new Set(
    typeof filter === "object"
      ? filter
      : choices.filter((choice) => isRepositoryPicked(filter, choice)).map((choice) => choice.key),
  );
  if (!picked.delete(key)) picked.add(key);
  return picked.size === 0 ? undefined : [...picked].toSorted().slice(0, REPOSITORY_FILTER_MAX);
}

/** For the rows of a server that predates the filter, and rows held from before it was set. */
export function shownRepositories(
  filter: RepositoryFilter | undefined,
  choices: ReadonlyArray<RepositoryChoice>,
): (host: string, repository: string) => boolean {
  if (filter === undefined) return () => true;
  if (filter === "own") {
    const originals = new Set(choices.flatMap(({ key, original }) => (original ? [key] : [])));
    return (host, repository) => !originals.has(repositoryKey(host, repository));
  }
  const picked = new Set(filter);
  return (host, repository) => picked.has(repositoryKey(host, repository));
}
