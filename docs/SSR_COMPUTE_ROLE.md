# SSR compute role

Server code in the hosted app (Server Actions, route handlers, server
components) gets AWS credentials only from an Amplify Hosting **SSR compute
role**. Without one, every AWS SDK call made by the Next.js server fails with a
credentials error. The Lambdas in `amplify/` are unaffected: they have their
own execution roles defined in `amplify/backend.ts`.

The role lives outside the backend stack because Amplify Hosting attaches it to
a branch, not to a CloudFormation resource.

| | |
| --- | --- |
| Role | `homework-supply-main-ssr-compute` |
| Attached to | Amplify app `amplify-homework-supply` (`djbpx2ijr97fs`), branch `main` only |
| Inline policy | `ssr-server-access` |
| Trust | `amplify.amazonaws.com` may assume it |

It is attached at the branch level, not as the app default, so preview or
feature branches do not inherit production access.

## What it allows, and why

Every statement names one branch's resources. Nothing grants `s3:ListBucket`,
deletes, or access to student work (`private/*/submissions`, recordings and so
on): those are reached through Lambdas that check access first.

| Statement | Actions | Resources | Used by |
| --- | --- | --- | --- |
| ReadUnitsAndSearchBundles | `s3:GetObject` | `protected/units/*/published.json`, `private/*/units/*/draft.json`, `search-index/*`, `admin/search-index/*` | `app/actions/gradingDeps.ts` (server grading), `src/utils/publishedUnitContent.ts`, `app/api/_shared/serverSearch.ts`, `app/actions/forkUnit.ts` (copy source) |
| WriteForkedDrafts | `s3:PutObject` | `private/*/units/*/draft.json` | `app/actions/forkUnit.ts` (the copy's draft, in the caller's own folder) |
| AnalyticsEvents | `kinesis:PutRecord`, `kinesis:PutRecords` | the branch's AnalyticsStream | `app/api/analytics/route.ts`, `app/api/vitals/route.ts` |
| CdnSigningKey | `ssm:GetParameter` | `{ssmPrefix}/private-key`, `{ssmPrefix}/key-pair-id` | `app/api/hls/route.ts` (signed HLS URLs) |
| FindInstructors | `cognito-idp:ListUsersInGroup` | the branch's user pool | `app/actions/collaborator.ts` (instructor search) |

The private key parameter is a SecureString under the AWS managed `aws/ssm`
key, and the stream uses the AWS managed `aws/kinesis` key, so no KMS grant is
needed.

### Not granted yet: generated audio and images

`app/actions/generate.ts` writes OpenAI output to `public/audio/*` and
`public/images/*`. Until the version that requires a signed-in caller is
deployed, the role leaves these out, because the older deployed action would
let anyone write to the public folder. After that deploy, add:

```json
{
  "Sid": "WriteGeneratedMedia",
  "Effect": "Allow",
  "Action": "s3:PutObject",
  "Resource": [
    "arn:aws:s3:::BUCKET/public/audio/*",
    "arn:aws:s3:::BUCKET/public/images/*"
  ]
}
```

## Finding a branch's resource names

All of them come from the branch's backend stack outputs:

```sh
aws cloudformation describe-stacks --region us-east-1 \
  --stack-name amplify-djbpx2ijr97fs-main-branch-a2efc458bf \
  --query "Stacks[0].Outputs"
```

- `bucketName`: the storage bucket
- `userPoolId`: the user pool
- `customOutputs` → `custom.AnalyticsStream.name` and `custom.CLOUDFRONT.ssmPrefix`

## Recreating it, or adding a branch

```sh
aws iam create-role --role-name homework-supply-<branch>-ssr-compute \
  --assume-role-policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":["amplify.amazonaws.com"]},"Action":"sts:AssumeRole"}]}'

aws iam put-role-policy --role-name homework-supply-<branch>-ssr-compute \
  --policy-name ssr-server-access --policy-document file://ssr-server-access.json

aws amplify update-branch --region us-east-1 --app-id djbpx2ijr97fs \
  --branch-name <branch> \
  --compute-role-arn arn:aws:iam::<account>:role/homework-supply-<branch>-ssr-compute
```

`ssr-server-access.json` is the table above with that branch's names filled in.
Changing the policy takes effect without a redeploy.

## When you add server code that calls AWS

Add the narrowest statement that covers it to this role for every hosted
branch, and add a row to the table. If the call reads or writes something one
user owns, prefer a Lambda that checks access and returns a short-lived signed
URL (as `getStudentSubmissionUrls` and `getUnitDraftUrl` do), so the server
role does not need it at all.

## If the credentials are ever exposed

Revoke the role's active sessions in the IAM console (Roles, the role,
"Revoke active sessions"), then remove it from the branch in the Amplify
console (App settings, IAM roles, Compute role). Both take effect immediately.
