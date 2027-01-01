# Mobile readiness audit

Date: 2026-12-28

**Verdict: issues found; the live application is not yet mobile-ready.**

## Scope and method

Audited `https://demo.homework.supply` with the public seeded learner,
instructor, and admin sign-in flows. Chromium viewport widths were 320, 375,
and 430 pixels, each in light and dark mode, at 800 pixels high.

The crawl covered common static pages, instructor pages, all eleven admin
pages, and reachable seeded section, squad, unit, workbook, and workbook-review
pages. It measured document overflow, sticky-header height, visible controls,
initial background transitions, and browser errors. Screenshots and raw
measurements were saved with the session audit artifacts.

| Role | Route visits | Width/theme samples | Visits with document overflow |
| --- | ---: | ---: | ---: |
| Learner | 21 | 126 | 4 |
| Instructor | 26 | 156 | 4 |
| Admin | 36 | 216 | 9 |
| Total | 83 | 498 | 17 |

These are role-route visits, not 83 unique routes. A successful navigation
does not mean that every interaction on the page works.

## Findings

| Priority | Area | Observed behavior | Recommended action |
| --- | --- | --- | --- |
| High | Graded workbook | Persistent 320px Answers/History gutter squeezes the workbook to approximately 48px. Document overflow is about 130px at 320px, 75px at 375px, and 20px at 430px. Selecting an existing completed attempt and opening History reproduces this. | Use mobile slide-in panels and preserve the desktop sidebar. |
| High | Learner workbook header | Sticky header is approximately 147px tall. Search and status/actions take separate rows; secondary actions require horizontal scrolling. | Two compact rows, on-demand search, compact status, and an overflow action panel. |
| High | Section detail | One learner section produced approximately 1822px of document overflow at 320px and 1718px at 430px. Other section views did not reproduce this. | Inspect the populated section content and constrain wide children; do not mask it with body overflow clipping. |
| High | Squad detail | One instructor/admin squad produced 170px overflow at 320px, 115px at 375px, and 60px at 430px. Instructor squad views also emitted Lexical runtime error #38. | Diagnose the editor error and constrain the populated squad layout. |
| High | Admin moderation | Document overflow of 183px at 320px, 128px at 375px, and 73px at 430px. | Make filters and content responsive; contain any intentionally wide tables within their own scroll region. |
| Medium | Instructor editor | Sticky headers measured approximately 180px; font-size controls were below the 24px target-size screening threshold. | Audit the editing toolbar separately and compact its mobile action groups. |
| Medium | Answer submission | Live workbook Submit controls measured approximately 87px wide, unnecessarily competing with answer space. | Compact icon control with the same localized accessible name and a 44px touch target. |
| Medium | Other page overflow | At 320px: sections 6px, squads 10-12px, recycle bin 4px, admin archives 10px, admin drills/review rooms 4px. Admin analytics overflowed by 110px at 320px and 55px at 375px. | Correct the owning spacing, filters, or minimum widths. |
| Medium | Small controls | Squad links, notification links, and editor font controls appeared below the 24px screening threshold. | Check spacing exceptions and enlarge interactive hit areas where needed. |
| Investigate | Dark-mode first paint | Fresh dark-mode sign-in had a transparent body until about 550ms. Four authenticated routes had transparent html/body before the body acquired its dark background; sampled first frames already had the dark scheme. | Trace the reported white flash with slower loading and browser-specific evidence. Set the initial canvas/background before hydration if confirmed; do not claim a captured white frame from these measurements. |

## Runtime health

The crawl observed 390 console error events and 138 warnings across all visits.
Counts include repeated resource failures and are not counts of distinct bugs.

- Learner views repeatedly logged HTTP 403 and unauthorized subscription fields
  (`Section.gradeOverrides`, `Assignment.gradeSummary`, and homework rooms).
- Instructor views logged repeated HTTP 413 resources and some HTTP 404 resources.
- Admin views logged HTTP 404 resources and editor save-denied messages.
- Instructor squad views emitted a Lexical page error.
- Some chat subscription warnings repeated.

Do not attribute every resource error to the page's primary operation without
checking the failing request. Production backend, collaboration, and Next.js
server logs were not available to cross-reference, so backend health is
**unverified**, not passing. A later unauthenticated request to the demo
landing page returned HTTP 200; it does not verify the deployed revision,
authenticated routes, backend errors, or collaboration health.

## Implemented on `fix/mobile-readiness`

These changes are in the dedicated worktree, not deployed:

- Workbook toolbar: hide the mobile description row; keep one compact action
  row beneath the title; open search on demand and place collaboration
  in the action popover. Desktop layout remains available. Review is linked
  from the workbook's vertical tab bar when previous grades exist.
