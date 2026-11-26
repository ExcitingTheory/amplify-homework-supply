# XP Modes and Gamification Privacy Plan

## Goal and scope

Instructors select how students earn XP in each section. Earned badges are
private to the student and teachers of the relevant section. Leaderboards,
including squad rankings, are instructor-only and are not mentioned to students.

This is an implementation plan, not a description of current behavior. No
legacy data migration, backfill, or historical reward preservation is required.
Existing records must not leak through the new privacy boundary. Do not delete
existing data as part of this plan without separate approval.

## Product rules

### XP modes

- Each section has one active mode, set in gamification settings: **Merit** or
  **Usage**. An unset mode defaults to Merit, including existing sections.
- Usage retains existing activity-based award rules, subject to the security
  and section-scoping requirements below.
- Merit rewards verified mastery and improvement, not usage or participation.
- Each student has separate XP totals per section and mode. Only the active
  mode earns new awards; switching modes restores that mode's existing total.
  Do not combine totals between modes or sections.
- Start the new system with empty totals for both modes. Existing logs and
  rollups are not imported, replayed, or treated as new-system awards.

### Merit awards

Use the following rules for a verified, completed attempt on a section
assignment. Accuracy is a percentage from 0 through 100 after the applicable
late-work score policy; reject missing, non-finite, or out-of-range values.
Dropped work earns no XP.

| Result | Mastery XP, once per assignment |
| --- | ---: |
| Below 70% | 0 |
| 70% to less than 80% | 50 |
| 80% to less than 90% | 75 |
| 90% through 100% | 100 |

- Award mastery XP on the first verified attempt meeting a threshold. Later
  attempts do not replace or increase that assignment's mastery award.
- Award a separate **25 XP improvement bonus**, once per assignment, when a
  verified attempt exceeds the highest previous verified attempt for the same
  student, section, and assignment by at least 10 percentage points. The first
  attempt cannot earn this bonus. Improvement and mastery may be awarded
  together if both conditions are met.
- Compare against verified attempts completed before the new attempt, not a
  client-provided prior score. Save the evidence IDs, score, policy version,
  award type, and amount with each award for audit and deduplication.
- Mastery and improvement have distinct idempotency keys scoped to the student,
  section, assignment, award type, and new-system epoch. Simultaneous attempts
  and retries must not award either type twice.
- Only server-verified or teacher-confirmed grades qualify. A student-writable
  `Grade.accuracy`, client-supplied score, or client-supplied XP amount is not
  verification. If a grade cannot be independently verified, keep it pending
  and award no merit XP until a trusted result is available.
- Streaks, easter eggs, speed, submission alone, peer-review participation,
  and other usage events earn no Merit XP. Practice can earn Merit XP only if
  it maps to a section assignment and satisfies the same trusted-evidence and
  per-assignment rules; otherwise it earns none.
- Apply an existing late-work XP penalty to the computed award once, after
  scoring; a score penalty is applied before scoring. Apply section caps and
  any allowed Merit multipliers consistently on the server. Fix rounding and
  cap ordering in the shared policy and test the boundary cases before release.

### Switching modes and rewards

- XP and level are calculated from the active mode's section total. A mode
  switch does not transfer XP to the other mode.
- Preserve badges, cosmetics, and content already unlocked in the new system
  when the mode changes. New XP-based unlocks use the active mode's total.
  Store an explicit durable unlock record rather than inferring prior unlocks
  solely from the current level.
- Keep squad and challenge progress separate by mode. Switching selects the
  corresponding progress; it does not erase, transfer, or combine progress.
  Pause progress for the inactive mode and apply rewards or penalties only to
  the mode in which the challenge was active.
- Existing rank-based badges must not reveal leaderboard existence. Replace
  the rank-based `TOP_OF_CLASS` achievement with a non-ranking mastery
  achievement; retain the badge's visual identity where practical. Proposed
  criterion: verified scores of at least 90% on three distinct assignments in
  the same section. Its name, description, toast, and help text must not refer
  to rank, classmates, or a leaderboard. Update all award paths and tests.
- Other badge criteria remain unchanged unless required by privacy or the
  explicit replacement above.

