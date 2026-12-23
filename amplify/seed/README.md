# Amplify Sandbox Seeding

Official Amplify Gen 2 approach to create test users and seed data.

## Quick Start

```bash
# 1. Make the private password seed (never commit or print it). This also
#    makes the grading signing secret; see docs/SECRETS_SETUP.md.
node scripts/setup-secrets.mjs
# The seed derives a different password per user.

# 2. Start sandbox
npx ampx sandbox

# 3. Seed the database (in a separate terminal while sandbox is running)
npx ampx sandbox seed
```

The Thoth tarot deck (the PDF-extraction benchmark) is not seeded by default.
To include it, replaying the saved analysis:

```bash
npm run sandbox:seed:thoth
```

This loads the usual `.env.test` settings with `SEED_THOTH_MODE=snapshot`.
`npm run sandbox:seed:no-thoth` sets `SEED_THOTH_MODE=off` explicitly, which is
now the same as the default. Either way the seed wipes the target backend's data
first, so previously seeded Thoth records are removed rather than preserved.
The collaboration backend must be deployed first so its environment and bucket
outputs are available to the seed script.

## What Gets Created

The seed script ([seed.ts](./seed.ts)) creates:

### **Test Users** (via `@aws-amplify/seed`)
- `admin@example.com` → Admins group
- `instructor1@example.com` → Instructors group
- `instructor2@example.com` → Instructors group
- `student1@example.com` → Learners group
- `student2@example.com` → Learners group
- `student3@example.com` → Learners group
- `student4@example.com` → Learners group

Each user receives a unique password derived from the private
`TEST_USER_PASSWORD_SEED`; individual passwords are never logged or displayed.

