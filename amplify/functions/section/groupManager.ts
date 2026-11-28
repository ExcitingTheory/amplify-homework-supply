/**
 * Cognito Group Management Utility
 *
 * Manages dynamic section-based Cognito groups for fine-grained authorization.
 * Pattern: section-{sectionId}-{role} (e.g., section-abc123-instructors)
 *
 * Groups are used in Data model authorization:
 * - allow.field('sectionID').group('section-{id}-instructors').to(['read'])
 * - allow.field('sectionID').group('section-{id}-learners').to(['read'])
 */

import {
  CognitoIdentityProviderClient,
  AdminAddUserToGroupCommand,
  AdminGetUserCommand,
  AdminListGroupsForUserCommand,
  AdminRemoveUserFromGroupCommand,
  CreateGroupCommand,
  DeleteGroupCommand,
  ListUsersInGroupCommand,
} from "@aws-sdk/client-cognito-identity-provider";
import { ListUsersCommand } from "@aws-sdk/client-cognito-identity-provider";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  QueryCommand,
  TransactWriteCommand,
} from "@aws-sdk/lib-dynamodb";
import {
  CollabGroupMembershipStore,
  type MembershipDynamoClient,
} from "./groupMembership";

const dynamoDbClient = DynamoDBDocumentClient.from(
  new DynamoDBClient({ region: process.env.AWS_REGION || "us-east-1" }),
);
const membershipDynamoClient: MembershipDynamoClient = {
  async query(input) {
    return dynamoDbClient.send(new QueryCommand(input));
  },
  async transactWrite(input) {
    await dynamoDbClient.send(new TransactWriteCommand(input));
  },
};

export class GroupManager {
  private cognitoClient: CognitoIdentityProviderClient;
  private userPoolId: string;
  private membershipStore: CollabGroupMembershipStore;
  private revokeCollabAccess: (subs: string[]) => Promise<void>;

  /**
   * @param revokeCollabAccess - Re-checks and force-closes the users' live MQTT
   *   collaboration connections after their group membership is removed.
   */
  constructor(
    userPoolId: string,
    region: string,
    membershipTableName: string,
    revokeCollabAccess: (subs: string[]) => Promise<void>,
  ) {
    if (!userPoolId) {
      throw new Error("GroupManager requires userPoolId parameter");
    }
    this.userPoolId = userPoolId;
    this.revokeCollabAccess = revokeCollabAccess;
    this.cognitoClient = new CognitoIdentityProviderClient({ region });
    this.membershipStore = new CollabGroupMembershipStore(
      membershipTableName,
      membershipDynamoClient,
    );
  }

  /**
   * Create instructor group for a section
   * @param sectionId - Section ID
   * @param sectionName - Section name (for description)
   */
  async createInstructorGroup(
    sectionId: string,
    sectionName: string,
  ): Promise<void> {
    const groupName = this.getInstructorGroupName(sectionId);

    try {
      await this.cognitoClient.send(
        new CreateGroupCommand({
          GroupName: groupName,
          UserPoolId: this.userPoolId,
          Description: `Instructors for section: ${sectionName}`,
          Precedence: 10, // Higher precedence = stronger permissions
        }),
      );
      console.log(`[GroupManager] Created group: ${groupName}`);
    } catch (error: any) {
      if (error.name === "GroupExistsException") {
        console.log(`[GroupManager] Group already exists: ${groupName}`);
        return;
      }
      throw error;
    }
  }

  /**
   * Create learner group for a section
   * @param sectionId - Section ID
   * @param sectionName - Section name (for description)
   */
  async createLearnerGroup(
    sectionId: string,
    sectionName: string,
  ): Promise<void> {
    const groupName = this.getLearnerGroupName(sectionId);

    try {
      await this.cognitoClient.send(
        new CreateGroupCommand({
          GroupName: groupName,
          UserPoolId: this.userPoolId,
          Description: `Learners in section: ${sectionName}`,
          Precedence: 5, // Lower precedence than instructors
        }),
      );
      console.log(`[GroupManager] Created group: ${groupName}`);
    } catch (error: any) {
      if (error.name === "GroupExistsException") {
        console.log(`[GroupManager] Group already exists: ${groupName}`);
        return;
      }
      throw error;
    }
  }

  /**
   * Add user to instructor group for a section
   * @param username - Cognito username
   * @param sectionId - Section ID
   */
  async addInstructor(username: string, sectionId: string): Promise<void> {
    const groupName = this.getInstructorGroupName(sectionId);
    await this.addSectionGroupMember(username, groupName);
  }

  /**
   * Add user to learner group for a section
   * @param username - Cognito username
   * @param sectionId - Section ID
   */
  async addLearner(username: string, sectionId: string): Promise<void> {
    const groupName = this.getLearnerGroupName(sectionId);
    await this.addSectionGroupMember(username, groupName);
  }

