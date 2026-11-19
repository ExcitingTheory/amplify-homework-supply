#!/usr/bin/env node
/**
 * Manage Cognito Admins and collaboration user access
 * 
 * Usage:
 *   npm run manage-admins                    # Interactive mode - lists users and prompts
 *   npm run manage-admins add user@email.com # Add specific user
 *   npm run manage-admins list               # List all users and their groups
 *   npm run manage-admins remove user@email.com # Remove user from Admins
 *   npm run manage-admins disable user@email.com
 *   npm run manage-admins enable user@email.com
 *   npm run manage-admins delete user@email.com
 */

import {
  CognitoIdentityProviderClient,
  ListUsersCommand,
  AdminGetUserCommand,
  AdminAddUserToGroupCommand,
  AdminRemoveUserFromGroupCommand,
  AdminListGroupsForUserCommand,
  AdminDisableUserCommand,
  AdminEnableUserCommand,
  AdminDeleteUserCommand,
} from '@aws-sdk/client-cognito-identity-provider';
import { CloudFormationClient, DescribeStackResourcesCommand } from '@aws-sdk/client-cloudformation';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import {
  DynamoDBDocumentClient,
  QueryCommand,
  TransactWriteCommand,
} from '@aws-sdk/lib-dynamodb';
import { readFileSync } from 'node:fs';
import * as readline from 'readline';

const REGION = 'us-east-1'; // Update if your region is different

// Get current Amplify environment from package.json or default to 'dev'
const getAmplifyEnv = () => {
  try {
    const amplifyMeta = JSON.parse(
      readFileSync('./amplify/team-provider-info.json', 'utf8')
    );
    const envs = Object.keys(amplifyMeta);
    
    // Check if AMPLIFY_ENV is set, otherwise default to first env or 'dev'
    return process.env.AMPLIFY_ENV || envs[0] || 'dev';
  } catch (err) {
    console.warn('Could not read amplify environment, defaulting to "dev"');
    return 'dev';
  }
};

const ENV = getAmplifyEnv();
const cognito = new CognitoIdentityProviderClient({ region: REGION });
const cfn = new CloudFormationClient({ region: REGION });
const documentClient = DynamoDBDocumentClient.from(
  new DynamoDBClient({ region: REGION }),
);
const lambda = new LambdaClient({ region: REGION });

function getCollabConfig() {
  const outputs = JSON.parse(readFileSync('./amplify_outputs.json', 'utf8'));
  const config = {
    membershipTable: outputs.custom?.COLLAB_GROUP_MEMBERSHIP_TABLE_NAME,
    revokerFunction: outputs.custom?.COLLAB_REVOKER_FUNCTION_NAME,
  };
  if (!config.membershipTable || !config.revokerFunction) {
    throw new Error(
      'Collaboration outputs are missing; regenerate amplify_outputs.json after deploying the collaboration backend',
    );
  }
  return config;
}

async function getUserSub(userPoolId, username) {
  const response = await cognito.send(
    new AdminGetUserCommand({ UserPoolId: userPoolId, Username: username }),
  );
  const sub = response.UserAttributes?.find(
    (attribute) => attribute.Name === 'sub',
  )?.Value;
  if (!sub) throw new Error(`Cognito user ${username} has no sub attribute`);
  return sub;
}

async function updateAdminMembership(userPoolId, username, add) {
  const sub = await getUserSub(userPoolId, username);
  const { membershipTable } = getCollabConfig();
  const records = [
    { pk: `SUB#${sub}`, sk: 'GROUP#Admins', sub, group: 'Admins' },
    { pk: 'GROUP#Admins', sk: `SUB#${sub}`, sub, group: 'Admins' },
  ];
  await documentClient.send(
    new TransactWriteCommand({
      TransactItems: records.map((record) =>
        add
          ? { Put: { TableName: membershipTable, Item: record } }
          : {
              Delete: {
                TableName: membershipTable,
                Key: { pk: record.pk, sk: record.sk },
              },
            },
      ),
    }),
  );
  return sub;
}

