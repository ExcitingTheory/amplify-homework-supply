export interface BankQuestion {
  id: string;
  createdAt?: string | null;
}

/**
 * Orders an instructor's question bank for the question pickers inside a
 * lesson: questions already linked to this lesson first, then the most
 * recently added. The bank holds every course's questions, so without this
 * the picker opens on whichever subject happened to be stored first, often a
 * different course from the lesson being edited.
 */
export function orderQuestionBank<T extends BankQuestion>(
  questions: readonly T[],
  lessonQuestionIds: Iterable<string> = [],
): T[] {
  const inLesson = new Set(lessonQuestionIds);
  const addedAt = (question: T) => {
    const time = Date.parse(question.createdAt ?? "");
    return Number.isNaN(time) ? 0 : time;
  };
  return questions
    .map((question, index) => ({
      question,
      index,
      rank: inLesson.has(question.id) ? 0 : 1,
      time: addedAt(question),
    }))
    .sort((a, b) => a.rank - b.rank || b.time - a.time || a.index - b.index)
    .map(({ question }) => question);
}