  private async addSectionGroupMember(
    username: string,
    groupName: string,
  ): Promise<void> {
    try {
      const sub = await this.getUserSub(username);
      await this.cognitoClient.send(
        new AdminAddUserToGroupCommand({
          GroupName: groupName,
          UserPoolId: this.userPoolId,
          Username: username,
        }),
      );
      await this.membershipStore.add(sub, groupName);
      console.log(`[GroupManager] Added ${username} to ${groupName}`);
    } catch (error: any) {
      if (error.name === "UserNotFoundException") {
        console.error(`[GroupManager] User not found: ${username}`);
      }
      throw error;
    }
  }

  /**
   * Remove user from instructor group
   * @param username - Cognito username
   * @param sectionId - Section ID
   */
  async removeInstructor(username: string, sectionId: string): Promise<void> {
    const groupName = this.getInstructorGroupName(sectionId);
    await this.removeSectionGroupMember(username, groupName);
  }

  /**
   * Remove user from learner group
   * @param username - Cognito username
   * @param sectionId - Section ID
   */
  async removeLearner(username: string, sectionId: string): Promise<void> {
    const groupName = this.getLearnerGroupName(sectionId);
    await this.removeSectionGroupMember(username, groupName);
  }

  private async removeSectionGroupMember(
    username: string,
    groupName: string,
  ): Promise<void> {
    const sub = await this.getUserSub(username);
    await this.membershipStore.remove(sub, groupName);

    let removalFailed = false;
    let removalError: unknown;
    try {
      await this.cognitoClient.send(
        new AdminRemoveUserFromGroupCommand({
          GroupName: groupName,
          UserPoolId: this.userPoolId,
          Username: username,
        }),
      );
      console.log(`[GroupManager] Removed ${username} from ${groupName}`);
    } catch (error) {
      removalFailed = true;
      removalError = error;
      if ((error as { name?: string })?.name === "UserNotFoundException") {
        console.error(`[GroupManager] User not found: ${username}`);
      }
    }

    let revocationFailed = false;
    let revocationError: unknown;
    try {
      await this.revokeCollabAccess([sub]);
    } catch (error) {
      revocationFailed = true;
      revocationError = error;
    }

    if (removalFailed && revocationFailed) {
      throw new AggregateError(
        [removalError, revocationError],
        `Failed to remove ${username} from ${groupName} and revoke collaboration access`,
      );
    }
    if (removalFailed) throw removalError;
    if (revocationFailed) throw revocationError;
  }

  /** A user's Cognito group names; empty when the user doesn't exist. */
  async listGroupsForUser(username: string): Promise<string[]> {
    const groups: string[] = [];
    let nextToken: string | undefined;
    try {
      do {
        const response = await this.cognitoClient.send(
          new AdminListGroupsForUserCommand({
            UserPoolId: this.userPoolId,
            Username: username,
            NextToken: nextToken,
          }),
        );
        for (const group of response.Groups || []) {
          if (group.GroupName) groups.push(group.GroupName);
        }
        nextToken = response.NextToken;
      } while (nextToken);
    } catch (error: any) {
      if (error?.name === "UserNotFoundException") return [];
      throw error;
    }
    return groups;
  }

  /** "Given Family", name or email of a user, or null if the user is unknown. */
  async getDisplayName(username: string): Promise<string | null> {
    try {
      const user = await this.cognitoClient.send(
        new AdminGetUserCommand({ UserPoolId: this.userPoolId, Username: username }),
      );
      const attribute = (name: string) =>
        user.UserAttributes?.find((entry) => entry.Name === name)?.Value?.trim() || "";
      const fullName = [attribute("given_name"), attribute("family_name")].filter(Boolean).join(" ");
      return fullName || attribute("name") || attribute("email") || null;
    } catch {
      return null;
    }
  }

  private async getUserSub(username: string): Promise<string> {
    const user = await this.cognitoClient.send(
      new AdminGetUserCommand({
        UserPoolId: this.userPoolId,
        Username: username,
      }),
    );
    const sub = user.UserAttributes?.find(
      (attribute) => attribute.Name === "sub",
    )?.Value;
    if (!sub) {
      throw new Error(`Cognito user ${username} has no sub attribute`);
    }
    return sub;
  }

  /**
   * Delete section groups (when section is deleted)
   * @param sectionId - Section ID
   */
  async deleteGroups(sectionId: string): Promise<void> {
    const removedSubs = new Set<string>();
    const errors: unknown[] = [];

    for (const groupName of [
      this.getInstructorGroupName(sectionId),
      this.getLearnerGroupName(sectionId),
    ]) {
      try {
        await this.membershipStore.removeGroup(groupName, (subs) => {
          subs.forEach((sub) => removedSubs.add(sub));
        });
      } catch (error) {
        errors.push(error);
        continue;
      }
      try {
        await this.cognitoClient.send(
          new DeleteGroupCommand({
            GroupName: groupName,
            UserPoolId: this.userPoolId,
          }),
        );
        console.log(`[GroupManager] Deleted group: ${groupName}`);
      } catch (error: any) {
        if (error.name !== "GroupNotFoundException") errors.push(error);
      }
    }

    if (removedSubs.size > 0) {
      try {
        await this.revokeCollabAccess([...removedSubs]);
      } catch (error) {
        errors.push(error);
      }
    }

    if (errors.length === 1) throw errors[0];
    if (errors.length > 1) {
      throw new AggregateError(errors, `Failed to delete section groups for ${sectionId}`);
    }
  }