async function revokeCollabAccess(sub, force = false) {
  const { revokerFunction } = getCollabConfig();
  const response = await lambda.send(
    new InvokeCommand({
      FunctionName: revokerFunction,
      InvocationType: 'RequestResponse',
      Payload: Buffer.from(
        JSON.stringify({
          action: 'revoke',
          subs: [sub],
          ...(force ? { forceSubs: [sub] } : {}),
        }),
      ),
    }),
  );
  if (response.FunctionError) {
    const details = response.Payload
      ? new TextDecoder().decode(response.Payload)
      : 'no response payload';
    throw new Error(`collabRevoker invocation failed: ${details}`);
  }
}

async function removeAllCollabMembership(sub) {
  const { membershipTable } = getCollabConfig();
  const records = [];
  let exclusiveStartKey;
  do {
    const response = await documentClient.send(
      new QueryCommand({
        TableName: membershipTable,
        KeyConditionExpression: '#pk = :pk',
        ExpressionAttributeNames: { '#pk': 'pk' },
        ExpressionAttributeValues: { ':pk': `SUB#${sub}` },
        ConsistentRead: true,
        ...(exclusiveStartKey ? { ExclusiveStartKey: exclusiveStartKey } : {}),
      }),
    );
    records.push(...(response.Items || []));
    exclusiveStartKey = response.LastEvaluatedKey;
  } while (exclusiveStartKey);

  for (const record of records) {
    if (
      typeof record.pk !== 'string' ||
      typeof record.sk !== 'string' ||
      typeof record.group !== 'string'
    ) {
      throw new Error('Invalid record in CollabGroupMembership table');
    }
  }

  for (let index = 0; index < records.length; index += 50) {
    const batch = records.slice(index, index + 50);
    await documentClient.send(
      new TransactWriteCommand({
        TransactItems: batch.flatMap((record) => [
          {
            Delete: {
              TableName: membershipTable,
              Key: { pk: record.pk, sk: record.sk },
            },
          },
          {
            Delete: {
              TableName: membershipTable,
              Key: { pk: `GROUP#${record.group}`, sk: `SUB#${sub}` },
            },
          },
        ]),
      }),
    );
  }
  return sub;
}

async function restoreCollabMembership(userPoolId, username, sub) {
  const { membershipTable } = getCollabConfig();
  const groups = [];
  let nextToken;
  do {
    const response = await cognito.send(
      new AdminListGroupsForUserCommand({
        UserPoolId: userPoolId,
        Username: username,
        NextToken: nextToken,
      }),
    );
    groups.push(
      ...(response.Groups || [])
        .map((group) => group.GroupName)
        .filter(
          (group) =>
            group === 'Admins' ||
            (typeof group === 'string' &&
              /^section-.+-(?:instructors|learners)$/.test(group)),
        ),
    );
    nextToken = response.NextToken;
  } while (nextToken);

  const uniqueGroups = [...new Set(groups)];
  for (let index = 0; index < uniqueGroups.length; index += 50) {
    const batch = uniqueGroups.slice(index, index + 50);
    await documentClient.send(
      new TransactWriteCommand({
        TransactItems: batch.flatMap((group) => [
          {
            Put: {
              TableName: membershipTable,
              Item: { pk: `SUB#${sub}`, sk: `GROUP#${group}`, sub, group },
            },
          },
          {
            Put: {
              TableName: membershipTable,
              Item: { pk: `GROUP#${group}`, sk: `SUB#${sub}`, sub, group },
            },
          },
        ]),
      }),
    );
  }
}

/**
 * Get the User Pool ID from CloudFormation stack
 */