### Proposed resolutions from the implementation audit

These are recommendations, not yet approved product decisions:

- Process attempts in trusted completion order, holding later attempts until
  earlier attempts are verified or rejected. Define a stable tie-breaker and
  an instructor-visible resolution for attempts that remain pending.
- Capture the section's active mode at trusted completion time. An attempt
  completed in Merit mode may award that mode after verification, even if the
  section has since switched modes. Delayed awards must update only their
  recorded mode's total and challenge progress.
- A one-time award reduced or eliminated by a cap consumes its eligibility;
  retries do not defer it to another day. Record the uncapped amount, applied
  cap, and actual award, including a zero award, for idempotent auditing.
- Retire the leaderboard-checking `SKINNER_BOX_RESIDENT` anti-badge, including
  its learner-facing description, trigger, debuff, and redemption flow.
- On rollback, disable XP processing if necessary, but retain badge and
  leaderboard privacy protections for both old and new records.

## Current implementation and risks

- [Section gamification settings](../app/[locale]/section/[id]/settings/gamification/page.tsx)
  provide feature controls. The [XP tuner](../src/components/Gamification/XPTunerDialog.tsx)
  reads and writes `Section.xpConfig`; preserve unrelated settings.
- [XP calculation](../src/utils/xpCalculation.ts), [server actions](../app/actions/gamification.ts),
  the [server engine](../app/actions/gamification-engine.ts), and the
  [gamification Lambda](../amplify/functions/gamification/handler.ts) all
  participate in awarding or processing XP. Client and Lambda paths must not
  diverge or bypass the policy.
- [Grade](../amplify/data/resource.ts) is owner-writable, including accuracy.
  [Workbook completion](../src/context/unitContext.jsx) supplies the score to
  an action, and [practice](../src/components/PracticeDrill/usePracticeDrill.ts)
  writes grade accuracy from client state. Neither is sufficient on its own as
  trusted merit evidence.
- [StudentProfile and SectionProgress](../amplify/data/resource.ts) both embed
  earned badges and XP-related fields and allow authenticated reads.
  `StudentXPLog` also allows authenticated reads and owner writes. Removing
  visible UI does not protect these data paths.
- The [XP stream](../amplify/functions/leaderboardStream/handler.ts) updates
  both profile and section progress, with downstream badge, challenge, and
  reward effects. Some profile helpers look up by student without section.
- The [leaderboard page](../app/[locale]/leaderboard/page.tsx) loads profiles
  without section scoping. The live page subscribes to profiles. Leaderboard
  links, squad rankings, rank toasts, hints, and badge descriptions also appear
  in learner-facing surfaces.

### Grading verification findings

Source inspection found six graded workbook block types in
[UnitContext](../src/context/unitContext.jsx). None currently provides an
independently trustworthy **assignment-level** score suitable for Merit XP.
Some have server-side grading, but that alone does not bind a trusted result
to the student's assignment and attempt. These findings are source-based; live
grading behavior has not been tested.

| Block type | Current path | Work needed for trusted evidence |
| --- | --- | --- |
| Quiz | [Client calculates accuracy](../src/components/Editor3/components/QuizComponent.jsx). | Score submitted choices against the authoritative quiz on the server; verify identity, attempt, and content version. |
| Meaning association | [Client scores matches and attempts](../src/components/MeaningAssociationExercise/Hard.jsx). | Capture trustworthy match attempts and recompute against authoritative word data on the server. |
| Vocabulary answer | [Server grading functions exist](../app/actions/grading.ts), but receive expected content as arguments. | Load expected content from an authoritative source and bind the result to the student, assignment, attempt, and answer. |
| Custom answer | [Client calls a server grader](../src/components/Editor3/nodes/CustomAnswerNode/CustomAnswerComponent.jsx). | Bind grading to authoritative question content and persist a trusted result; otherwise require teacher confirmation. |
| Custom AI | [Authenticated endpoint](../app/api/grade-ai/route.ts) accepts question and criteria from the request and returns a result. | Load the authoritative question and criteria server-side and persist a trusted result. Decide which AI outputs are acceptable for automatic merit awards. |
| Call-and-response | [Transcription is requested server-side, then scoring occurs in the client](../src/components/Editor3/components/CallResponsePlayer.tsx). | Verify the recording and authoritative expected response, then score and persist the result server-side; handle graded nested slides too. |