  /**
   * List all learners in a section
   * @param sectionId - Section ID
   * @returns Array of user objects
   */
  async listLearnersInSection(sectionId: string): Promise<any[]> {
    return this.listGroupMembers(this.getLearnerGroupName(sectionId));
  }

  /**
   * List all instructors in a section
   * @param sectionId - Section ID
   * @returns Array of user objects
   */
  async listInstructorsInSection(sectionId: string): Promise<any[]> {
    return this.listGroupMembers(this.getInstructorGroupName(sectionId));
  }

  private async listGroupMembers(groupName: string): Promise<any[]> {
    try {
      // Cognito returns at most 60 users per call; page through the rest.
      const users: any[] = [];
      let nextToken: string | undefined;
      do {
        const response = await this.cognitoClient.send(
          new ListUsersInGroupCommand({
            GroupName: groupName,
            UserPoolId: this.userPoolId,
            Limit: 60,
            NextToken: nextToken,
          }),
        );
        users.push(...(response.Users || []));
        nextToken = response.NextToken;
      } while (nextToken);

      return users;
    } catch (error: any) {
      if (
        error.name === "ResourceNotFoundException" ||
        error.name === "GroupNotFoundException"
      ) {
        console.log(`[GroupManager] Group not found: ${groupName}`);
        return [];
      }
      throw error;
    }
  }

  /**
   * Get instructor group name for section
   * @param sectionId - Section ID
   */
  private getInstructorGroupName(sectionId: string): string {
    return `section-${sectionId}-instructors`;
  }

  /**
   * Get learner group name for section
   * @param sectionId - Section ID
   */
  private getLearnerGroupName(sectionId: string): string {
    return `section-${sectionId}-learners`;
  }

  /**
   * Resolve a Cognito username from an email address.
   * Returns the Username of the first matching user, or null if none found.
   */
  async findUserByEmail(email: string): Promise<string | null> {
    const normalized = email.trim().toLowerCase();
    if (!normalized) return null;

    try {
      const response = await this.cognitoClient.send(
        new ListUsersCommand({
          UserPoolId: this.userPoolId,
          Filter: `email = "${normalized}"`,
          Limit: 1,
        }),
      );
      return response.Users?.[0]?.Username || null;
    } catch (error) {
      console.error(
        `[GroupManager] findUserByEmail failed for ${normalized}:`,
        error,
      );
      return null;
    }
  }

  /**
   * Check whether a user is already a learner in a section.
   */
  async isLearnerInSection(
    username: string,
    sectionId: string,
  ): Promise<boolean> {
    const learners = await this.listLearnersInSection(sectionId);
    return learners.some((u: any) => u.Username === username);
  }

  /**
   * Create a Cognito group for peer review room participants.
   * Group name: review-{roomId}-peers
   */
  async createPeerReviewGroup(roomId: string): Promise<void> {
    const groupName = `review-${roomId}-peers`;

    try {
      await this.cognitoClient.send(
        new CreateGroupCommand({
          GroupName: groupName,
          UserPoolId: this.userPoolId,
          Description: `Peer reviewers for room: ${roomId}`,
          Precedence: 3,
        }),
      );
      console.log(`[GroupManager] Created peer review group: ${groupName}`);
    } catch (error: any) {
      if (error.name === "GroupExistsException") {
        console.log(
          `[GroupManager] Peer review group already exists: ${groupName}`,
        );
        return;
      }
      throw error;
    }
  }

  /**
   * Add a user to a peer review room's Cognito group.
   */
  async addToPeerReviewGroup(username: string, roomId: string): Promise<void> {
    const groupName = `review-${roomId}-peers`;

    try {
      await this.cognitoClient.send(
        new AdminAddUserToGroupCommand({
          GroupName: groupName,
          UserPoolId: this.userPoolId,
          Username: username,
        }),
      );
      console.log(`[GroupManager] Added ${username} to ${groupName}`);
    } catch (error: any) {
      if (error.name === "UserNotFoundException") {
        console.error(`[GroupManager] User not found: ${username}`);
      }
      throw error;
    }
  }

  /**
   * Remove a user from a peer review room's Cognito group.
   */
  async removeFromPeerReviewGroup(
    username: string,
    roomId: string,
  ): Promise<void> {
    const groupName = `review-${roomId}-peers`;

    try {
      await this.cognitoClient.send(
        new AdminRemoveUserFromGroupCommand({
          GroupName: groupName,
          UserPoolId: this.userPoolId,
          Username: username,
        }),
      );
      console.log(`[GroupManager] Removed ${username} from ${groupName}`);
    } catch (error: any) {
      if (error.name === "UserNotFoundException") {
        console.error(`[GroupManager] User not found: ${username}`);
      }
      throw error;
    }
  }
}