### **Sample Data**
- **5 vocabulary words** (Japanese + Biology terms)
- **3 practice questions** (with choices and answers)
- **5 published units** (Japanese Greetings, Photosynthesis, Advanced Japanese Verbs, AI Biology Exercise, and Japanese Numbers, which is left unassigned)
- **5 initial MQTT/Yjs histories**, one per unit
- **2 class sections** (JPN101-P1, BIO101-P3)
- **4 assignments**; see [Homework dates](#homework-dates)
- **9 grade submissions** across four students, including three attempts by student2
- **3 file metadata records** (audio, images, protected files)
- **2 documents** (PDFs for analysis testing)
- **1 parsed content** (extracted vocabulary/questions)
- **User settings** (preferences for test users)
- **Student answers** (`GradeResponse` items, one per question) with real
  recordings and handwriting; see [Student answers](#student-answers)

### Homework dates

Homework follows the app's rule: it is due by its due date and opens as soon as
it is assigned, unless it has an opening date. All times are Pacific.

| Unit | Class | Opens | Due (11:59 PM) |
| --- | --- | --- | --- |
| Japanese Greetings | Japanese 101 | when assigned | in 7 days |
| Advanced Japanese Verbs | Japanese 101 | in 7 days, 8:00 AM | in 14 days |
| Photosynthesis | Biology 101 | when assigned | in 7 days |
| AI Biology Exercise | Biology 101 | when assigned | in 14 days |

Thoth homework is self-paced and has no due date. Dates come from
[`seedDates.ts`](./seedDates.ts).

### Section metadata and defaults

The Japanese and Biology sections include fictional school names and addresses,
campuses, buildings, rooms, and recurring meeting times in `America/Los_Angeles`.
When Thoth seeding is enabled, its section demonstrates a location without a
building or room. Term dates are calculated from the UTC seed date: the current
six-month semester for Japanese, four-month trimester for Biology, and
three-month quarter for Thoth. A term is stretched when the seed runs near its
start or end, so seeded answers and due dates always fall while the class runs.

Japanese inherits the platform's outside-date work policy. Biology allows
outside-date work but flags it for instructor review; Thoth explicitly accepts
it. Platform settings default to accepting outside-date work and provide the
demo school, main campus, and learning center as location defaults, leaving the
room unset.

The student1 profile's check-in context is serialized for AppSync's `AWSJSON`
input. Its creation and skill-progress update are checked before reporting
success; failures print the GraphQL errors and stop the seed.

## Integration Tests

### Thoth extraction captures

Live Thoth output is saved to `test/fixtures/thoth/runs/` **before** scoring.
Each run gets its own timestamped file, including runs that fail the extraction
gate. These files retain the six parsed-content lists for local mocks and
rescoring; they are not validated snapshots.

With `SEED_THOTH_MODE` unset Thoth is skipped. `SEED_THOTH_MODE=snapshot` replays
`test/fixtures/thoth/parsed-content.snapshot.json` when present, otherwise the
latest capture whose source SHA-256 matches the PDF. Replayed captures still go
through the quality gate. Set `SEED_THOTH_MODE=live` to pay for fresh analysis.
`SEED_THOTH_ALLOW_PARTIAL=1` allows a capture that fails the gate to seed records,
but does not promote it to a validated snapshot.

The seed sets the platform LLM-extraction default to NLP-only, then gives the
original PDF owner an explicit LLM override so the existing Thoth benchmark
continues to exercise the LLM path. It also seeds
`test/fixtures/thoth/nlp-extraction-exercise.json` as a second document owned by
an account with an explicit NLP-only override. The report is written to
`test/integration/thoth/nlp-extraction-report.json`. Snapshot mode replays the
NLP exercise's cached analysis when available; the first run performs the
exercise live and saves a snapshot after its deterministic fact, vocabulary,
definition, and page-coverage gate passes. Use `SEED_THOTH_MODE=live` to rerun
both paths.

Do not run the seed just to rescore or recover an extraction: it wipes sandbox
data before seeding. Import a captured run into the scorer or mock instead.

To discard cached analysis, delete only the captured JSON files in
`test/fixtures/thoth/runs/` and `test/fixtures/thoth/parsed-content.snapshot.json`
if present. Update any mocks importing those files. Preserve the source PDF,
raw extracted text, and ground truth. With no capture or validated snapshot,
the default mode performs fresh analysis; failed quality gates still preserve
the new output for diagnosis.

After seeding, run integration tests:

```bash
# Configure the same private seed for local test tooling without committing it.
export TEST_USER_PASSWORD_SEED='your-private-random-seed'

# Run tests
npm run test:integration
```

## Resetting Data

```bash
# Clear all data and reseed
npx ampx sandbox delete
npx ampx sandbox
npx ampx sandbox seed
```

## Documentation

- [Amplify Seed Documentation](https://docs.amplify.aws/react/deploy-and-host/sandbox-environments/seed/)
- [@aws-amplify/seed API](https://www.npmjs.com/package/@aws-amplify/seed)

## Student answers

The seed writes `GradeResponse` items (typed answers, recordings, drawings and
their verdicts) the same way the answer components do, using
[`studentResponses.ts`](./studentResponses.ts). Each student's recordings are
uploaded to their private `user-submissions` folder while signed in as them,
and every seeded grade records the student's `identityId`, so instructors can
open the recordings through `getStudentSubmissionUrls`.

| Student | Unit | What they did |
| --- | --- | --- |
| student1 | Japanese Greetings | Word recall all correct: typed こんにちは, drew ありがとう in the correct stroke order, said さようなら |
| student1 | AI Biology Exercise | Typed "Glucose and oxygen"; the first recording failed to transcribe, the second (a full spoken answer) was graded |
| student2 | Japanese Greetings (attempt 1) | Typed こんにちわ (misspelled), drew ありがとう in the wrong stroke order, said the casual さよなら (flagged for review) |
| student4 | Japanese Greetings | Typed ありがと (misspelled) and a silent recording (empty transcript, flagged for review) |

The Japanese unit has a word-recall block (`answer`, text, audio and writing)
for these answers. The seeded blocks persist their response IDs
(`vocab-recall-1`, `custom-ai-1`), matching the keys in the seeded grades and
responses.
Assets and how to regenerate them:
[`test/mocks/student-responses`](../../test/mocks/student-responses/README.md).
