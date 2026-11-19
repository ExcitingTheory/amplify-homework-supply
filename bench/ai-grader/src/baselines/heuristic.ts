/**
 * Verbatim copy of the offline heuristic in src/offline/OfflineChatEngine.ts
 * (gradeAnswerHeuristic and helpers) at commit af91325, used as a baseline.
 */
export interface GradeResult {
  score: number;
  feedback: string;
  accurate: boolean;
  gradedOffline: true;
}

function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^\w\s]/g, "")
    .trim();
}

function extractKeywords(text: string): string[] {
  const stopWords = new Set([
    "the",
    "a",
    "an",
    "is",
    "are",
    "was",
    "were",
    "be",
    "been",
    "being",
    "have",
    "has",
    "had",
    "do",
    "does",
    "did",
    "will",
    "would",
    "could",
    "should",
    "may",
    "might",
    "can",
    "shall",
    "to",
    "of",
    "in",
    "for",
    "on",
    "with",
    "at",
    "by",
    "from",
    "as",
    "into",
    "through",
    "during",
    "before",
    "after",
    "above",
    "below",
    "between",
    "out",
    "off",
    "over",
    "under",
    "again",
    "further",
    "then",
    "once",
    "and",
    "but",
    "or",
    "nor",
    "not",
    "so",
    "very",
    "just",
    "than",
    "too",
    "also",
    "that",
    "this",
    "it",
    "its",
    "they",
    "them",
    "their",
  ]);

  return normalize(text)
    .split(/\s+/)
    .filter((w) => w.length > 2 && !stopWords.has(w));
}

/**
 * Simple heuristic grading based on keyword overlap.
 * Uses keyword matching + character-level overlap ratio.
 */
export function gradeAnswerHeuristic(
  expected: string,
  student: string,
): GradeResult {
  const normExpected = normalize(expected);
  const normStudent = normalize(student);

  // Empty answer
  if (!normStudent) {
    return {
      score: 0,
      accurate: false,
      feedback: "Please provide an answer.",
      gradedOffline: true,
    };
  }

  // Exact match
  if (normExpected === normStudent) {
    return {
      score: 100,
      accurate: true,
      feedback: "Perfect answer!",
      gradedOffline: true,
    };
  }

  const keywords = extractKeywords(expected);
  const studentLower = normStudent;
  const keywordHits = keywords.filter((k) => studentLower.includes(k));
  const keywordScore =
    keywords.length > 0 ? keywordHits.length / keywords.length : 0;

  // Simple character overlap ratio
  const expectedChars = new Set(normExpected.split(""));
  const studentChars = new Set(normStudent.split(""));
  const intersection = Array.from(expectedChars).filter((c) =>
    studentChars.has(c),
  );
  const charOverlap = intersection.length / Math.max(expectedChars.size, 1);

  const score = Math.round((keywordScore * 0.6 + charOverlap * 0.4) * 100);
  const accurate = score >= 70;

  const missingKeywords = keywords.filter((k) => !studentLower.includes(k));

  return {
    score,
    accurate,
    feedback: accurate
      ? "Good answer! Your response captures the key concepts."
      : missingKeywords.length > 0
        ? `Try to include these key ideas: ${missingKeywords.slice(0, 3).join(", ")}`
        : "Your answer could be more complete. Review the material and try again.",
    gradedOffline: true,
  };
}

