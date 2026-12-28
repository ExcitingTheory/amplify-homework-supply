import { Fn } from "aws-cdk-lib";
import type { CfnResolver } from "aws-cdk-lib/aws-appsync";

/** Runs before anything else in createUnit. Lambdas sign in with IAM. */
const INSTRUCTORS_ONLY = `#if( $util.authType() == "User Pool Authorization" )
  #set( $callerGroups = $util.defaultIfNull($ctx.identity.claims.get("cognito:groups"), []) )
  #if( !$callerGroups.contains("Instructors") && !$callerGroups.contains("Admins") )
    $util.unauthorized()
  #end
#end
`;

/**
 * Lets only instructors and admins create units.
 *
 * The rules in the data schema can't do this alone. The owner field needs an
 * owner "create" rule, because that is what stamps a new unit with its owner,
 * and that rule lets any signed-in user through when they send no other field.
 * They would then own an empty unit and could fill it in.
 */
export function restrictUnitCreation(
  resolvers: Record<string, CfnResolver>,
): void {
  const resolver = Object.values(resolvers).find(
    ({ typeName, fieldName }) =>
      typeName === "Mutation" && fieldName === "createUnit",
  );
  if (!resolver) {
    throw new Error(
      "The createUnit resolver was not found, so unit creation can't be restricted",
    );
  }
  resolver.requestMappingTemplate = Fn.join("", [
    INSTRUCTORS_ONLY,
    resolver.requestMappingTemplate ?? "$util.toJson({})",
  ]);
}