- Shared answer response panel: mobile Submit is an icon control retaining the
  localized accessible name, disabled state, and submission callback.
- Graded workbook: mobile Answers/History slide in from the right, switch tabs,
  and close with the close button, Escape, or backdrop. Desktop keeps its
  resizable gutter. Attempt chips wrap on small screens.
- Mobile light/dark component stories and focused regression tests.

### Verification

- Isolated-worktree unit tests: 10 passed across toolbar, response panel, and
  graded-workbook tests.
- Final browser Storybook tests: 16 passed across toolbar, response-panel, and
  graded-viewer stories, including the story-only modal-provider adjustment.
- The full workbook review-rail story passed its browser interaction check.
  At 320/375/430/1280px, the review link and existing tabs remained visible,
  with no document overflow in the story fixture.
- Source-component lint and whitespace checks passed.
- The source typecheck completed successfully for the earlier component edits;
  the final isolated-worktree typecheck produced no output after several
  minutes and was stopped. Final typecheck validation remains outstanding.
- Direct browser measurements of the updated components:
  - Toolbar: 92px header at 320/375/430px, no document overflow, no permanent
    mobile search field; search remained accessible.
  - Graded workbook: zero overflow at 320/375/430px and workbook widths
    318/373/428px in the component preview. History opened; Escape closed the
    drawer and restored focus to its launcher.
  - Submit: 44x44px at 320/375/430px with accessible name "Submit"; desktop
    retained its labeled button.
  - Desktop graded view at 1280px retained Answers/History tabs and no mobile
    launch buttons.

Storybook's global modal defaults disable portals. The mobile review/toolbar
stories override that default to match production; otherwise the modal can
become hidden from accessibility queries along with the Storybook root.

### Local production recheck

The local standalone production build was checked at 320, 375, and 430px using
separate learner, instructor, and admin sessions. Its static and public assets
were staged before starting the server with `HOSTNAME=localhost`; a mismatched
hostname caused local rewrite loops. The server used HTTP on port 3001.

- The focused mobile Playwright matrix passed 16 of 21 checks. At 320px, the
  sections page measured 326px wide for both learner and instructor sessions.
- The notification control could not be tapped at any tested width because
  the first-run checklist intercepted pointer events.
- Profile, settings, German settings, rotation, and the sampled admin routes
  passed their checks. These do not replace populated workbook, section-detail,
  squad-detail, real-device, or deployed-production verification.
- The production build's pruning step removed local development dependencies,
  including the esbuild platform binary. Restore the user-managed dependencies
  before running unit tests or rebuilding.
- The collaboration-history seed's Yjs premature-access warnings were traced to
  `@lexical/yjs` 0.39.0. Updating the coordinated Lexical packages to 0.44.0
  removes them; focused in-memory seed tests now assert the warning stays
  absent for both the Japanese verbs and numbers lessons and verify their
  generated checkpoints. The sandbox `tsx` loader also loaded separate ESM and
  CommonJS Yjs instances; a shared root-scope entry point resolves that local
  duplicate-import warning. A regression test exercises the real loader, and
  ESM seed and collaboration Lambda bundles each contain one Yjs entry point.
  The separate `FileMetadataNode` HTML-import warning remains. The sandbox
  seed itself was not rerun, so the end-to-end result is still unverified.
- The shared mobile login helper still needs explicit identity verification
  before it can safely reuse an already authenticated session.

### Later local production recheck

The isolated HTTPS production build passed 54 mobile Playwright checks at
320, 375, and 430px. These cover the sampled populated section and squad
pages, instructor grade detail, section settings and student profiles,
workbook review, admin lists, notifications, and the 44px font controls.
The grade-detail check also passed at desktop width. Subsequent three-width
checks passed for the seeded drill library and configuration dialog, the
learner's own profile, admin access to that profile, and denial of a
different user's profile to the learner. The seeded in-progress drill has no
saved blocks; resuming it previously retried indefinitely. It now shows an
error instead, verified at all three widths.

- Sections and squad-list overflow and the checklist's drawer stacking were
  corrected. The tested squad pages emitted no matching Lexical #38 page
  error; this does not establish the original error's cause or cover every
  squad-leader editor state.
- The instructor editor's title and description share a row on mobile. Its
  fixed header is at most 160px at the three tested widths, versus 184px
  measured at 320px before this change. Desktop retains separate rows; font
  increment and decrement work on desktop and on mobile touch screens.
- The instructor grade page now loads paginated attempts with exact owner
  verification. Its previous equality filter compared a returned username
  against the stored `sub::username` value. The section grade-review drawer
  likewise resolves attempts by exact returned owner without fetching other
  students' submission contents. Five focused grade tests passed; the drawer
  also loaded a seeded grade in the local production build with its reviewed
  timestamp substituted to prevent a write.
