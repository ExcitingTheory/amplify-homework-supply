import { useState } from "react";
import { Alert, Box, Collapse, IconButton, Typography } from "@mui/material";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import { useTranslations } from "next-intl";
import {
  groupReviewWarnings,
  parseReviewWarnings,
} from "../utils/reviewWarnings";

interface DocumentExtractionWarningsProps {
  metadata?: unknown;
  /** How many entries in the list below carry a warning. */
  flaggedCount?: number;
  /** What the flagged entries are, for the count: "words" or "questions". */
  itemLabel?: string;
}

/**
 * Says how much of a document's extraction needs checking. The reasons
 * themselves are shown on the entries they are about, so this is one line
 * that opens to the explanation and any warnings about the document as a
 * whole, leaving the list itself the room on screen.
 */
export default function DocumentExtractionWarnings({
  metadata,
  flaggedCount,
  itemLabel,
}: DocumentExtractionWarningsProps) {
  const t = useTranslations("editor.files");
  const [open, setOpen] = useState(false);
  const { warnings, recordedCount, error } = parseReviewWarnings(metadata);
  if (error) {
    console.error(
      "[DocumentExtractionWarnings] Unable to parse document review metadata",
      error,
    );
    return (
      <Alert severity="warning" sx={{ mt: 2 }}>
        {t("fileManager2.fileDetails.reviewWarningsUnavailable")}
      </Alert>
    );
  }
  if (warnings.length === 0) return null;

  const grouped = groupReviewWarnings(warnings);
  const count =
    flaggedCount ?? recordedCount ?? (grouped.flaggedCount + grouped.document.length);
  // Nothing in this list is flagged and nothing is about the whole document:
  // the warnings belong to another list (vocabulary, when showing questions).
  if (count === 0 && grouped.document.length === 0) return null;

  const label = itemLabel ?? t("fileManager2.fileDetails.reviewItems");
  const summary = t("fileManager2.fileDetails.reviewCount", { count, items: label });
  const message = t("fileManager2.fileDetails.humanReviewMessage");
  const toggleLabel = open ? t("fileMetadataComponent.collapse") : t("fileMetadataComponent.expand");

  return (
    <Alert
      severity="warning"
      data-testid="document-extraction-warnings"
      sx={{ mt: 1, py: 0, alignItems: "flex-start", "& .MuiAlert-message": { flex: 1, minWidth: 0 } }}
      action={
        <IconButton
          size="small"
          color="inherit"
          aria-label={toggleLabel}
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          sx={{ mt: 0.25 }}
        >
          <ExpandMoreIcon
            fontSize="small"
            sx={{ transform: open ? "rotate(180deg)" : "none", transition: "transform 150ms" }}
          />
        </IconButton>
      }
    >
      <Typography
        variant="body2"
        component="button"
        type="button"
        onClick={() => setOpen((value) => !value)}
        sx={{
          fontWeight: 600,
          p: 0,
          border: 0,
          background: "none",
          color: "inherit",
          cursor: "pointer",
          textAlign: "left",
          font: "inherit",
        }}
      >
        {summary}
      </Typography>
      <Collapse in={open} unmountOnExit>
        <Typography variant="body2">{message}</Typography>
        {grouped.document.length > 0 && (
          <Box component="ul" sx={{ pl: 2, mb: 0, mt: 1 }}>
            {grouped.document.slice(0, 5).map((warning, index) => (
              <li key={index}>
                <Typography variant="caption">{warning}</Typography>
              </li>
            ))}
          </Box>
        )}
        {(grouped.document.length > 5 ||
          (recordedCount ?? 0) > warnings.length) && (
          <Typography variant="caption" display="block" sx={{ mt: 1, mb: 1 }}>
            {t("fileManager2.fileDetails.moreReviewWarnings")}
          </Typography>
        )}
      </Collapse>
    </Alert>
  );
}
