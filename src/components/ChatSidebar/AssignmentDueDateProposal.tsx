import { useState } from "react";
import { Alert, Box, Button, Typography } from "@mui/material";
import { useTranslations } from "next-intl";
import { confirmAssignmentDueDate } from "../../../app/actions/confirmAssignmentDueDate";

interface AssignmentDueDateProposalProps {
  proposal: {
    assignmentId: string;
    newDueDate: string;
    previousDueDate: string | null;
    version: number | null;
  };
}

export default function AssignmentDueDateProposal({
  proposal,
}: AssignmentDueDateProposalProps) {
  const t = useTranslations("components");
  const [status, setStatus] = useState<
    "pending" | "saving" | "completed" | "cancelled" | "failed"
  >("pending");

  async function confirm() {
    setStatus("saving");
    try {
      await confirmAssignmentDueDate({
        assignmentId: proposal.assignmentId,
        newDueDate: proposal.newDueDate,
        version: proposal.version,
      });
      setStatus("completed");
    } catch (error) {
      console.error("[AssignmentDueDateProposal] Confirmation failed:", error);
      setStatus("failed");
    }
  }

  return (
    <Box sx={{ mb: 1, p: 1 }}>
      <Typography>{t("chatSidebar.approvalRequired")}</Typography>
      <Typography>
        {t("chatSidebar.approvalAssignment", { id: proposal.assignmentId })}
      </Typography>
      <Typography>
        {t("chatSidebar.approvalPreviousDueDate", {
          date: proposal.previousDueDate ?? t("chatSidebar.approvalNoDueDate"),
        })}
      </Typography>
      <Typography>
        {t("chatSidebar.approvalDueDate", { date: proposal.newDueDate })}
      </Typography>
      {status === "completed" ? (
        <Alert severity="success">{t("chatSidebar.approvalSucceeded")}</Alert>
      ) : status === "cancelled" ? (
        <Alert severity="info">{t("chatSidebar.approvalCancelled")}</Alert>
      ) : (
        <>
          {status === "failed" && (
            <Alert severity="error">{t("chatSidebar.approvalFailed")}</Alert>
          )}
          <Button disabled={status === "saving"} onClick={confirm}>
            {t("chatSidebar.confirm")}
          </Button>
          <Button
            disabled={status === "saving"}
            onClick={() => setStatus("cancelled")}
          >
            {t("chatSidebar.cancel")}
          </Button>
        </>
      )}
    </Box>
  );
}
