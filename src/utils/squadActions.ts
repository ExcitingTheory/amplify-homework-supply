/**
 * Client calls to the squad functions on sectionHandler
 * (amplify/functions/section/squadMembership.ts). Students cannot write
 * squads directly; every change goes through one of these.
 */

export type SquadMutationName =
  | "startSquad"
  | "joinSquad"
  | "leaveSquad"
  | "postToSquad"
  | "deleteSquadPost"
  | "updateSquadProfile"
  | "disbandSquad"
  | "syncSquadAvatar";

export type SquadActionName = SquadMutationName | "listSectionSquads";

function parseResult(data: unknown): any {
  if (typeof data !== "string") return data;
  try {
    return JSON.parse(data);
  } catch {
    return data;
  }
}

/**
 * Runs a squad function and returns its parsed result. Throws on errors.
 * The mutations share one GraphQL operation, squadAction(action, args).
 */
export async function squadAction<T = any>(
  client: any,
  name: SquadActionName,
  args: Record<string, unknown> = {},
): Promise<T> {
  const isQuery = name === "listSectionSquads";
  const operation = isQuery ? client?.queries?.listSectionSquads : client?.mutations?.squadAction;
  if (typeof operation !== "function") {
    throw new Error(`Squad action ${name} is not available`);
  }
  const { data, errors } = await (isQuery
    ? operation(args)
    : operation({ action: name, args: JSON.stringify(args) }));
  if (errors?.length) {
    throw new Error(errors[0]?.message || `${name} failed`);
  }
  return parseResult(data) as T;
}
