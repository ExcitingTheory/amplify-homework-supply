# Secrets setup

Homework Supply needs two private values in local development and on every
deployed branch. Neither is ever committed, printed or logged.
`scripts/setup-secrets.mjs` makes them and keeps their copies in step.

## The two secrets

| Secret | What it does | Where it is set |
| --- | --- | --- |
| `TEST_USER_PASSWORD_SEED` | The seed every seeded user's password is derived from (an HMAC of the username, see `test/devCredentials.ts`). The seed script, the integration tests and the dev quick login derive the same passwords from it. | `.env.test` (seed script, integration tests), `.env.local` (dev quick login) and the sandbox |
| `GRADING_SIGNING_SECRET` | Signs what server grading returns: answer verdicts, grade summaries and practice drill content. The `gradeAction` Lambda stores a verdict only when its signature checks out with the same value. At least 32 characters. | `.env.local` (Next dev server) and the sandbox (Lambda). **The two must match.** |

## Local setup

```bash
node scripts/setup-secrets.mjs           # make what is missing and sync the sandbox
node scripts/setup-secrets.mjs --check   # report only, change nothing
```

The script:

- treats the local env files as the source of truth;
- keeps any value that is already there, and only replaces one when asked
  with `--rotate`;
- takes a value from the sandbox when the env files have none but the
  sandbox does (a new clone, say);
- makes a fresh random value (64 characters) when neither has one;
- writes only to env files git ignores, and sets the sandbox copy through
  `npx ampx sandbox secret set`, passing the value on stdin.

After it runs, restart `npm run dev` so the Next server reads `.env.local`. If
it made a new password seed, run `npm run sandbox:seed` so the seeded users
get passwords from it.

Options:

| Option | Effect |
| --- | --- |
| `--check` | Reports, for each secret, which files and whether the sandbox have it and whether they agree. Exits 1 if anything needs fixing. |
| `--local-only` | Skips the sandbox, so it needs no AWS credentials. |
| `--rotate <NAME>` | Replaces that secret with a new value everywhere it is set. See [Rotating](#rotating). |
| `--identifier <id>`, `--profile <profile>` | Passed to `npx ampx sandbox secret`, as for `npx ampx sandbox`. |
| `--hosting [--print]` | Makes a new signing secret for a deployed branch. See below. |

The sandbox steps need the same AWS credentials as `npx ampx sandbox`.

## Deployed branches

Each branch gets its own `GRADING_SIGNING_SECRET`. Don't reuse the sandbox's.

```bash
node scripts/setup-secrets.mjs --hosting   # new value on the clipboard, not printed
```

Then, in the Amplify console for that branch, add the same value twice:

1. As a **backend secret** named `GRADING_SIGNING_SECRET`, which the
   `gradeAction` Lambda reads.
2. As an **environment variable** named `GRADING_SIGNING_SECRET`.
   `amplify.yml` writes it into `.env.production` so the Next server can sign
   verdicts.

Redeploy the branch afterwards. Without a clipboard tool, `--hosting --print`
shows the value once instead.

For seeding a deployed branch, `npm run seed:remote` uses the
`TEST_USER_PASSWORD_SEED` in `.env.test`, which must match the one set on that
branch (see `scripts/seed-remote.sh`).

## Rotating

`node scripts/setup-secrets.mjs --rotate <NAME>` makes a new value and updates
every place the script manages. Rotate a deployed branch's signing secret with
`--hosting`, changing both console entries together.

- **`GRADING_SIGNING_SECRET`.** Grades already saved are not affected. Answers
  graded in the last 15 minutes but not yet saved are refused, and the
  student has to answer again. Practice drills generated before the rotation
  can no longer be graded on the server, because their content signature
  (valid for two years) no longer checks out; new drills are fine.
- **`TEST_USER_PASSWORD_SEED`.** Every seeded user's password changes. Run
  `npm run sandbox:seed` again (it wipes and recreates the seed data), and
  share the new `.env.test` value with anyone who runs the integration tests.

## When something is wrong

| Symptom | Cause | Fix |
| --- | --- | --- |
| `GRADING_SIGNING_SECRET is not configured` | The value is missing, or shorter than 32 characters, where the code runs: the Next server or the Lambda. | Run the script, then restart `npm run dev`. The Lambda reads secrets when it starts, so a new sandbox value reaches it on its next cold start; redeploying the sandbox makes that immediate. |
| `Grading token signature is invalid` | The Next server and the Lambda hold different values. | `node scripts/setup-secrets.mjs --check`, then run the script without `--check`. |
| Practice drill answers show a server error | The drill was generated before the secret was set or rotated, so its content is unsigned. | Generate a new drill. |
| Integration tests fail at sign-in | `.env.test` holds a different password seed from the one the sandbox was seeded with, or the sandbox is not seeded. | Run `npm run sandbox:seed`. |
