import type { RepositoryFilter } from "@t3tools/contracts/repositoryFilter";

/** Whether a list with this filter reads a repository of one project. */
export function readsRepository(
  filter: RepositoryFilter | undefined,
  read: {
    /** A host has two names when an SSH alias stands for it. */
    readonly hosts: ReadonlyArray<string>;
    readonly repository: string;
    readonly original: boolean;
  },
): boolean {
  if (filter === undefined) return true;
  if (filter === "own") return !read.original;
  const names = [read.repository, ...read.hosts.map((host) => `${host} ${read.repository}`)].map(
    (name) => name.toLowerCase(),
  );
  return filter.some((name) => names.includes(name.toLowerCase()));
}