async function getUserPoolId() {
  const teamProviderInfo = JSON.parse(
    readFileSync('./amplify/team-provider-info.json', 'utf8')
  );
  
  const stackName = teamProviderInfo[ENV]?.awscloudformation?.StackName;
  if (!stackName) {
    throw new Error(`Could not find stack name for environment: ${ENV}`);
  }

  console.log(`📦 Using Amplify environment: ${ENV}`);
  console.log(`🔍 Looking up resources in stack: ${stackName}`);

  const response = await cfn.send(
    new DescribeStackResourcesCommand({ StackName: stackName })
  );

  // Find the auth stack (nested stack)
  const authStack = response.StackResources?.find(
    (resource) =>
      resource.LogicalResourceId?.includes('auth') &&
      resource.ResourceType === 'AWS::CloudFormation::Stack'
  );

  if (!authStack?.PhysicalResourceId) {
    throw new Error('Could not find auth stack');
  }

  // Get resources from auth nested stack
  const authResources = await cfn.send(
    new DescribeStackResourcesCommand({
      StackName: authStack.PhysicalResourceId,
    })
  );

  // Find UserPool resource
  const userPool = authResources.StackResources?.find(
    (resource) => resource.ResourceType === 'AWS::Cognito::UserPool'
  );

  if (!userPool?.PhysicalResourceId) {
    throw new Error('Could not find User Pool');
  }

  console.log(`✅ Found User Pool: ${userPool.PhysicalResourceId}\n`);
  return userPool.PhysicalResourceId;
}

/**
 * List all users in the user pool
 */
async function listUsers(userPoolId) {
  const users = [];
  let paginationToken;
  do {
    const response = await cognito.send(
      new ListUsersCommand({
        UserPoolId: userPoolId,
        Limit: 60,
        PaginationToken: paginationToken,
      }),
    );

    for (const user of response.Users || []) {
      const username = user.Username;
      const email = user.Attributes?.find((attr) => attr.Name === 'email')?.Value;
      const name = user.Attributes?.find((attr) => attr.Name === 'name')?.Value;

      const groupsResponse = await cognito.send(
        new AdminListGroupsForUserCommand({
          UserPoolId: userPoolId,
          Username: username,
        }),
      );
      const groups = groupsResponse.Groups?.map((g) => g.GroupName) || [];

      users.push({ username, email, name, groups });
    }
    paginationToken = response.PaginationToken;
  } while (paginationToken);

  return users;
}

/**
 * Add user to Admins group
 */
async function addUserToAdmins(userPoolId, username) {
  try {
    getCollabConfig();
    await cognito.send(
      new AdminAddUserToGroupCommand({
        UserPoolId: userPoolId,
        Username: username,
        GroupName: 'Admins',
      })
    );
    await updateAdminMembership(userPoolId, username, true);
    console.log(`✅ Added ${username} to Admins group`);
    return true;
  } catch (error) {
    console.error(`❌ Error adding ${username} to Admins:`, error.message);
    throw error;
  }
}

/**
 * Remove user from Admins group
 */
async function removeUserFromAdmins(userPoolId, username) {
  try {
    getCollabConfig();
    await cognito.send(
      new AdminRemoveUserFromGroupCommand({
        UserPoolId: userPoolId,
        Username: username,
        GroupName: 'Admins',
      })
    );
    const sub = await updateAdminMembership(userPoolId, username, false);
    await revokeCollabAccess(sub);
    console.log(`✅ Removed ${username} from Admins group`);
    return true;
  } catch (error) {
    console.error(`❌ Error removing ${username} from Admins:`, error.message);
    throw error;
  }
}

async function disableUser(userPoolId, username) {
  getCollabConfig();
  const sub = await getUserSub(userPoolId, username);
  await removeAllCollabMembership(sub);
  await revokeCollabAccess(sub, true);
  await cognito.send(
    new AdminDisableUserCommand({ UserPoolId: userPoolId, Username: username }),
  );
  console.log(`✅ Disabled ${username} and revoked collaboration sessions`);
}

async function enableUser(userPoolId, username) {
  getCollabConfig();
  await cognito.send(
    new AdminEnableUserCommand({ UserPoolId: userPoolId, Username: username }),
  );
  const sub = await getUserSub(userPoolId, username);
  await restoreCollabMembership(userPoolId, username, sub);
  console.log(`✅ Enabled ${username}`);
}