- The shared mobile login helper now requires a fresh login for this matrix;
  it does not independently verify group claims.
- Settings in German, Spanish, French, Japanese, and Chinese had no document
  overflow at normal and 200% root text size in Chromium at all three mobile
  widths. The profile settings accordion and form also passed a keyboard
  interaction check. The mobile navigation opened and closed with an emulated
  200% pinch scale; these are not physical-device or desktop-browser zoom
  verification.
- A read-only local production check substituted a representative quiz into
  the response for an existing incomplete drill. The active drill rendered
  without document overflow at desktop and all three mobile widths. This
  verifies the rendered state with a fixture, not a fully populated persisted
  drill, answer submission, or server-side grading.
- The review route now loads the room owner's exact grade and unit rather than
  relying on an unscoped provider or selecting another attempt. The owner
  workbook and chat stack on narrow screens. Local production checks at
  desktop and 320/375/430px verified the room's grade ID, seeded workbook
  content, and layout while blocking unexpected GraphQL mutations. The owner
  view reports grade and unit loading failures instead of waiting indefinitely;
  focused tests cover missing and unauthorized attempts. The owner workbook
  remains interactive; a non-editable editor is not a display-only
  exercise. Quiz, matching, vocabulary answer, custom AI, custom-answer, and
  call-and-response blocks honor display-only context. The answer blocks and
  call-and-response do not mount answer or recording workflows; prompt audio
  remains playable. Call-and-response omits answer cues and restores nested
  graded-slide data. Focused unit and Storybook tests cover these paths.
  The peer route still needs a display-only viewer; loading a peer's grade must
  not enable answer writes. Peer access remains unverified.
- The learner-facing room creation action writes a room and records invitees,
  but does not perform the peer-group setup and grade update of the dedicated
  backend creation mutation. The invited learner received partial room data
  with authorization errors for room fields; the route now reports an error
  rather than displaying an in-progress state. This was verified against the
  invited learner in local production. A peer-authorized fixture is still needed
  to verify the reviewer experience. Creating one via the backend mutation
  updates the grade's review metadata and creates a Cognito group.
- The review page now connects the chat typing callback to room presence;
  a focused route test verifies that typing publishes the indicator.
- The instructor grade page now loads published workbook content and supplies
  the existing dictionary context. A seeded AI-graded workbook displayed its
  question and saved answer without answer controls or document overflow at
  desktop and 320/375/430px in the local production build; the check blocked
  GraphQL mutations. At the three mobile widths, the same review also had no
  document overflow with 200% root text size in German, Spanish, French,
  Japanese, and Chinese; this is not browser zoom or physical-device testing.
  Missing published content is reported as an error.
- The admin drill list's search and status filter were exercised at
  320/375/430px against seeded data. Keyboard selection, the filter popup's
  viewport bounds, empty and restored results, and 200% root text size passed;
  the checks blocked GraphQL mutations.
- `GradeResponse` permits direct reads by the owner, admins, and section
  instructors, but not peers. The local peer-review contract below provides
  scoped backend reads instead.
- The initial HTML now sets the canvas background in the head, using the saved
  light/dark mode or the current system preference. System mode is stored
  unresolved so a later device preference change is reflected on the next
  load. Local production Chromium checks cover the initial head before scripts,
  MUI initialization, and hydration at desktop and 320/375/430px. Older cookies
  contain only a resolved color, so system-mode users migrate to the new value
  after hydration; their first load after this change can still use a stale color.
- On the deployed demo, the earlier pre-hydration check failed at desktop and
  320/375/430px: both computed backgrounds were transparent with application
  scripts blocked. The captured 320px frame was black, not white. The local
  fix is not deployed; the original flash and physical browsers remain unverified.
- The isolated Next production build and the app and source TypeScript
  projects passed. The build skips lint and type checking; those checks were
  run separately. Seven squad-editor Storybook tests passed after including
  Lexical's Prism package in browser-test dependency optimization.
- The squad editor now loads legacy plain-text descriptions without treating
  initialization as an edit. It no longer autosaves on mount; text-only
  saves preserve the existing crest, and undo restores the original crest.
  Five focused initialization and autosave tests, four squad-editor
  Storybook tests, and the gamification typecheck passed. A later isolated
  production build including these changes also passed. The leader editor
  loaded without sending a profile update on mount at desktop width and
  320/375/430px; the test blocks such updates to protect seeded data.
  Earlier visits before the mount-autosave fix may have changed the seeded
  leader squad's profile or crest, so its original state is not guaranteed.
