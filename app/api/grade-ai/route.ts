/**
 * Retired grading route.
 *
 * Custom AI blocks used to post the question, the criteria and the student's
 * answer here. Because the question and criteria came from the browser, a
 * caller could have its own answer judged against criteria it wrote. Answers
 * are now graded by the submitAnswer Server Action, which reads the question
 * and criteria from the published unit and signs the verdict for the
 * gradeAction Lambda. Nothing in the app calls this route any more, so it
 * only answers 410 Gone and makes no model call. The folder can be deleted.
 */

export async function POST() {
  return Response.json(
    { error: "This grading endpoint was retired. Answers are graded through submitAnswer." },
    { status: 410 },
  );
}
