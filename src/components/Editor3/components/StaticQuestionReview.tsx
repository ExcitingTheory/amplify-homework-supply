import React from "react";
import { useTranslations } from "next-intl";
import Typography from "@mui/material/Typography";
import UnitContext from "../../../context/unitContext";
import DictionaryContext from "../../../context/dictionaryContext";
import getCachedUrl from "../../../utils/getCachedUrl";
import { ExerciseBlockCard } from "./ExerciseBlockCard";

type QuestionRecord = Record<string, unknown>;

interface StaticQuestionReviewProps {
  className?: string;
  blockType: "custom-ai" | "custom-answer";
  blockKey: string;
  ids: string[];
  getPrompt?: (question: QuestionRecord) => string | undefined;
  getAudio?: (question: QuestionRecord) => string | null | undefined;
}

export function PromptAudio({ path, label }: { path: string; label?: string }) {
  const t = useTranslations("workbook");
  const [state, setState] = React.useState<{ url?: string; error?: boolean }>({});

  React.useEffect(() => {
    let active = true;
    getCachedUrl(path).then((url: string | null) => {
      if (!url) throw new Error("Audio URL is unavailable");
      if (active) setState({ url });
    }).catch((error: unknown) => {
      console.error("[StaticQuestionReview] Could not load prompt audio:", error);
      if (active) setState({ error: true });
    });
    return () => { active = false; };
  }, [path]);

  if (state.error) {
    return <Typography role="alert" color="error">{t("answerComponent.audioNotAvailableParens")}</Typography>;
  }
  if (!state.url) return <Typography>{t("answerComponent.loadingAudio")}</Typography>;
  return (
    <audio
      aria-label={label || t("customAnswerComponent.audioQuestion")}
      controls
      preload="none"
      src={state.url}
      style={{ maxWidth: "100%" }}
      onError={() => {
        console.error("[StaticQuestionReview] Could not play prompt audio");
        setState({ error: true });
      }}
    />
  );
}

function recordValue(value: unknown): QuestionRecord | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as QuestionRecord
    : null;
}

export function StaticQuestionReview({
  className,
  blockType,
  blockKey,
  ids,
  getPrompt,
  getAudio,
}: StaticQuestionReviewProps) {
  const t = useTranslations("workbook");
  const tCommon = useTranslations("common");
  const { grade } = React.useContext(UnitContext);
  const { questionBank } = React.useContext(DictionaryContext);
  const parsed = React.useMemo(() => {
    try {
      const data = typeof grade?.data === "string" ? JSON.parse(grade.data) : grade?.data;
      if (data != null && !recordValue(data)) throw new Error("Grade data must be an object");
      return { data: recordValue(data), error: false };
    } catch (error) {
      console.error("[StaticQuestionReview] Invalid saved grade data:", error);
      return { data: null, error: true };
    }
  }, [grade?.data]);
  const block = recordValue(parsed.data?.[blockKey]);
  const results = recordValue(block?.results);

  if (parsed.error) {
    return <Typography role="alert" color="error">{tCommon("status.error")}</Typography>;
  }

  return (
    <div className={className}>
      <ExerciseBlockCard blockType={blockType} sx={{ my: 2 }}>
        <ol style={{ margin: 0, paddingLeft: "1.25rem" }}>
          {ids?.map((questionId, index) => {
            const question = recordValue(recordValue(questionBank)?.[questionId]) || {};
            const candidate = getPrompt
              ? getPrompt(question)
              : typeof question.prompt === "string" && question.prompt
                ? question.prompt
                : typeof question.question === "string" ? question.question : "";
            const prompt = candidate || t("customAIComponent.questionFallback", { id: questionId });
            const audio = getAudio?.(question);
            const result = recordValue(results?.[questionId]);
            const savedResponse = block?.userResponse ?? block?.userAnswer;
            const response = index === 0 && typeof savedResponse === "string"
              ? savedResponse
              : "";
            const reason = typeof result?.reason === "string"
              ? result.reason
              : index === 0 && typeof block?.feedback === "string"
                ? block.feedback
                : "";
            return (
              <li key={questionId}>
                <Typography variant="body1">
                  <strong>{t("customAnswerComponent.question")}</strong>{" "}{prompt}
                </Typography>
                {audio && <PromptAudio key={audio} path={audio} />}
                {audio === null && (
                  <Typography role="alert" color="error">
                    {t("answerComponent.audioNotAvailableParens")}
                  </Typography>
                )}
                {response && <Typography>{t("customAIComponent.yourAnswer")}: {response}</Typography>}
                {typeof result?.score === "number" && (
                  <Typography>{t("customAIComponent.score", { score: result.score })}</Typography>
                )}
                {reason && <Typography>{reason}</Typography>}
              </li>
            );
          })}
        </ol>
      </ExerciseBlockCard>
    </div>
  );
}