- The squad editor receives no saved editable crest configuration from the
  squad record. Its editor therefore starts from a default configuration,
  even though it now displays and preserves the existing rendered crest
  until the user saves an intentional crest edit. Restoring editable crest
  configuration across sessions remains unverified and requires a persisted
  configuration contract.
- A read-only grade-review check revealed that opening an instructor section
  could issue `updateSection` for `curveSettings` without a user edit.
  Section curve, grade-aggregation, and grade-override autosaves now compare
  their local values with the last received server values. Focused checks
  block section writes and verify both that opening the gradebook causes no
  unsolicited update and that editing each setting schedules an update; they
  do not verify persistence because those writes are deliberately blocked.
  All 16 checks passed at desktop and 320/375/430px.
  Earlier instructor section visits were not protected by that guard and may
  have written section settings.

### Local peer-review authorization work

The local schema adds a backend-managed reviewer-ID list on each grade. Room
creation and code joining now link reviewer subject IDs to the exact grade;
the peer response read verifies both room and grade membership before reading
answers. The review route uses that scoped result to render the display-only
graded workbook. The owner continues to use the interactive workbook.
Peer collaboration tickets now require both the room invitation and the
linked grade's reviewer list. Changes to reviewer access or the linked room
trigger collaboration-session rechecks. Thirty-eight focused collaboration,
revocation, and server-action tests passed, as did their backend typecheck.
Existing rooms without a linked reviewer list fail closed for peers; they
need an authorized migration or a newly created room after deployment.
Random assignment now reads all grade and room pages and aborts on a failed
lookup instead of creating rooms from incomplete results.
Eighty-three focused authorization, route, action, viewer, and display-only
unit tests passed; the section handler also bundled and its focused backend
typecheck passed.
The review AI operations now check the same linked membership; only the owner
may close a room, and a failed close is shown instead of closing the local
chat. The shared AI prompt no longer includes the student's private learning
memory. Thirteen focused AI authorization and handler tests passed, and both
handlers passed a focused backend typecheck and bundling. These AI checks also
require deployment and live verification.

Peer file access now uses an owner-only identity-pool mutation. It verifies
the AppSync IAM identity-pool and user-pool provider context against the
grade owner, then stores a protected binding; the client-supplied identity ID
is not trusted. New submission uploads attempt this binding automatically,
and opening the owner's review room retries it for older grades. For every
peer URL request the backend checks room and grade membership, the owner
binding, and exact saved response references, then signs allowed private keys
for five minutes. Room, grade, and candidate response checks use strongly
consistent point reads; the room and grade are rechecked before signing.
Previously issued URLs remain usable until they expire.
Legacy grades whose owner cannot be matched to a user-pool subject, or whose
owner has not established a binding, fail closed. Reviewers who opened a room
before its owner established the binding may need to reload.

These changes are not deployed or validated against a disposable live room.
In particular, identity-pool IAM context, table permissions, owner binding,
private audio and photos, and revocation need live verification after an
authorized deployment. The focused peer suite passed 113 tests; schema
transformation, the backend helper typecheck, and the section handler bundle
also passed.
The earlier observations above describe the pre-change local build, not a
verification of this new contract.
The full app typecheck and a narrower UI typecheck did not finish and were
stopped; this revision's UI typecheck is still outstanding. The configured
ESLint check passed for the two viewer files; the other selected app and
backend files were ignored by the repository's ESLint configuration.

## Remaining acceptance checks

- Deploy the mobile fixes and repeat the actual populated workbook checks.
- Verify the original squad editor runtime failure. The section grade review
  drawer was also checked with seeded data while substituting a reviewed
  timestamp to avoid a write; verify marking an unreviewed grade using an
  isolated or otherwise authorized grade.
- Verify the first-paint fix on the deployed app and physical devices; the
  originally reported white frame has not been reproduced.
- Audit remaining dynamic route states, including a persisted active drill
  with answer submission. Fix and verify the active review route's unit/grade
  loading and mobile layout using an authorized peer. The seeded drill
  sessions lack generated blocks.
- Test menus, filters, dialogs, keyboard navigation, and forms beyond the
  sampled review/toolbar interactions.
- Test real iOS Safari and Android Chrome, touch input, onscreen keyboard,
  rotation, microphone permissions, drawing, and offline synchronization.
- Extend enlarged-text and zoom checks beyond settings and navigation,
  including actual browser zoom and long localized content.
- Verify production server-side errors and collaboration health.
- Rerun the sandbox seed to confirm the Yjs warning is absent end to end.

Recordings remain paused until the relevant learner mobile blockers have been
fixed and verified on the deployed app.