[GradeResponse](../amplify/data/resource.ts) is useful for teacher review, but
its [save handler](../amplify/functions/section/handler.ts) accepts the
student-supplied verdict and score. Neither it nor a saved `Grade.accuracy`
is itself a trusted grading attestation.

**Recommended delivery order:** first implement server-verified quizzes. Add
trusted support for other block types incrementally. Until every graded block
in an assignment has trusted evidence, require a section teacher to confirm
the assignment result; otherwise keep Merit XP pending. Define the teacher
review workflow and how failures or missing responses are surfaced before
enabling this behavior.

## Implementation

### 1. Trusted grading and XP authority

1. Establish an authoritative server-side grading or instructor-confirmation
   path. Bind each verified result to the student, section, assignment, attempt,
   score, and verification revision. An instructor confirmation must be
   authorized for that exact section. Do not mark an owner-writable field as
   verified merely because it was saved.
2. Process verified results in a trusted service. Expose a single policy for
   classifying XP sources and calculating amounts; route both server actions
   and Lambda-triggered awards through it. Block direct untrusted XP writes,
   arbitrary override amounts, forged student or section IDs, and calls that
   bypass the active mode.
3. Use conditional, atomic award creation for the idempotency keys above, not
   a read-then-create check. Persist the mode and policy version at event time
   so delayed processing or a later switch cannot change the event's meaning.
4. Define a correction workflow for a teacher changing a verified grade after
   an award: retain the original audit record and apply an authorized,
   idempotent adjustment rather than rewriting the original event. Its effect
   must be explicit to the instructor and must not silently revoke unlocks.
5. Classify every existing award source, including streaks, challenges, badges,
   skills, peer review, and easter eggs. In Merit mode, deny any XP path that
   cannot establish the qualifying evidence above. Preserve non-XP feature
   behavior where it does not violate privacy.

### 2. Mode settings, storage, and consumers

1. Add a localized Merit/Usage selector to section gamification settings, with
   Merit as the default. Only a teacher authorized for that section may change
   it. Explain that each mode has its own total.
2. Store mode-tagged XP events and student/section/mode aggregates. Use an
   explicit new-system epoch or equivalent server-controlled boundary so old
   logs and stream retries cannot enter new totals. Scope award queries, caps,
   deduplication, and level calculations by section, mode, and epoch.
3. Update [the XP stream](../amplify/functions/leaderboardStream/handler.ts),
   profile/section-progress writers, rebuilds, subscriptions, and displays to
   use the new aggregates. Ensure redelivery and concurrent updates are
   idempotent, including downstream squad and challenge updates.
4. Update XP-dependent content locks, badges, unlocks, cosmetic selectors,
   challenges, and projections to follow the switching rules. If a feature
   cannot resolve a section and mode, do not guess or silently use global XP;
   surface a useful error or omit that XP-dependent action.
5. Define how simultaneous section settings changes and in-flight attempts
   are ordered. Do not select an award's mode from the current section setting
   during delayed stream processing. The proposed completion-time rule above
   requires confirmation before implementation.

### 3. Badge privacy

1. Inventory earned-badge copies and consumers in both `StudentProfile` and
   `SectionProgress`, as well as events, subscriptions, exports, notifications,
   and caches. Keep badge definitions distinct from private earned records.
2. Enforce data access for the exact student and section: the student can read
   their own badges, and an instructor can read badges only for a section they
   teach. A role alone, a shared section with the student elsewhere, or a
   client-provided section ID is insufficient.
3. Reuse the repository's section membership and instructor-group mechanisms,
   checking the applicable trusted membership source and revocation behavior.
   Fail closed on missing membership or lookup errors. Do not introduce global
   admin or moderator read exceptions without explicit approval.
4. Remove or protect embedded badge fields on every broadly readable model;
   ensure alternate APIs, direct model access, list queries, subscriptions,
   caches, and legacy records cannot bypass the same policy.
