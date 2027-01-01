"use client";
import React, { useState, useEffect, useContext } from "react";
import { useTranslations } from "next-intl";

import UnitContext, { UnitProvider } from "@/context/unitContext";
import { FilesProvider } from "@/context/fileContext";
import { DictionaryProvider } from "@/context/dictionaryContext";

import Box from "@mui/material/Box";
import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import Typography from "@mui/material/Typography";
import Chip from "@mui/material/Chip";
import Skeleton from "@mui/material/Skeleton";
import { Workbook } from "@/components/Editor3/Workbook";
import { GradedWorkbookViewer } from "@/components/GradedWorkbookViewer/GradedWorkbookViewer";
import { PeerReviewChat } from "@/components/PeerReview/PeerReviewChat";
import { PeerReviewFeedbackPrompt } from "@/components/PeerReview/PeerReviewFeedbackPrompt";
import { ErrorState } from "@/components/ErrorState";
import { usePeerReviewRoom } from "@/yjs/peerReviewHooks";
import { getAmplifyClient } from "@/utils/amplifyClient";
import { bindPeerReviewStorageIdentity } from "@/utils/peerReviewStorage";
import {
  trackPeerReviewSubmitted,
  trackChatMessageSent,
  trackChatToolUsed,
} from "@/utils/analytics";
import { awardXP } from "../../../actions/gamification";
import {
  handleAIMention as handleAIMentionAction,
  generateReviewSummary as generateReviewSummaryAction,
  loadPeerReview,
} from "../../../actions/peerReview";
import { useParams } from "next/navigation";

/**
 * PeerReviewContent — Inner content that consumes UnitContext
 * and renders a split-pane: read-only workbook + chat.
 */
