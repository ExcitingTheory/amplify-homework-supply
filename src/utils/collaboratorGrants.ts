/**
 * Who a collaborator grant (CollaboratorAccess) really comes from.
 *
 * Grants are written only by the grantCollaboratorAccess mutation, which
 * checks the caller may share the unit and sets the grant's `owner` to the
 * unit's owner. Older grants were written straight through the API, where
 * any signed-in user could create one naming themselves. So a grant counts
 * only when its owner is the unit's owner; everything that honors grants
 * (live collaboration, search bundles, the agent) checks this.
 *
 * Owner values are `sub::username`, or a bare sub or username on old records.
 */

const subjectOf = (owner: string) => owner.split("::")[0];

/** Whether an owner value identifies this user. */
export function ownerMatchesUser(
  owner: unknown,
  sub: string | undefined,
  username?: string | undefined,
): boolean {
  if (typeof owner !== "string" || !owner) return false;
  const ids = [sub, username].filter((id): id is string => Boolean(id));
  if (sub && username && owner === `${sub}::${username}`) return true;
  if (ids.includes(owner)) return true;
  return !!sub && subjectOf(owner) === sub;
}

/** Whether the grant was made by the unit's owner, so it may be honored. */
export function isGrantFromUnitOwner(
  grantOwner: unknown,
  unitOwner: unknown,
): boolean {
  if (typeof grantOwner !== "string" || typeof unitOwner !== "string") {
    return false;
  }
  if (!grantOwner || !unitOwner) return false;
  return grantOwner === unitOwner || subjectOf(grantOwner) === subjectOf(unitOwner);
}
