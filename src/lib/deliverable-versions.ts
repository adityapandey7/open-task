// Deliverable versions (S34): numbering, what may be removed, and which
// decision belongs to a version. Pure: shared by the server and the pages.

/** The number the next version gets: one more than the highest there is. */
export const nextVersionNumber = (versions: readonly number[]): number =>
  versions.reduce((highest, version) => Math.max(highest, version), 0) + 1;

/**
 * Why a version cannot be removed. Only the latest version that was never
 * shared can be: a shared one is part of what the client was shown, and an
 * older one would leave a gap behind it. Shared is said first.
 */
export type RemovalBlock = "shared" | "newer";

export function removalBlock(
  version: { version: number; shared: boolean },
  latestVersion: number,
): RemovalBlock | null {
  if (version.shared) return "shared";
  return version.version === latestVersion ? null : "newer";
}

/** The newest of the requests made about one version, if any. */
export function latestRequest<T extends { requestedAt: Date; id: string }>(
  requests: readonly T[],
): T | null {
  let newest: T | null = null;
  for (const request of requests) {
    const newer =
      !newest ||
      request.requestedAt > newest.requestedAt ||
      (request.requestedAt.getTime() === newest.requestedAt.getTime() &&
        request.id > newest.id);
    if (newer) newest = request;
  }
  return newest;
}

/** "Version 3", and for the newest "Version 3 (current)". */
export const versionTitle = (version: number, current: boolean): string =>
  current ? `Version ${version} (current)` : `Version ${version}`;
