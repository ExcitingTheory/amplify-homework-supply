/**
 * Whether a File or Document record from a live update is newer than the copy
 * already shown.
 *
 * AppSync sets updatedAt on every save, so it decides. _version only decides
 * when both copies carry a different one: the browser bumps its copy before
 * its own saves so the older echo is ignored. Update replies and subscription
 * messages can carry _version as null, and the Lambdas that fill in a field
 * (a document's analysis progress, a file's thumbnail) save without raising
 * it, so a record is never skipped just for lacking a higher version.
 *
 * @param {{ _version?: number | null, updatedAt?: string | null }} incoming
 * @param {{ version?: number | null, updatedAt?: string | null } | undefined} known
 */
export function isNewerRecord(incoming, known) {
  if (!known) return true;
  const version = incoming._version ?? null;
  const knownVersion = known.version ?? null;
  if (version !== null && knownVersion !== null && version !== knownVersion) {
    return version > knownVersion;
  }
  if (incoming.updatedAt && known.updatedAt) {
    return incoming.updatedAt > known.updatedAt;
  }
  return (incoming.updatedAt ?? null) !== (known.updatedAt ?? null);
}

/** The version to remember for a record: its own, or the last one known. */
export function knownVersion(incoming, known) {
  return incoming._version ?? known?.version ?? null;
}