5. Preserve own-badge views. A teacher sees only badges attributable to the
   selected section. Remove another student's badges from public profile views
   regardless of profile visibility preferences.

### 4. Instructor-only leaderboards

1. Check the authenticated instructor and their authorization for the exact
   section on the server before fetching leaderboard data. Require the same
   checks for individual, fastest-completion, and squad rankings, rebuild
   operations, alternate APIs, and subscriptions. Return a generic unauthorized
   response without leaderboard content to students.
2. Scope all leaderboard queries and live updates to authorized sections.
   Protect raw model fields and aggregate data sufficiently that students
   cannot reconstruct rankings through direct requests or subscriptions.
3. Remove learner-visible leaderboard links, squad ranking components, rank
   toasts, hints, onboarding copy, accessibility labels, and badge text.
   Preserve non-ranking squad functionality where possible.
4. Replace rank-based `TOP_OF_CLASS` awarding and wording with the non-ranking
   mastery achievement described above, including toast and registry metadata.
   Resolve the proposed retirement of the leaderboard-checking anti-badge and
   ensure its trigger, learner-facing text, and redemption path cannot reveal
   the leaderboard.

### 5. Rollout without legacy migration

1. Deploy the new policy and data boundary with an explicit activation epoch.
   Old records remain untouched but are excluded from new XP and reward state;
   do not replay old events. Protect old earned-badge and ranking data from
   unauthorized access even though it is not migrated.
2. Coordinate activation with live writers and streams so old-format events
   cannot be interpreted as new awards. Roll back by disabling the new path
   without deleting either old or newly created records. Privacy enforcement
   for both old and new data must remain active during rollback.
3. Obtain explicit permission before schema changes or deployment. Validate the
   authorization and stream behavior in a test environment before activation.

## Acceptance and validation

- An instructor can change a section's mode; unset resolves to Merit. A student
  can have different, independently restored totals in both modes and in
  different sections.
- Verify mastery boundaries at 69.99%, 70%, 80%, 90%, and 100%; invalid and
  unverified scores earn nothing. Verify the 10-point improvement boundary,
  first-attempt behavior, both awards on one attempt, and per-assignment limits.
- Attempts to forge scores, XP amounts, identity, assignment, or section fail.
  Conditional writes and stream redelivery do not double-award, including
  concurrent attempts and a mode switch during processing.
- Verify that server-graded results are bound to authoritative questions,
  responses, attempts, and section membership; client-supplied verdicts and
  grading criteria alone never establish Merit eligibility. If the recommended
  fallback is approved, mixed and unsupported assignments remain pending until
  teacher-confirmed.
- After the audit recommendations are approved, test out-of-order verification,
  pending or rejected attempts, delayed awards after a mode switch, and
  zero/partial capped awards with retries.
- Mode changes preserve newly earned badges, cosmetics, and unlocked content;
  mode-specific challenge and squad progress neither transfers nor disappears.
- Test own student, another student, teacher of the section, teacher of another
  section, and revoked teacher against reads, lists, subscriptions, mutations,
  actions, cache behavior, and both current and old badge data.
- Students see no leaderboard references or rankings and cannot obtain
  leaderboard data directly. An instructor sees only authorized section data.
  The replacement badge and its toast contain no rank or leaderboard wording.
- New totals start empty, legacy events do not populate them, and rollback
  leaves records intact and preserves privacy. No migration or destructive
  cleanup is required.
- Add focused XP policy and concurrency tests, authorization integration tests
  for all relevant data boundaries, and role-based UI/end-to-end tests. Run
  targeted tests and the affected type checks before any deployment.

## Remaining design confirmation

- Confirm the proposed replacement badge criterion: 90% on three distinct
  verified assignments in the section.
- Confirm the proposed attempt-ordering, completion-time mode, cap eligibility,
  anti-badge retirement, and teacher-confirmation fallback rules above.
- Decide which server grading outputs, including AI assessments, qualify as
  trusted evidence, and specify the teacher confirmation workflow.
- Finalize rounding, cap ordering, and the details of grade corrections before
  implementation; these affect award amounts and cannot be left to individual
  call sites.
