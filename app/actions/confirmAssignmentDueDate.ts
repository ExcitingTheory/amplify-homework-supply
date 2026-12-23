"use server";

import { validateAuth } from "../api/_shared/auth";
import { canManageSection } from "../api/_shared/sectionAccess";
import { getServerClient } from "@/utils/amplifyServerClient";

const UPDATE_ASSIGNMENT = /* GraphQL */ `
  mutation ConfirmAssignmentDueDate(
    $input: UpdateAssignmentInput!
    $condition: ModelAssignmentConditionInput
  ) {
    updateAssignment(input: $input, condition: $condition) {
      id
      _version
    }
  }
`;

export async function confirmAssignmentDueDate(input: {
  assignmentId: string;
  newDueDate: string;
  version: number | null;
}): Promise<void> {
  const auth = await validateAuth();
  if (!auth.authenticated || !auth.userId) throw new Error("Unauthorized");
  if (
    !auth.groups?.some((group) =>
      ["Instructors", "Admins", "Moderators"].includes(group),
    )
  ) {
    throw new Error("Unauthorized");
  }
  if (
    typeof input.assignmentId !== "string" ||
    !input.assignmentId ||
    typeof input.newDueDate !== "string" ||
    (input.version !== null && !Number.isInteger(input.version))
  ) {
    throw new Error("Invalid assignment change");
  }
  const date = new Date(input.newDueDate);
  if (Number.isNaN(date.getTime())) throw new Error("Invalid due date");

  const client = getServerClient();
  const { data: assignment, errors } = await client.models.Assignment.get({
    id: input.assignmentId,
  });
  if (errors?.length || !assignment) {
    throw new Error("Unable to load assignment");
  }
  if (
    !(await canManageSection(
      { userId: auth.userId, groups: auth.groups, ownerIds: auth.ownerIds },
      assignment.sectionID,
    ))
  ) {
    throw new Error("Unauthorized");
  }
  if ((assignment._version ?? null) !== input.version) {
    throw new Error("Assignment changed; request a new proposal");
  }

  const result = await client.graphql({
    query: UPDATE_ASSIGNMENT,
    variables: {
      input: {
        id: input.assignmentId,
        dueDate: date.toISOString(),
        // The deadline students see and are graded against.
        availableUntil: date.toISOString(),
        _version: (input.version ?? 0) + 1,
      },
      condition: {
        _version: input.version === null
          ? { attributeExists: false }
          : { eq: input.version },
        sectionID: { eq: assignment.sectionID },
      },
    },
  });
  if (!("data" in result)) {
    throw new Error("Unexpected assignment update response");
  }
  if (result.errors?.length || !result.data?.updateAssignment) {
    console.error("[confirmAssignmentDueDate] Update failed", result.errors);
    throw new Error("Unable to update assignment");
  }
}