async function deleteUser(userPoolId, username) {
  getCollabConfig();
  const sub = await getUserSub(userPoolId, username);
  await removeAllCollabMembership(sub);
  await revokeCollabAccess(sub, true);
  await cognito.send(
    new AdminDeleteUserCommand({ UserPoolId: userPoolId, Username: username }),
  );
  console.log(`✅ Deleted ${username} and revoked collaboration sessions`);
}

/**
 * Interactive user selection
 */
async function interactiveMode(userPoolId) {
  const users = await listUsers(userPoolId);

  if (users.length === 0) {
    console.log('❌ No users found in the user pool');
    return;
  }

  console.log('👥 Users in pool:\n');
  users.forEach((user, index) => {
    const adminBadge = user.groups.includes('Admins') ? '👑 ADMIN' : '';
    const groupsList = user.groups.join(', ') || 'none';
    console.log(
      `${index + 1}. ${user.email || user.username} ${adminBadge}`
    );
    console.log(`   Name: ${user.name || 'N/A'}`);
    console.log(`   Groups: ${groupsList}\n`);
  });

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  return new Promise((resolve) => {
    rl.question(
      'Enter user number to toggle Admin status (or press Enter to cancel): ',
      async (answer) => {
        rl.close();
        
        if (!answer) {
          console.log('Cancelled');
          resolve();
          return;
        }

        const index = parseInt(answer) - 1;
        if (index < 0 || index >= users.length) {
          console.log('❌ Invalid selection');
          resolve();
          return;
        }

        const user = users[index];
        const isAdmin = user.groups.includes('Admins');

        if (isAdmin) {
          await removeUserFromAdmins(userPoolId, user.username);
        } else {
          await addUserToAdmins(userPoolId, user.username);
        }

        resolve();
      }
    );
  });
}

/**
 * Main function
 */
async function main() {
  const args = process.argv.slice(2);
  const command = args[0];
  const emailOrUsername = args[1];

  try {
    const userPoolId = await getUserPoolId();

    if (command === 'list') {
      const users = await listUsers(userPoolId);
      console.log('👥 All users:\n');
      users.forEach((user) => {
        const adminBadge = user.groups.includes('Admins') ? '👑' : '  ';
        console.log(`${adminBadge} ${user.email || user.username}`);
        console.log(`   Groups: ${user.groups.join(', ') || 'none'}\n`);
      });
    } else if (command === 'add' && emailOrUsername) {
      // Find user by email or username
      const users = await listUsers(userPoolId);
      const user = users.find(
        (u) => u.email === emailOrUsername || u.username === emailOrUsername
      );

      if (!user) {
        console.log(`❌ User not found: ${emailOrUsername}`);
        console.log('\nAvailable users:');
        users.forEach((u) => console.log(`  - ${u.email || u.username}`));
        return;
      }

      await addUserToAdmins(userPoolId, user.username);
    } else if (command === 'remove' && emailOrUsername) {
      const users = await listUsers(userPoolId);
      const user = users.find(
        (u) => u.email === emailOrUsername || u.username === emailOrUsername
      );

      if (!user) {
        console.log(`❌ User not found: ${emailOrUsername}`);
        return;
      }

      await removeUserFromAdmins(userPoolId, user.username);
    } else if (
      ['disable', 'enable', 'delete'].includes(command) &&
      emailOrUsername
    ) {
      const users = await listUsers(userPoolId);
      const user = users.find(
        (u) => u.email === emailOrUsername || u.username === emailOrUsername
      );
      if (!user) throw new Error(`User not found: ${emailOrUsername}`);

      if (command === 'disable') await disableUser(userPoolId, user.username);
      if (command === 'enable') await enableUser(userPoolId, user.username);
      if (command === 'delete') await deleteUser(userPoolId, user.username);
    } else {
      // Interactive mode
      await interactiveMode(userPoolId);
    }

    console.log('\n✨ Done!');
    if (command === 'add' || command === 'remove') {
      console.log('\n💡 Admin group changes are synchronized with collaboration access');
    }
  } catch (error) {
    console.error('❌ Error:', error.message);
    process.exit(1);
  }
}

main();