function PeerReviewContent() {
  const { id: roomId } = useParams();
  const t = useTranslations("pages");
  const tCommon = useTranslations("common");
  const tComponents = useTranslations("components");
  const { session } = useContext(UnitContext);

  const [room, setRoom] = useState(null);
  const [ownerGrade, setOwnerGrade] = useState(null);
  const [peerWorkbook, setPeerWorkbook] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [closing, setClosing] = useState(false);
  const [closeError, setCloseError] = useState(false);
  const [storageBindingError, setStorageBindingError] = useState(false);
  const [showFeedbackPrompt, setShowFeedbackPrompt] = useState(false);

  // Fetch HomeworkRoom record
  useEffect(() => {
    if (!roomId || !session?.username) return;

    const client = getAmplifyClient();
    let cancelled = false;
    setLoading(true);
    setError(null);
    setRoom(null);
    setOwnerGrade(null);
    setPeerWorkbook(null);
    setStorageBindingError(false);
    async function loadRoom() {
      try {
        const { data, errors } = await client.models.HomeworkRoom.get({ id: roomId });
        if (data?.ownerId === session.username && !errors?.length) {
          if (!data.gradeId) throw new Error("Review room has no grade");
          const result = await client.models.Grade.get(
            { id: data.gradeId },
            { selectionSet: ["id", "unitID"] },
          );
          if (result.errors?.length) {
            throw new Error(result.errors.map((item) => item.message).join("; "));
          }
          if (result.data?.id !== data.gradeId || !result.data?.unitID) {
            throw new Error("Review grade or its unit is unavailable");
          }
          try {
            await bindPeerReviewStorageIdentity(data.gradeId);
          } catch (bindingError) {
            console.error("[PeerReview] Storage identity verification failed:", bindingError);
            if (!cancelled) setStorageBindingError(true);
          }
          if (!cancelled) {
            setOwnerGrade(result.data);
            setRoom(data);
          }
        } else {
          const result = await loadPeerReview(roomId);
          if (!result.success) throw new Error(result.error);
          if (!cancelled) {
            setPeerWorkbook({
              content: result.content,
              grade: result.grade,
              answers: { roomId, responses: result.responses },
            });
            setRoom(result.room);
          }
        }
      } catch (err) {
        console.error("Failed to load review room:", err);
        if (!cancelled) setError("Failed to load review room");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    loadRoom();
    return () => { cancelled = true; };
  }, [roomId, session?.username]);

  // Connect to the peer review Yjs room
  const peerReview = usePeerReviewRoom(
    room
      ? {
          roomId: room.id,
          gradeId: room.gradeId,
          user: {
            username: session?.username || "",
            role: session?.groups?.[0] || "Learners",
            displayName: session?.username,
          },
          connect: true,
          persistence: false,
        }
      : null,
  );

  if (loading) {
    return null;
  }

  if (error) {
    return (
      <Box sx={{ maxWidth: 480, mx: "auto", mt: 10 }}>
        <ErrorState title={error} />
      </Box>
    );
  }

  const isOwner = room?.ownerId === session?.username;
  const isClosed = room?.status === "REVIEW_COMPLETE";

  const handleCloseReview = async () => {
    if (!roomId || closing) return;
    setClosing(true);
    setCloseError(false);
    try {
      // Build chat log from messages
      const chatLog = peerReview.messages
        .map((m) => `[${m.displayName || m.author}]: ${m.content}`)
        .join("\n");

      // Generate AI summary and close the room
      const summary = await generateReviewSummaryAction(roomId, chatLog);
      if (!summary?.success) throw new Error(summary?.error || "Failed to close review");

      // Close via Yjs provider
      peerReview.closeRoom();

      // Award XP to participants
      const username = session?.username;
      if (username) {
        // Award host XP
        awardXP(username, "PEER_REVIEW_HOSTED", roomId);
        // Award reviewer XP to peers
        for (const peer of peerReview.peers) {
          if (peer.username !== username) {
            awardXP(peer.username, "PEER_REVIEW_GIVEN", roomId);
          }
        }
      }

      // Show feedback prompt to owner
      if (isOwner) {
        setShowFeedbackPrompt(true);
      }

      trackPeerReviewSubmitted(roomId, {
        gradeId: room?.gradeId || undefined,
        sectionId: room?.sectionID || undefined,
        participantCount: (peerReview.peers?.length || 0) + 1,
      });
    } catch (err) {
      console.error("[PeerReview] Error closing review:", err);
      setCloseError(true);
    } finally {
      setClosing(false);
    }
  };

  const handleReviewFeedback = (helpful) => {
    console.log(
      `[PeerReview] Owner feedback: ${helpful ? "helpful" : "not helpful"}`,
    );
    // Could persist this to HomeworkRoom or analytics in the future
  };

  const handleAIMention = async (message, chatHistory) => {
    if (!roomId) return;
    trackChatToolUsed(roomId, "peer_review_ai", room?.sectionID || undefined);
    try {
      const result = await handleAIMentionAction(roomId, message, chatHistory);
      // Insert AI response as an AI_SUGGESTION message
      if (result?.success && result?.response) {
        peerReview.sendMessage(result.response, "AI_SUGGESTION");
      }
    } catch (err) {
      console.error("[PeerReview] AI mention error:", err);
    }
  };

  return (
    <>
      {storageBindingError && (
        <Alert severity="warning">{tComponents("studentResponses.fileUnavailable")}</Alert>
      )}
      <Box
        sx={{
          display: "flex",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 1,
          px: 2,
          py: 1,
          borderBottom: 1,
          borderColor: "divider",
        }}
      >
        <Typography variant="h6" noWrap>
          {t("Peer Review")}
        </Typography>
        <Chip
          label={isClosed ? "Completed" : "In Progress"}
          size="small"
          color={isClosed ? "default" : "success"}
          variant="outlined"
        />
        {peerReview.peers.length > 0 && (
          <Chip
            label={`${peerReview.peers.length + 1} online`}
            size="small"
            color="primary"
            variant="outlined"
          />
        )}
        {isOwner && !isClosed && (
          <Button
            variant="contained"
            color="warning"
            size="small"
            disabled={closing}
            onClick={handleCloseReview}
          >
            {closing ? "Closing..." : "End Review"}
          </Button>
        )}
      </Box>
      {closeError && <Alert severity="error">{tCommon("status.error")}</Alert>}

      {/* Split pane: workbook (left) + chat (right) */}
      <Box
        sx={{
          display: "flex",
          flexDirection: { xs: "column", md: "row" },
          height: { xs: "auto", md: "calc(100vh - 96px)" },
          minWidth: 0,
        }}
      >
        {/* Workbook — read-only for peers, editable for owner */}
        <Box
          sx={{
            flex: { xs: "0 0 auto", md: "1 1 60%" },
            height: { xs: "min(60vh, 500px)", md: "auto" },
            minWidth: 0,
            minHeight: 0,
            overflow: "auto",
            borderRight: { xs: 0, md: 1 },
            borderBottom: { xs: 1, md: 0 },
            borderColor: "divider",
            p: 2,
          }}
        >
          {isOwner && ownerGrade ? (
            <UnitProvider
              key={ownerGrade.id}
              id={ownerGrade.unitID}
              selectedGradeId={ownerGrade.id}
            >
              <OwnerReviewWorkbook unitId={ownerGrade.unitID} gradeId={ownerGrade.id} />
            </UnitProvider>
          ) : peerWorkbook ? (
            <GradedWorkbookViewer
              contentJson={peerWorkbook.content}
              studentName={room.ownerId}
              grades={[peerWorkbook.grade]}
              viewerRole="peer"
              peerAnswers={peerWorkbook.answers}
            />
          ) : (
            <ErrorState title="Failed to load review room" />
          )}
        </Box>

        {/* Chat panel */}
        <Box
          sx={{
            flex: { xs: "0 0 auto", md: "0 0 40%" },
            height: { xs: 320, md: "auto" },
            maxWidth: { xs: "none", md: 480 },
            minWidth: { xs: 0, md: 320 },
            minHeight: 0,
            display: "flex",
            flexDirection: "column",
          }}
        >
          <PeerReviewChat
            messages={peerReview.messages}
            typingPeers={peerReview.typingPeers}
            isClosed={isClosed}
            onSendMessage={(content) => {
              trackChatMessageSent(
                roomId,
                room?.sectionID || undefined,
                content?.length,
              );
              peerReview.sendMessage(content);
            }}
            onTypingChange={peerReview.setTyping}
            currentUsername={session?.username || ""}
            onAIMention={handleAIMention}
          />
        </Box>
      </Box>

      <PeerReviewFeedbackPrompt
        open={showFeedbackPrompt}
        onSubmit={handleReviewFeedback}
        onClose={() => setShowFeedbackPrompt(false)}
      />
    </>
  );
}

function OwnerReviewWorkbook({ unitId, gradeId }) {
  const t = useTranslations("components");
  const tCommon = useTranslations("common");
  const { unit, grade, unitLoadError } = useContext(UnitContext);
  if (unitLoadError) {
    return <ErrorState title={tCommon("status.error")} />;
  }
  if (grade === undefined || grade === null) {
    return <ErrorState title={t("studentResponses.loadError")} />;
  }
  if (unit?.id !== unitId || grade?.id !== gradeId) {
    return <Skeleton variant="rectangular" height={200} />;
  }
  return <Workbook />;
}

/**
 * Peer Review page — split-pane workbook + chat.
 *
 * Route: /review/[id] where [id] is the HomeworkRoom ID.
 */
export default function PeerReviewPage() {
  return (
    <UnitProvider>
      <FilesProvider>
        <DictionaryProvider>
          <PeerReviewContent />
        </DictionaryProvider>
      </FilesProvider>
    </UnitProvider>
  );
}
