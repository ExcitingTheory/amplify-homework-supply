// react component that renders the chat session with the user and the bot
import React, {
  useState,
  useEffect,
  useRef,
  useMemo,
  useCallback,
  useReducer,
} from "react";
import { useTranslations } from "next-intl";
import {
  Alert,
  TextField,
  Button,
  Skeleton,
  Box,
  IconButton,
  Typography,
  Paper,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Portal,
  Snackbar,
  Drawer,
  List,
  ListItem,
  ListItemText,
  ListItemButton,
  Divider,
  Chip,
  Tooltip,
} from "@mui/material";
import { getAmplifyClient } from "../utils/amplifyClient";
import { awardXP } from "../../app/actions/gamification";
import ChatIcon from "@mui/icons-material/Chat";
import DeleteIcon from "@mui/icons-material/Delete";
import SendIcon from "@mui/icons-material/Send";
import UploadFile from "@mui/icons-material/UploadFile";
import AttachFileIcon from "@mui/icons-material/AttachFile";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import PictureAsPdfIcon from "@mui/icons-material/PictureAsPdf";
import CancelIcon from "@mui/icons-material/Cancel";
import RateReviewIcon from "@mui/icons-material/RateReview";
import HistoryIcon from "@mui/icons-material/History";
import AddIcon from "@mui/icons-material/Add";
import ArchiveIcon from "@mui/icons-material/Archive";
import UnarchiveIcon from "@mui/icons-material/Unarchive";
import CloseIcon from "@mui/icons-material/Close";
import UnitContext from "../context/unitContext";
import serializeLexicalToSparseText from "../utils/serializeLexicalToSparseText";
import getHeadingContext from "../utils/headingContext";
import SectionContext from "../context/sectionContext";
import VectorStoreContext from "../context/vectorStoreContext";
import AuthContext from "../context/authContext";
import ChatContext from "../context/chatContext";
import { useTabContext } from "../context/tabContext";
import { useTourSafe } from "../context/tourContext";
import { useChat } from "@ai-sdk/react";
import {
  DefaultChatTransport,
  lastAssistantMessageIsCompleteWithToolCalls,
} from "ai";
import { fetchAuthSession } from "aws-amplify/auth";
import {
  uploadAndAnalyzePDF,
  cancelPDFAnalysis,
} from "../utils/fileUploadUtils";
import { useNailedItDetection } from "../hooks/useNailedItDetection";
import { NailedItCelebration } from "./Gamification/NailedItCelebration";
import FilesContext from "../context/fileContext";
import VocabularyReview from "./VocabularyReview2";
import {
  toolDefinitions,
  executeTool,
  setVectorStoreSearch,
  setPracticeDrillCallback,
} from "../utils/chatTools";
import AIFeedbackWidget from "./AIFeedbackWidget";
import SearchResults from "./ChatSidebar/SearchResults";
import PracticeDrillDialog from "./PracticeDrill/PracticeDrillDialog";
import { TextStreamChatTransport } from "ai";
import { VirtualizedMessageList } from "./ChatSidebar/VirtualizedMessageList";
import { LexicalMessageRenderer } from "./ChatSidebar/LexicalMessageRenderer";
import ToolCallPreview from "./ChatSidebar/ToolCallPreview";
import ContentPreview from "./ChatSidebar/ContentPreview";
import EditableBlockPreview from "./ChatSidebar/EditableBlockPreview";
import RecordingScriptPreview from "./ChatSidebar/RecordingScriptPreview";
import AssignmentDueDateProposal from "./ChatSidebar/AssignmentDueDateProposal";
import {
  $createParagraphNode,
  $createRangeSelection,
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $isElementNode,
  $isParagraphNode,
  $isRangeSelection,
  $isTextNode,
  $setSelection,
} from "lexical";
import {
  $generateNodesFromSerializedNodes,
  $insertGeneratedNodes,
} from "@lexical/clipboard";
import { BotAvatar } from "./BotAvatar";
import { useBotAvatarConfig } from "../hooks/useBotAvatarConfig";
import {
  trackChatMessageSent,
  trackChatFileUploaded,
  trackChatSessionStarted,
  trackChatBlockInserted,
  trackChatRegenerated,
  trackChatToolUsed,
  trackChatResponseReceived,
  trackDocumentAnalyzed,
} from "../utils/analytics";
import ComponentErrorBoundary from "./ComponentErrorBoundary";
import { pickGlobalMemory } from "../utils/studentMemory";

function getChatErrorMessage(error, t) {
  const status = error?.status;
  const message = String(error?.message || "").toLowerCase();

  if (status === 429 || message.includes("rate limit")) {
    return t(
      "chatSidebar.aiRateLimited",
      "AI help is temporarily busy. Please wait a moment and try again.",
    );
  }

  if (
    message.includes("timeout") ||
    message.includes("timed out") ||
    message.includes("abort")
  ) {
    return t(
      "chatSidebar.aiTimeout",
      "AI help took too long to respond. Please try again.",
    );
  }

  return t(
    "chatSidebar.aiUnavailable",
    "AI help is temporarily unavailable. Your work is still safe; please try again.",
  );
}

// Action types for the reducer
const ACTIONS = {
  SET_DRAGGING: "SET_DRAGGING",
  SET_UPLOADED_FILES: "SET_UPLOADED_FILES",
  ADD_UPLOADED_FILES: "ADD_UPLOADED_FILES",
  REMOVE_UPLOADED_FILE: "REMOVE_UPLOADED_FILE",
  SET_DOCUMENT_PROCESSING_STATUS: "SET_DOCUMENT_PROCESSING_STATUS",
  UPDATE_DOCUMENT_PROCESSING_STATUS: "UPDATE_DOCUMENT_PROCESSING_STATUS",
  SET_DOCUMENT_STATUSES: "SET_DOCUMENT_STATUSES",
  SET_VOCABULARY_REVIEW_DIALOG: "SET_VOCABULARY_REVIEW_DIALOG",
  SET_REVIEW_DOCUMENT_ID: "SET_REVIEW_DOCUMENT_ID",
  SET_CONFIRM_DIALOG: "SET_CONFIRM_DIALOG",
  SET_TOOL_EXECUTION_STATES: "SET_TOOL_EXECUTION_STATES",
  UPDATE_TOOL_EXECUTION_STATES: "UPDATE_TOOL_EXECUTION_STATES",
  SET_HISTORY_DRAWER_OPEN: "SET_HISTORY_DRAWER_OPEN",
  SET_INPUT: "SET_INPUT",
  SET_LAST_CHAT_ID: "SET_LAST_CHAT_ID",
  RESET_FOR_NEW_CHAT: "RESET_FOR_NEW_CHAT",
};

// Initial state for the reducer
const initialState = {
  isDragging: false,
  uploadedFiles: [],
  documentProcessingStatus: {},
  documentStatuses: {},
  vocabularyReviewDialogOpen: false,
  reviewDocumentId: null,
  confirmDialog: {
    open: false,
    message: "",
    onConfirm: null,
    severity: "info",
  },
  toolExecutionStates: {},
  historyDrawerOpen: false,
  input: "",
  lastChatId: null,
};

// Reducer function
function chatSidebarReducer(state, action) {
  switch (action.type) {
    case ACTIONS.SET_DRAGGING:
      return { ...state, isDragging: action.payload };
    case ACTIONS.SET_UPLOADED_FILES:
      return { ...state, uploadedFiles: action.payload };
    case ACTIONS.ADD_UPLOADED_FILES:
      return {
        ...state,
        uploadedFiles: [...state.uploadedFiles, ...action.payload],
      };
    case ACTIONS.REMOVE_UPLOADED_FILE:
      return {
        ...state,
        uploadedFiles: state.uploadedFiles.filter(
          (_, i) => i !== action.payload,
        ),
        documentProcessingStatus: Object.fromEntries(
          Object.entries(state.documentProcessingStatus).filter(
            ([index]) => parseInt(index) !== action.payload,
          ),
        ),
      };
    case ACTIONS.SET_DOCUMENT_PROCESSING_STATUS:
      return { ...state, documentProcessingStatus: action.payload };
    case ACTIONS.UPDATE_DOCUMENT_PROCESSING_STATUS:
      return {
        ...state,
        documentProcessingStatus: {
          ...state.documentProcessingStatus,
          ...action.payload,
        },
      };
    case ACTIONS.SET_DOCUMENT_STATUSES:
      return { ...state, documentStatuses: action.payload };
    case ACTIONS.SET_VOCABULARY_REVIEW_DIALOG:
      return { ...state, vocabularyReviewDialogOpen: action.payload };
    case ACTIONS.SET_REVIEW_DOCUMENT_ID:
      return { ...state, reviewDocumentId: action.payload };
    case ACTIONS.SET_CONFIRM_DIALOG:
      return { ...state, confirmDialog: action.payload };
    case ACTIONS.SET_TOOL_EXECUTION_STATES:
      return { ...state, toolExecutionStates: action.payload };
    case ACTIONS.UPDATE_TOOL_EXECUTION_STATES:
      return {
        ...state,
        toolExecutionStates: {
          ...state.toolExecutionStates,
          ...action.payload,
        },
      };
    case ACTIONS.SET_HISTORY_DRAWER_OPEN:
      return { ...state, historyDrawerOpen: action.payload };
    case ACTIONS.SET_INPUT:
      return { ...state, input: action.payload };
    case ACTIONS.SET_LAST_CHAT_ID:
      return { ...state, lastChatId: action.payload };
    case ACTIONS.RESET_FOR_NEW_CHAT:
      return {
        ...state,
        uploadedFiles: [],
        input: "",
        documentProcessingStatus: {},
        toolExecutionStates: {},
      };
    default:
      return state;
  }
}

const ChatSidebarContent = ({ onClose }) => {
  const t = useTranslations("components");
  const tCommon = useTranslations("common");
  const ready = true; // next-intl translations are always ready when provider is mounted

  // Utility function to deep clone messages to prevent frozen object errors
  // The AI SDK mutates message objects during streaming, so they must be mutable
  const deepCloneMessages = useCallback((messages) => {
    if (!messages || !Array.isArray(messages) || messages.length === 0) {
      console.log("[ChatSidebar] deepCloneMessages: returning empty array");
      return [];
    }

    // Use structuredClone if available (better performance, handles more types)
    // Otherwise fallback to JSON stringify/parse
    try {
      const cloned =
        typeof structuredClone !== "undefined"
          ? structuredClone(messages)
          : JSON.parse(JSON.stringify(messages));
      // Ensure every message has an id (older persisted messages may lack one)
      const withIds = cloned.map((msg) => {
        if (!msg.id) {
          msg.id = crypto.randomUUID
            ? crypto.randomUUID()
            : `msg-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        }
        return msg;
      });
      console.log(
        "[ChatSidebar] deepCloneMessages: cloned",
        withIds.length,
        "messages",
      );
      return withIds;
    } catch (error) {
      console.error("[ChatSidebar] Error cloning messages:", error);
      // Last resort: return empty array to prevent crashes
      return [];
    }
  }, []);

  // UI State - now using reducer
  const [state, dispatch] = useReducer(chatSidebarReducer, initialState);
  const {
    isDragging,
    uploadedFiles,
    documentProcessingStatus,
    documentStatuses,
    vocabularyReviewDialogOpen,
    reviewDocumentId,
    confirmDialog,
    toolExecutionStates,
    historyDrawerOpen,
    input,
    lastChatId,
  } = state;
  // Refs for DOM interaction
  const chatContainerRef = useRef(null);
  const fileInputRef = useRef(null);
  const lastChatIdRef = useRef(null);

  const unitContext = React.useContext(UnitContext);

  // Consume document data from FilesContext (avoids duplicate Document.observeQuery subscription)
  const { documents: filesContextDocuments } =
    React.useContext(FilesContext) || {};
  const {
    unit,
    files,
    questionBank,
    dictionary,
    editorRef,
    insertWord,
    insertQuestion,
    sectionId,
    grade,
  } = unitContext;

  // Get chat state from ChatContext
  const {
    assistantChat,
    chatHistories,
    setCurrentChat,
    chatVersionRef,
    isLoadingChat,
    chatCreationError,
  } = React.useContext(ChatContext);
  const assistantChatId = assistantChat?.id;

  // Get tab context (optional - only available in Editor)
  const rawTabContext = useTabContext();
  const tabContext = React.useMemo(() => rawTabContext || {}, [rawTabContext]);

  // Get auth state
  const { user, isLoading: authLoading } = React.useContext(AuthContext);

  // Saved AI assistant avatar customization
  const botAvatarConfig = useBotAvatarConfig();
  const botAvatarOverrides = React.useMemo(
    () => ({ backgroundColor: [botAvatarConfig.backgroundColor] }),
    [botAvatarConfig.backgroundColor],
  );

  // Fetch student memory for AI context
  const [studentMemory, setStudentMemory] = React.useState(null);
  const studentMemoryVersionRef = React.useRef(0);
  React.useEffect(() => {
    if (!user?.username) return;
    const client = getAmplifyClient();
    if (!client?.models?.StudentMemory) return;

    // Single observeQuery replaces list() + onUpdate
    const subscription = client.models.StudentMemory.observeQuery({
      filter: { studentId: { eq: user.username } },
    }).subscribe({
      next: ({ items }) => {
        // The global memory record (unit and section records are separate).
        const memory = pickGlobalMemory(items);
        if (memory?.id) {
          // Version guard: only rerender if incoming version is greater than expected
          if (
            memory._version != null &&
            !(memory._version > studentMemoryVersionRef.current)
          )
            return;
          studentMemoryVersionRef.current = memory._version || 0;
          setStudentMemory(memory.memoryMarkdown || null);
        }
      },
      error: (err) =>
        console.warn(
          "[ChatSidebar] StudentMemory subscription error:",
          err?.message,
        ),
    });
    return () => subscription.unsubscribe();
  }, [user?.username]);

  // Get tour context (optional - may not be available in all pages)
  const tourContext = useTourSafe();

  // Get sections from SectionContext instead of local query
  const { sections = [] } = React.useContext(SectionContext) || {};

  // Simple handlers
  const handleInsertWord = (word) => insertWord?.(word);
  const handleInsertQuestion = (question) => insertQuestion?.(question);
  const handleFocusItem = (type, id) => {
    // Note: setFocusItem is not available in ChatContext, only in Editor's TabContext
    console.log("[ChatSidebar] handleFocusItem called:", type, id);
  };

  // Where the author last had the caret in the lesson. Focus moves to this
  // sidebar before a block is inserted, and the editor's own selection can be
  // moved meanwhile (collaboration syncs, the assistant's tools), so blocks go
  // to this caret, or to the end of the lesson when there is none.
  const lastCaretRef = React.useRef(null);
  React.useEffect(() => {
    let unregister = null;
    const attach = () => {
      const editor = editorRef?.current;
      if (!editor) return false;
      // Only a caret the author placed counts: the editor can take focus by
      // itself on load, with the selection at the very start.
      let authorPlacedCaret = false;
      const markAuthor = () => {
        authorPlacedCaret = true;
      };
      const unregisterRoot = editor.registerRootListener((root, previousRoot) => {
        previousRoot?.removeEventListener("pointerdown", markAuthor);
        previousRoot?.removeEventListener("keydown", markAuthor);
        root?.addEventListener("pointerdown", markAuthor);
        root?.addEventListener("keydown", markAuthor);
      });
      const unregisterUpdates = editor.registerUpdateListener(({ editorState, tags }) => {
        if (!authorPlacedCaret) return;
        if (tags.has("collaboration") || tags.has("historic")) return;
        const root = editor.getRootElement();
        const active = typeof document !== "undefined" ? document.activeElement : null;
        if (!root || !active || !root.contains(active)) return;
        editorState.read(() => {
          const selection = $getSelection();
          if ($isRangeSelection(selection)) {
            const { key, offset, type } = selection.focus;
            lastCaretRef.current = { key, offset, type };
          }
        });
      });
      unregister = () => {
        unregisterRoot();
        unregisterUpdates();
      };
      return true;
    };
    if (attach()) return () => unregister?.();
    const timer = setInterval(() => {
      if (attach()) clearInterval(timer);
    }, 500);
    return () => {
      clearInterval(timer);
      unregister?.();
    };
  }, [editorRef]);

  // Handle inserting editor blocks from chat
  const handleInsertEditedBlock = useCallback(
    (editorState, blockType) => {
      const editor = editorRef?.current;
      if (!editor) {
        console.error("[ChatSidebar] No editor ref available");
        return;
      }
      trackChatBlockInserted(assistantChat?.id, blockType);

      // Drop the trailing empty paragraph the preview adds as an editing affordance.
      const serializedChildren = editorState?.root?.children || [];
      const meaningful = serializedChildren.filter(
        (n) =>
          !(
            n?.type === "paragraph" &&
            (!n.children || n.children.length === 0)
          ),
      );
      if (meaningful.length === 0) return;

      try {
        let firstInsertedKey = null;
        let insertedKeys = [];
        let existingKeys = [];
        editor.update(
          () => {
            const nodes = $generateNodesFromSerializedNodes(meaningful);
            const generatedKeys = new Set(nodes.map((node) => node.getKey()));
            const root = $getRoot();
            const before = new Set(root.getChildrenKeys());
            existingKeys = [...before];

            let selection = null;
            const caret = lastCaretRef.current;
            const caretNode = caret ? $getNodeByKey(caret.key) : null;
            if (caretNode?.isAttached()) {
              const size = $isTextNode(caretNode)
                ? caretNode.getTextContentSize()
                : $isElementNode(caretNode)
                  ? caretNode.getChildrenSize()
                  : 0;
              const offset = Math.min(caret.offset, size);
              selection = $createRangeSelection();
              selection.anchor.set(caret.key, offset, caret.type);
              selection.focus.set(caret.key, offset, caret.type);
              $setSelection(selection);
            }
            if ($isRangeSelection(selection)) {
              $insertGeneratedNodes(editor, nodes, selection);
            } else {
              // No caret: the blocks go after the lesson as blocks of their
              // own (pasting at the end would merge the first into the last
              // paragraph).
              root.append(...nodes);
            }

            // Undo takes out the generated blocks and any empty paragraph
            // the insert added around them, never text that was there.
            insertedKeys = root.getChildrenKeys().filter((key) => {
              if (before.has(key)) return false;
              if (generatedKeys.has(key)) return true;
              const node = $getNodeByKey(key);
              return $isParagraphNode(node) && node.getTextContentSize() === 0;
            });
            for (const key of generatedKeys) {
              if (!insertedKeys.includes(key)) insertedKeys.push(key);
            }
            firstInsertedKey =
              root.getChildrenKeys().find((key) => generatedKeys.has(key)) ??
              insertedKeys[0] ??
              null;
          },
          {
            // Lexical would snap the editor to the caret after the inserted
            // blocks. Glide to the top of the new content instead, clear of
            // the sticky toolbar, so the author sees what was added.
            // Its own undo step; and not a typing pause, so no ghost text.
            tag: ["skip-scroll-into-view", "history-push"],
            onUpdate: () => {
              const element = firstInsertedKey
                ? editor.getElementByKey(firstInsertedKey)
                : null;
              if (!element) return;
              element.style.scrollMarginTop = "120px";
              element.scrollIntoView({ behavior: "smooth", block: "start" });
            },
          },
        );
        console.log("[ChatSidebar] Inserted edited block:", blockType);
        return { insertedKeys, existingKeys };
      } catch (e) {
        console.error("[ChatSidebar] Failed to insert edited block:", e);
      }
    },
    [editorRef, assistantChat?.id],
  );

  // Undo on an inserted block card: take those blocks back out of the lesson.
  const handleUndoInsertedBlock = useCallback(
    (inserted) => {
      const editor = editorRef?.current;
      if (!editor || !inserted?.insertedKeys?.length) return;
      const existing = new Set(inserted.existingKeys || []);
      editor.update(
        () => {
          for (const key of inserted.insertedKeys) {
            const node = $getNodeByKey(key);
            if (node?.isAttached()) node.remove();
          }
          const root = $getRoot();
          // Empty lines that arrived with the blocks (the editor keeps one
          // after a block) go too; lines the author already had stay.
          for (const child of root.getChildren()) {
            if (
              !existing.has(child.getKey()) &&
              $isParagraphNode(child) &&
              child.getTextContentSize() === 0 &&
              root.getChildrenSize() > 1
            ) {
              child.remove();
            }
          }
          if (root.getChildrenSize() === 0) root.append($createParagraphNode());
        },
        { tag: "history-push" },
      );
    },
    [editorRef],
  );

  const vectorStoreCtx = React.useContext(VectorStoreContext);

  // Register vector store search function with chatTools
  React.useEffect(() => {
    if (vectorStoreCtx?.search) {
      setVectorStoreSearch(vectorStoreCtx.search);
      console.log(
        "[ChatSidebar] Registered vector store search, isReady:",
        vectorStoreCtx.isReady,
      );
    }

    return () => {
      setVectorStoreSearch(null);
    };
  }, [vectorStoreCtx]);

  // Practice drill state — opened by chat tool call
  const [practiceDrillConfig, setPracticeDrillConfig] = React.useState(null);
  const [practiceDrillOpen, setPracticeDrillOpen] = React.useState(false);

  React.useEffect(() => {
    setPracticeDrillCallback((config) => {
      setPracticeDrillConfig(config);
      setPracticeDrillOpen(true);
    });
    return () => setPracticeDrillCallback(null);
  }, []);

  // Simple context data for chat API — sparse text for unit content to stay under API Gateway limits
  const contextData = useMemo(() => {
    // Only send the current section (if known) instead of all sections
    const relevantSections = sectionId
      ? sections?.filter((s) => s.id === sectionId) || []
      : sections?.slice(0, 5) || [];

    // Build lookup maps for the serializer to resolve IDs to content
    const wordMap = dictionary
      ? Object.fromEntries(
          Object.values(dictionary)
            .filter((d) => d != null)
            .map((d) => [d.id, d]),
        )
      : {};
    const questionMap = questionBank
      ? Object.fromEntries(
          Object.values(questionBank)
            .filter((q) => q != null)
            .map((q) => [q.id, q]),
        )
      : {};
    const fileMap = files
      ? Object.fromEntries(
          Object.values(files)
            .filter((f) => f != null)
            .map((f) => [f.id, f]),
        )
      : {};

    // Parse grade data for in-progress block status
    let gradeData = {};
    if (grade?.data) {
      try {
        gradeData =
          typeof grade.data === "string" ? JSON.parse(grade.data) : grade.data;
      } catch {
        /* ignore parse errors */
      }
    }

    return {
      unit: unit
        ? {
            id: unit.id,
            name: unit.name,
            description: unit.description,
            headingContext: getHeadingContext(unit.data),
            // Sparse text with resolved word/question content and grade progress
            content: serializeLexicalToSparseText(unit.data, {
              words: wordMap,
              questions: questionMap,
              files: fileMap,
              gradeData,
            }),
          }
        : null,
      files: files
        ? Object.values(files)
            .filter((f) => f != null)
            .map((f) => ({
              id: f.id,
              name: f.name,
              description: f.description,
              mimeType: f.mimeType,
            }))
        : [],
      questionBank: questionBank
        ? Object.values(questionBank)
            .filter((q) => q != null)
            .map((q) => ({
              id: q.id,
              prompt: q.prompt,
              answer: q.answer,
            }))
        : [],
      dictionary: dictionary
        ? Object.values(dictionary)
            .filter((d) => d != null)
            .map((d) => ({
              id: d.id,
              phrase: d.phrase,
              definition: d.definition,
            }))
        : [],
      sections: relevantSections.map((s) => ({
        id: s.id,
        name: s.name,
        description: s.description,
      })),
      // Course outline from the relevant section for progression context
      courseOutline: (() => {
        const section = relevantSections.find((s) => s.courseOutline);
        if (!section?.courseOutline) return null;
        try {
          return typeof section.courseOutline === "string"
            ? JSON.parse(section.courseOutline)
            : section.courseOutline;
        } catch {
          return null;
        }
      })(),
      grade: grade
        ? {
            id: grade.id,
            complete: grade.complete,
            percentComplete: grade.percentComplete,
            accuracy: grade.accuracy,
            attempt: grade.attempt,
          }
        : null,
      studentMemory: studentMemory || null,
      sectionId: sectionId || null,
    };
  }, [
    unit,
    files,
    questionBank,
    dictionary,
    sections,
    sectionId,
    grade,
    studentMemory,
  ]);

  // Memoize the fetch function to prevent recreation on every render
  const customFetch = useCallback(
    async (url, options) => {
      console.log(
        "[ChatSidebar] Custom fetch routing to local /api/chat route, ignoring AI SDK url:",
        url,
      );

      // ── Offline: route through on-device AI ─────────────────────────
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        console.log("[ChatSidebar] Offline — routing through AIRouter");
        try {
          const { aiRouter } = await import("../offline/AIRouter");
          const requestBody = options.body ? JSON.parse(options.body) : {};
          const userMessages = requestBody.messages || [];

          // Build SSE stream from AIRouter async generator
          const stream = new ReadableStream({
            async start(controller) {
              const encoder = new TextEncoder();
              try {
                const generator = aiRouter.chat(userMessages, {
                  unitId: contextData.unit?.id || "",
                  unitName: contextData.unit?.name || "",
                  unitDescription: contextData.unit?.description || "",
                  vocabulary: contextData.dictionary || [],
                  questions: contextData.questionBank || [],
                  studentMemory: contextData.studentMemory || "",
                  gradeAccuracy: contextData.grade?.accuracy,
                });
                let fullText = "";
                for await (const chunk of generator) {
                  fullText += chunk;
                  // Emit AI SDK "data" stream protocol format
                  const event = `0:${JSON.stringify(chunk)}\n`;
                  controller.enqueue(encoder.encode(event));
                }
                // Send finish event
                const finishEvent = `d:{"finishReason":"stop"}\n`;
                controller.enqueue(encoder.encode(finishEvent));
                controller.close();
              } catch (err) {
                console.error("[ChatSidebar] Offline chat error:", err);
                const errorChunk = `0:${JSON.stringify(t("chatSidebar.offlineAiUnavailable"))}\n`;
                controller.enqueue(encoder.encode(errorChunk));
                const finishEvent = `d:{"finishReason":"stop"}\n`;
                controller.enqueue(encoder.encode(finishEvent));
                controller.close();
              }
            },
          });

          return new Response(stream, {
            status: 200,
            headers: new Headers({
              "Content-Type": "text/event-stream",
              "Cache-Control": "no-cache",
            }),
          });
        } catch (err) {
          console.error("[ChatSidebar] Failed to load AIRouter:", err);
          throw err;
        }
      }
      // ── End offline routing ─────────────────────────────────────────

      try {
        // Parse the request body from AI SDK
        const requestBody = options.body ? JSON.parse(options.body) : {};

        // Add context to the request body
        const bodyWithContext = {
          ...requestBody,
          context: contextData,
        };

        console.log("[ChatSidebar] Sending request to /api/chat:", {
          hasUnit: !!contextData.unit,
          filesCount: contextData.files?.length || 0,
          questionsCount: contextData.questionBank?.length || 0,
          wordsCount: contextData.dictionary?.length || 0,
        });

        // Call local Route Handler — no Lambda cold start, same-origin
        const response = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(bodyWithContext),
        });

        console.log("[ChatSidebar] Response received:", {
          ok: response.ok,
          status: response.status,
        });

        return response;
      } catch (error) {
        console.error("[ChatSidebar] Error in customFetch:", error);
        throw error;
      }
    },
    [contextData, t],
  );

  // Memoize the transport object to prevent recreation on every render
  // Using 'data' streamProtocol for Server-Sent Events format: "data: {...}\n\n"
  const transport = useMemo(
    () =>
      new DefaultChatTransport({
        api: "/api/chat",
        fetch: customFetch, // Use our custom fetch that routes through Amplify
        streamProtocol: "data", // SSE format with tool call support
      }),
    [customFetch],
  );

  // Register all client-side tools with experimental_tools pattern
  // These tools execute on the client where DataStore is available
  const clientSideTools = useMemo(() => {
    const tools = {};

    // List of tools that should execute client-side (have access to DataStore)
    const clientSideToolNames = [
      "search_content",
      "create_section",
      "create_unit",
      "create_assignment",
      "add_timer_to_unit",
      "create_vocabulary_word",
      "create_question",
      "list_sections",
      "list_units",
      "get_unit_details",
      "update_unit",
      "delete_assignment",
      "start_practice_drill",
    ];

    // Register each client-side tool
    toolDefinitions.forEach((toolDef) => {
      const toolName = toolDef.function.name;

      if (clientSideToolNames.includes(toolName)) {
        tools[toolName] = {
          description: toolDef.function.description,
          parameters: toolDef.function.parameters,
          execute: async (args) => {
            console.log(`[ChatSidebar] Executing ${toolName}:`, args);

            try {
              const result = await executeTool(toolName, args);
              console.log(`[ChatSidebar] ${toolName} result:`, result);
              trackChatToolUsed(assistantChat?.id, toolName, sectionId);
              return result;
            } catch (error) {
              console.error(
                `[ChatSidebar] Error executing ${toolName}:`,
                error,
              );
              return {
                success: false,
                error: error.message || `Failed to execute ${toolName}`,
              };
            }
          },
        };
      }
    });

    return tools;
  }, [assistantChat?.id, sectionId]);

  // Debounced save — coalesces rapid draft/message saves into a single write
  const pendingSaveRef = useRef(null); // { chatId, fields: { draft?, messages? } }
  const saveTimerRef = useRef(null);
  const SAVE_DEBOUNCE_MS = 1500;

  const flushSave = useCallback(async () => {
    const pending = pendingSaveRef.current;
    if (!pending) return;
    pendingSaveRef.current = null;

    try {
      const client = getAmplifyClient();
      // Fetch fresh _version to avoid conflicts
      const { data: fresh } = await client.models.AssistantChat.get({
        id: pending.chatId,
      });
      if (!fresh) {
        console.warn(
          "[ChatSidebar] Chat not found for save, skipping:",
          pending.chatId,
        );
        return;
      }
      // Optimistic version bump — subscription echo will be skipped
      if (chatVersionRef) {
        chatVersionRef.current = (fresh._version || 0) + 1;
      }
      await client.models.AssistantChat.update({
        id: pending.chatId,
        _version: fresh._version,
        ...pending.fields,
      });
    } catch (error) {
      console.error("[ChatSidebar] Error in debounced save:", error);
    }
  }, [chatVersionRef]);

  // Cleanup timer on unmount
  useEffect(() => {
    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      // Flush any pending save on unmount
      if (pendingSaveRef.current) flushSave();
    };
  }, [flushSave]);

  const enqueueSave = useCallback(
    (chatId, fields) => {
      if (!chatId) return;
      // Merge into pending save — later fields overwrite earlier ones
      if (pendingSaveRef.current?.chatId === chatId) {
        Object.assign(pendingSaveRef.current.fields, fields);
      } else {
        // Different chat or first save — flush old, start new
        if (pendingSaveRef.current) flushSave();
        pendingSaveRef.current = { chatId, fields: { ...fields } };
      }
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(flushSave, SAVE_DEBOUNCE_MS);
    },
    [flushSave],
  );

  const saveDraft = useCallback(
    (draftText, chat, currentMessages = []) => {
      if (!chat?.id) return;
      const fields = { draft: draftText };
      if (currentMessages.length > 0) {
        fields.messages = JSON.stringify(currentMessages);
      }
      enqueueSave(chat.id, fields);
    },
    [enqueueSave],
  );

  const saveMessages = useCallback(
    (msgs, chat, currentDraft) => {
      if (!chat) return;
      const clonedMessages = deepCloneMessages(msgs);
      const fields = { messages: JSON.stringify(clonedMessages) };
      if (currentDraft !== undefined) fields.draft = currentDraft;
      enqueueSave(chat.id, fields);
    },
    [deepCloneMessages, enqueueSave],
  );

  const saveFileAssociations = useCallback(async (files, chat) => {
    if (!chat) return;

    try {
      const client = getAmplifyClient();
      // Query existing associations
      const { data: currentAssociations } =
        await client.models.AssistantChatFile.list({
          filter: { chatID: { eq: chat.id } },
        });
      const currentFileIds = new Set(currentAssociations.map((a) => a.fileID));
      const uploadedFileIds = new Set(
        files.filter((f) => f.id).map((f) => f.id),
      );

      const filesToAdd = files.filter((f) => f.id && !currentFileIds.has(f.id));
      const associationsToRemove = currentAssociations.filter(
        (a) => !uploadedFileIds.has(a.fileID),
      );

      if (filesToAdd.length === 0 && associationsToRemove.length === 0) return;

      for (const association of associationsToRemove) {
        await client.models.AssistantChatFile.delete({ id: association.id });
      }

      for (const file of filesToAdd) {
        await client.models.AssistantChatFile.create({
          chatID: chat.id,
          fileID: file.id,
        });
      }
    } catch (error) {
      console.error("[ChatSidebar] Error saving file associations:", error);
    }
  }, []);

  // Nailed It detection — processes AI responses for mastery signals
  const {
    processResponse: processNailedIt,
    showCelebration,
    dismissCelebration,
    lastResult: nailedItResult,
  } = useNailedItDetection({
    onAwardXP: (xp, reason) => {
      if (!user?.username) return;
      awardXP(user.username, reason);
    },
  });

  // Use Vercel AI SDK's useChat hook with memoized transport
  const chatHookResult = useChat({
    transport,
    // Batch UI updates while a reply streams. Unthrottled, a reply with tool
    // calls updates the store faster than React allows ("Maximum update
    // depth exceeded"), which ends the chat with "AI unavailable".
    // 100ms still reads as live typing and halves the re-renders while a
    // reply streams, which keeps the rest of the page responsive.
    experimental_throttle: 100,

    // Register client-side tools using experimental_tools
    // These execute in the browser with access to DataStore
    experimental_tools: clientSideTools,

    // Automatically send when all tool results are available
    experimental_sendAutomaticallyWhen:
      lastAssistantMessageIsCompleteWithToolCalls,

    onError: (error) => {
      console.error("[ChatSidebar] Chat error:", error);
    },

    onFinish: (message) => {
      console.log("[ChatSidebar] Message finished:", message);
      // Check AI response for Nailed It signals
      const textContent =
        message?.parts
          ?.filter((p) => p.type === "text")
          .map((p) => p.text)
          .join("") || "";
      if (textContent) {
        processNailedIt(textContent);
      }
      // Report AI response received (with any tools invoked) for chat depth analytics
      const toolsUsed =
        message?.parts
          ?.filter(
            (p) => typeof p.type === "string" && p.type.startsWith("tool-"),
          )
          .map((p) => p.type.replace(/^tool-/, "")) || [];
      trackChatResponseReceived(assistantChat?.id, toolsUsed);
      // Save messages when streaming completes
      if (assistantChat) {
        saveMessages(messages, assistantChat, input);
      }
    },
  });

  // Validate hook result — flag only; the actual early-return JSX happens at
  // the end of the component, after all hooks have been called unconditionally.
  const chatInitFailed = !chatHookResult;
  if (chatInitFailed) {
    console.error("[ChatSidebar] useChat returned null/undefined!");
  }

  // Destructure all available functions from useChat API
  const {
    messages = [],
    sendMessage,
    regenerate,
    setMessages = () => {},
    error: chatError,
    status = "idle",
    stop,
    toolCalls = [],
  } = chatHookResult || {};

  // Derive loading state from useChat status
  const isLoading =
    status === "in_progress" ||
    status === "streaming" ||
    status === "submitted";

  // Chat data is only loaded when the chat id changes, so the effect reads the latest chat object from a ref
  const assistantChatRef = useRef(assistantChat);
  useEffect(() => {
    assistantChatRef.current = assistantChat;
  });

  // Load chat data when chat changes
  useEffect(() => {
    const currentChat = assistantChatRef.current;
    if (!currentChat || isLoadingChat) return;
    const chatChanged = lastChatIdRef.current !== currentChat.id;

    if (chatChanged) {
      lastChatIdRef.current = currentChat.id;

      // Load messages - ensure it's always an array
      // Messages are stored as JSON string in database
      let messagesArray = [];
      const rawMessages = currentChat.messages;
      if (Array.isArray(rawMessages)) {
        messagesArray = rawMessages;
      } else if (typeof rawMessages === "string" && rawMessages) {
        try {
          messagesArray = JSON.parse(rawMessages);
          if (!Array.isArray(messagesArray)) messagesArray = [];
        } catch (e) {
          console.error("[ChatSidebar] Failed to parse messages:", e);
          messagesArray = [];
        }
      }
      console.log(
        "[ChatSidebar] Loading messages for chat:",
        currentChat.id,
        "count:",
        messagesArray.length,
      );
      setMessages(deepCloneMessages(messagesArray));

      // Load draft (only on chat change, not version updates)
      dispatch({ type: ACTIONS.SET_INPUT, payload: currentChat.draft || "" });

      // Load files via direct list() call instead of lazy loader to avoid
      // auto-pagination (which fires 11+ separate GraphQL queries)
      const client = getAmplifyClient();
      client.models.AssistantChatFile.list({
        filter: { chatID: { eq: currentChat.id } },
      })
        .then((result) =>
          dispatch({
            type: ACTIONS.SET_UPLOADED_FILES,
            payload: result?.data || [],
          }),
        )
        .catch((err) =>
          console.error("[ChatSidebar] Error loading files:", err),
        );
    }
  }, [assistantChatId, isLoadingChat, deepCloneMessages, setMessages]);

  // Monitor messages for tool actions and execute them
  useEffect(() => {
    if (!messages || messages.length === 0) return;

    // Get the last message
    const lastMessage = messages[messages.length - 1];
    if (!lastMessage || lastMessage.role !== "assistant") return;

    // Extract tool parts with outputs
    const toolParts =
      lastMessage.parts?.filter(
        (part) =>
          part.type?.startsWith("tool-") &&
          part.state === "output-available" &&
          part.output,
      ) || [];

    if (toolParts.length === 0) return;

    // Process each tool output for actions
    toolParts.forEach((part) => {
      let output;
      try {
        output =
          typeof part.output === "string"
            ? JSON.parse(part.output)
            : part.output;
      } catch (e) {
        console.error("[ChatSidebar] Failed to parse tool output:", e);
        return;
      }

      if (!output || !output.action) return;

      const { action } = output;

      // Handle tour actions
      if (action === "start_tour" && tourContext) {
        const { tourId, mode = "tutorial" } = output;
        console.log("[ChatSidebar] Starting tour:", tourId, "mode:", mode);
        tourContext.startTour(tourId, mode);
      } else if (action === "stop_tour" && tourContext) {
        console.log("[ChatSidebar] Stopping tour");
        tourContext.stopTour();
      } else if (action === "navigate_to_tab" && tabContext?.setLeftTab) {
        const { tab } = output;
        console.log("[ChatSidebar] Navigating to tab:", tab);
        tabContext.setLeftTab(tab);
      }
      // Note: 'insert_editor_block' actions are handled by EditableBlockPreview component
    });
  }, [messages, tourContext, tabContext]);

  // Simple input change handler with debounced draft saving
  const handleInputChange = (e) => {
    const newValue = e.target.value;
    dispatch({ type: ACTIONS.SET_INPUT, payload: newValue });

    // Debounce draft saving
    if (assistantChat) {
      clearTimeout(handleInputChange.timeoutId);
      handleInputChange.timeoutId = setTimeout(() => {
        saveDraft(newValue, assistantChat, messages);
      }, 1000);
    }
  };

  // Simple submit function
  const submitMessage = useCallback(
    async (e) => {
      e?.preventDefault();
      if (!input?.trim() || !sendMessage) return;

      try {
        sendMessage({ text: input });
        dispatch({ type: ACTIONS.SET_INPUT, payload: "" });
        trackChatMessageSent(assistantChat?.id, sectionId, input.length);

        // Clear draft (debounced)
        if (assistantChat?.draft) {
          enqueueSave(assistantChat.id, { draft: "" });
        }
      } catch (error) {
        console.error("[ChatSidebar] Error sending message:", error);
      }
    },
    [input, sendMessage, assistantChat, enqueueSave, sectionId],
  );

  // Auto-scroll to bottom when messages change
  useEffect(() => {
    if (chatContainerRef.current) {
      chatContainerRef.current.scrollTop =
        chatContainerRef.current.scrollHeight;
    }
  }, [messages]);

  // Save file associations when files change
  useEffect(() => {
    if (assistantChatId && uploadedFiles) {
      saveFileAssociations(uploadedFiles, { id: assistantChatId });
    }
  }, [uploadedFiles, assistantChatId, saveFileAssociations]);

  // Note: Section data is now provided by SectionContext
  // Removed redundant Section observer to reduce subscription overhead

  // Sync document statuses from FilesContext (avoids duplicate Document.observeQuery)
  useEffect(() => {
    if (
      !filesContextDocuments ||
      Object.keys(filesContextDocuments).length === 0
    )
      return;

    const statusMap = {};
    Object.values(filesContextDocuments).forEach((doc) => {
      if (doc && doc.id) {
        statusMap[doc.id] = {
          status: doc.status,
          pageCount: doc.pageCount,
          s3Key: doc.s3Key,
          _version: doc._version,
        };
      }
    });

    dispatch({ type: ACTIONS.SET_DOCUMENT_STATUSES, payload: statusMap });
  }, [filesContextDocuments]);

  // Update document processing status when document status changes
  const documentStatusesRef = useRef({});
  useEffect(() => {
    // Only run if documentStatuses actually changed
    const statusesStr = JSON.stringify(documentStatuses);
    if (documentStatusesRef.current.str === statusesStr) return;
    documentStatusesRef.current.str = statusesStr;

    const updated = { ...documentProcessingStatus };
    let hasChanges = false;

    Object.entries(updated).forEach(([index, status]) => {
      if (status.documentId && documentStatuses[status.documentId]) {
        const docStatus = documentStatuses[status.documentId].status;
        const pageCount = documentStatuses[status.documentId].pageCount;

        // Map document status to processing status
        if (docStatus === "completed" && status.status !== "analyzed") {
          updated[index] = {
            ...status,
            status: "analyzed",
            progress: 100,
            message: pageCount
              ? t("chatSidebar.analysisCompleteWithPages", { count: pageCount })
              : t("chatSidebar.analysisComplete"),
          };
          hasChanges = true;
          trackDocumentAnalyzed(status.documentId, {
            ...(pageCount != null && { pageCount }),
          });
        } else if (docStatus === "analyzing" && status.status !== "analyzing") {
          updated[index] = {
            ...status,
            status: "analyzing",
            message: t("chatSidebar.analyzingContent"),
          };
          hasChanges = true;
        } else if (
          docStatus === "extracting" &&
          status.status !== "extracting"
        ) {
          updated[index] = {
            ...status,
            status: "extracting",
            message: t("chatSidebar.extractingText"),
          };
          hasChanges = true;
        } else if (
          docStatus === "uploaded" &&
          ["analyzing", "extracting"].includes(status.status)
        ) {
          // Document went back to uploaded - likely cancelled
          updated[index] = {
            ...status,
            status: "cancelled",
            message: t("chatSidebar.analysisCancelled"),
          };
          hasChanges = true;
        } else if (docStatus === "failed") {
          updated[index] = {
            ...status,
            status: "error",
            message: t("chatSidebar.analysisFailed"),
          };
          hasChanges = true;
        }
      }
    });

    if (hasChanges) {
      dispatch({
        type: ACTIONS.SET_DOCUMENT_PROCESSING_STATUS,
        payload: updated,
      });
    }
  }, [documentStatuses, documentProcessingStatus, t]);

  const handleDragOver = (e) => {
    e.preventDefault();
    e.stopPropagation();
    dispatch({ type: ACTIONS.SET_DRAGGING, payload: true });
  };

  const handleDragLeave = (e) => {
    e.preventDefault();
    e.stopPropagation();
    dispatch({ type: ACTIONS.SET_DRAGGING, payload: false });
  };

  const handleDrop = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    dispatch({ type: ACTIONS.SET_DRAGGING, payload: false });

    const files = Array.from(e.dataTransfer.files);
    console.log("Files dropped:", files);
    dispatch({ type: ACTIONS.ADD_UPLOADED_FILES, payload: files });
  };

  const handleFileSelect = (e) => {
    const files = Array.from(e.target.files);
    console.log("Files selected:", files);
    dispatch({ type: ACTIONS.ADD_UPLOADED_FILES, payload: files });
    files.forEach((f) =>
      trackChatFileUploaded(assistantChat?.id, f.type || "unknown"),
    );
  };

  const removeFile = (index) => {
    dispatch({ type: ACTIONS.REMOVE_UPLOADED_FILE, payload: index });
  };

  // Cancel document processing
  const cancelProcessing = async (index) => {
    const status = documentProcessingStatus[index];
    if (!status || !status.documentId) {
      console.warn("[ChatSidebar] No document ID to cancel");
      return;
    }

    try {
      console.log(
        "[ChatSidebar] Cancelling analysis for document:",
        status.documentId,
      );

      dispatch({
        type: ACTIONS.UPDATE_DOCUMENT_PROCESSING_STATUS,
        payload: {
          [index]: {
            ...documentProcessingStatus[index],
            message: t("chatSidebar.cancellingMessage"),
          },
        },
      });

      await cancelPDFAnalysis(status.documentId);

      dispatch({
        type: ACTIONS.UPDATE_DOCUMENT_PROCESSING_STATUS,
        payload: {
          [index]: {
            ...documentProcessingStatus[index],
            status: "cancelled",
            message: t("chatSidebar.analysisCancelled"),
          },
        },
      });
    } catch (error) {
      console.error("[ChatSidebar] Error cancelling analysis:", error);
      dispatch({
        type: ACTIONS.UPDATE_DOCUMENT_PROCESSING_STATUS,
        payload: {
          [index]: {
            ...documentProcessingStatus[index],
            message: t("chatSidebar.cancelFailed", { error: error.message }),
          },
        },
      });
    }
  };

  // Open vocabulary review dialog
  const openVocabularyReview = (documentId) => {
    dispatch({ type: ACTIONS.SET_REVIEW_DOCUMENT_ID, payload: documentId });
    dispatch({ type: ACTIONS.SET_VOCABULARY_REVIEW_DIALOG, payload: true });
  };

  // Handle vocabulary import completion
  const handleVocabularyImportComplete = (result) => {
    console.log("[ChatSidebar] Vocabulary import complete:", result);
    // Could show a success message or update UI
    // Optionally close the dialog after a delay
    setTimeout(() => {
      dispatch({ type: ACTIONS.SET_VOCABULARY_REVIEW_DIALOG, payload: false });
    }, 2000);
  };

  // Process documents when they're added
  const processDocument = async (file, index) => {
    if (
      file.type !== "application/pdf" &&
      file.type !==
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document" &&
      file.type !== "application/msword" &&
      file.type !== "text/plain" &&
      file.type !==
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" &&
      file.type !== "application/vnd.ms-excel" &&
      file.type !== "text/csv"
    )
      return;

    try {
      console.log("[ChatSidebar] Processing document:", file.name, { index });

      // Update status to uploading
      dispatch({
        type: ACTIONS.UPDATE_DOCUMENT_PROCESSING_STATUS,
        payload: {
          [index]: {
            status: "uploading",
            progress: 0,
            message: t("chatSidebar.uploadingDocument"),
          },
        },
      });

      // Get identity ID if not already available
      const session = await fetchAuthSession();
      const identityId = session.identityId;

      console.log("[ChatSidebar] Identity ID:", identityId);
      console.log("[ChatSidebar] Unit ID:", unit?.id);

      // Upload and analyze
      const result = await uploadAndAnalyzePDF(
        file,
        identityId,
        unit?.id,
        true, // auto-analyze
        (loaded, total) => {
          const progress = Math.round((loaded / total) * 100);
          dispatch({
            type: ACTIONS.UPDATE_DOCUMENT_PROCESSING_STATUS,
            payload: {
              [index]: {
                status: "uploading",
                progress,
                message: t("chatSidebar.uploadingProgress", { progress }),
              },
            },
          });
        },
      );

      console.log("[ChatSidebar] Upload result:", result);

      // Update status based on result - store documentId for tracking
      if (result.analysisResult && result.analysisResult.success) {
        dispatch({
          type: ACTIONS.UPDATE_DOCUMENT_PROCESSING_STATUS,
          payload: {
            [index]: {
              status: "analyzing",
              progress: 100,
              message: t("chatSidebar.documentUploadedAnalysisStarted"),
              documentId: result.documentModel?.id,
            },
          },
        });
      } else if (result.documentModel) {
        dispatch({
          type: ACTIONS.UPDATE_DOCUMENT_PROCESSING_STATUS,
          payload: {
            [index]: {
              status: "uploaded",
              progress: 100,
              message: t("chatSidebar.documentUploaded"),
              documentId: result.documentModel?.id,
            },
          },
        });
      } else {
        dispatch({
          type: ACTIONS.UPDATE_DOCUMENT_PROCESSING_STATUS,
          payload: {
            [index]: {
              status: "uploaded",
              progress: 100,
              message: t("chatSidebar.documentUploadedNoDocument"),
            },
          },
        });
      }
    } catch (error) {
      console.error("[ChatSidebar] Error processing document:", error);
      dispatch({
        type: ACTIONS.UPDATE_DOCUMENT_PROCESSING_STATUS,
        payload: {
          [index]: {
            status: "error",
            progress: 0,
            message: t("chatSidebar.errorMessage", { error: error.message }),
          },
        },
      });
    }
  };

  // The prompt effect only re-runs when the file count changes (to avoid re-prompting on status updates),
  // so it reads the latest files, statuses and processor from a ref
  const documentPromptRef = useRef({});
  useEffect(() => {
    documentPromptRef.current = {
      uploadedFiles,
      documentProcessingStatus,
      processDocument,
    };
  });

  // Detect documents and offer to process them
  const uploadedFileCount = uploadedFiles.length;
  useEffect(() => {
    const {
      uploadedFiles: pendingFiles,
      documentProcessingStatus: processingStatus,
    } = documentPromptRef.current;
    pendingFiles.forEach((file, index) => {
      if (file.type === "application/pdf" && !processingStatus[index]) {
        // Ask user if they want to process the document
        dispatch({
          type: ACTIONS.SET_CONFIRM_DIALOG,
          payload: {
            open: true,
            message: t("chatSidebar.confirmAnalyzeDocument", {
              name: file.name,
            }),
            severity: "info",
            onConfirm: () => {
              documentPromptRef.current.processDocument(file, index);
              dispatch({
                type: ACTIONS.SET_CONFIRM_DIALOG,
                payload: {
                  open: false,
                  message: "",
                  onConfirm: null,
                  severity: "info",
                },
              });
            },
            onCancel: () => {
              // Mark as declined
              dispatch({
                type: ACTIONS.UPDATE_DOCUMENT_PROCESSING_STATUS,
                payload: {
                  [index]: {
                    status: "declined",
                    progress: 0,
                    message: t("chatSidebar.analysisDeclined"),
                  },
                },
              });
              dispatch({
                type: ACTIONS.SET_CONFIRM_DIALOG,
                payload: {
                  open: false,
                  message: "",
                  onConfirm: null,
                  severity: "info",
                },
              });
            },
          },
        });
      }
    });
  }, [uploadedFileCount, unit?.id, t]);

  // Don't render until translations are ready to prevent hydration errors
  if (!ready) return null;

  if (chatInitFailed) {
    return (
      <Box sx={{ p: 2 }}>
        <Alert severity="error">{t("chatSidebar.chatInitFailure")}</Alert>
      </Box>
    );
  }

  return (
    <>
      <Box
        sx={{
          display: "flex",
          flexDirection: "column",
          height: "100%",
          minHeight: 0,
          position: "relative",
        }}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        {/* Drag overlay */}
        {isDragging && (
          <Box
            sx={{
              position: "absolute",
              height: "100%",
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              bgcolor: "primary.main",
              opacity: 0.9,
              zIndex: 1000,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              pointerEvents: "none",
            }}
          >
            <Box sx={{ textAlign: "center", color: "white" }}>
              <UploadFile sx={{ fontSize: 64, mb: 2 }} />
              <Typography variant="h6">
                {t("chatSidebar.dropFilesHere")}
              </Typography>
              <Typography variant="body2">
                {t("chatSidebar.attachFilesMessage")}
              </Typography>
            </Box>
          </Box>
        )}
        {/* Header */}
        <Paper
          elevation={0}
          sx={{
            p: 1.5,
            borderBottom: "1px solid",
            borderColor: "divider",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
          }}
        >
          <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
            {historyDrawerOpen ? (
              <>
                <HistoryIcon color="primary" />
                <Typography
                  variant="h6"
                  sx={{ fontSize: "1rem", fontWeight: 600 }}
                >
                  {t("chatSidebar.history")}
                </Typography>
              </>
            ) : (
              <>
                <ChatIcon color="primary" />
                <Typography
                  variant="h6"
                  sx={{ fontSize: "1rem", fontWeight: 600 }}
                >
                  {t("chatSidebar.aiAssistant")}
                </Typography>
              </>
            )}
          </Box>
          <Box sx={{ display: "flex", gap: 0.5 }}>
            {historyDrawerOpen ? (
              <IconButton
                size="small"
                onClick={() =>
                  dispatch({
                    type: ACTIONS.SET_HISTORY_DRAWER_OPEN,
                    payload: false,
                  })
                }
                title={t("chatSidebar.backToChat")}
                sx={{ color: "primary.main" }}
              >
                <ChatIcon fontSize="small" />
              </IconButton>
            ) : (
              <>
                <IconButton
                  size="small"
                  onClick={async () => {
                    // Save current draft before switching to history
                    if (input && assistantChat?.id) {
                      await saveDraft(input, assistantChat, messages);
                    }
                    dispatch({
                      type: ACTIONS.SET_HISTORY_DRAWER_OPEN,
                      payload: true,
                    });
                  }}
                  title={t("chatSidebar.chatHistory")}
                  sx={{ color: "primary.main" }}
                >
                  <HistoryIcon fontSize="small" />
                </IconButton>
                <IconButton
                  size="small"
                  onClick={async () => {
                    try {
                      // Step 0: Save current state if there's a current chat
                      if (
                        assistantChat?.id &&
                        (input.trim() || messages.length > 0)
                      ) {
                        console.log(
                          "[ChatSidebar] Saving current chat state before creating new chat",
                        );
                        await saveDraft(input, assistantChat, messages);
                      }

                      console.log("[ChatSidebar] Creating new chat");

                      // Clear local state
                      setMessages([]);
                      dispatch({ type: ACTIONS.RESET_FOR_NEW_CHAT });
                      trackChatSessionStarted(sectionId);

                      // Create new AssistantChat directly
                      const client = getAmplifyClient();
                      const result = await client.models.AssistantChat.create({
                        model: "gpt-4o",
                        messages: JSON.stringify([]), // messages field is AWSJSON type (string)
                        threadInstructions: "",
                        additionalInstructions: "",
                      });

                      console.log("[ChatSidebar] Create result:", result);

                      if (result.errors && result.errors.length > 0) {
                        console.error(
                          "[ChatSidebar] Errors creating chat:",
                          result.errors,
                        );
                        throw new Error(result.errors[0].message);
                      }

                      if (!result.data) {
                        console.error(
                          "[ChatSidebar] No data returned from create. Full result:",
                          JSON.stringify(result, null, 2),
                        );
                        throw new Error(
                          "Failed to create chat - no data returned. Check that backend is deployed and accessible.",
                        );
                      }

                      console.log(
                        "[ChatSidebar] Created new chat:",
                        result.data.id,
                        "at:",
                        result.data.createdAt,
                      );

                      // ChatContext subscription will pick up the new chat automatically
                    } catch (error) {
                      console.error(
                        "[ChatSidebar] Error creating new chat:",
                        error,
                      );
                      alert(t("chatSidebar.createNewChatFailed"));
                    }
                  }}
                  title={t("chatSidebar.newChat")}
                  sx={{ color: "success.main" }}
                >
                  <AddIcon fontSize="small" />
                </IconButton>
                <IconButton
                  size="small"
                  onClick={async () => {
                    // Archive current chat by marking it archived
                    // ChatContext will detect this and create a new chat automatically
                    if (assistantChat?.id && !isLoadingChat) {
                      try {
                        // Mark current chat as archived
                        const client = getAmplifyClient();
                        // Flush pending debounced saves before archiving
                        await flushSave();
                        const { data: freshChat } =
                          await client.models.AssistantChat.get({
                            id: assistantChat.id,
                          });
                        await client.models.AssistantChat.update({
                          id: assistantChat.id,
                          archived: true,
                          _version: freshChat?._version,
                        });
                        console.log(
                          "[ChatSidebar] Chat archived - ChatContext will create new chat",
                        );

                        // Clear local state
                        setMessages([]);
                        dispatch({ type: ACTIONS.RESET_FOR_NEW_CHAT });
                      } catch (error) {
                        console.error(
                          "[ChatSidebar] Error archiving chat:",
                          error,
                        );
                      }
                    }
                  }}
                  title={t("chatSidebar.archiveChat")}
                  sx={{ color: "warning.main" }}
                >
                  <ArchiveIcon fontSize="small" />
                </IconButton>
              </>
            )}
            {onClose && (
              <IconButton
                size="small"
                onClick={onClose}
                aria-label={t("chatSidebar.close")}
                data-testid="chat-close-button"
              >
                <CloseIcon fontSize="small" />
              </IconButton>
            )}
          </Box>
        </Paper>

        {/* Messages */}
        <Box
          sx={{
            flex: 1,
            display: "flex",
            flexDirection: "column",
            bgcolor: "background.default",
            minHeight: 0,
            overflow: "hidden",
          }}
        >
          {chatError && !historyDrawerOpen && (
            <Box
              role="alert"
              data-testid="chat-error-message"
              sx={{
                display: "flex",
                alignItems: "flex-start",
                gap: 1,
                p: 1.5,
              }}
            >
              <BotAvatar
                size={40}
                style={botAvatarConfig.style}
                overrides={botAvatarOverrides}
              />
              <Box
                sx={{
                  flex: 1,
                  maxWidth: "85%",
                  p: 1.5,
                  borderRadius: "1rem",
                  borderBottomLeftRadius: "0.25rem",
                  bgcolor: "custom.chatBubbleAssistant",
                  color: "text.primary",
                  border: 1,
                  borderColor: "divider",
                }}
              >
                <Typography variant="body2" sx={{ mb: 1 }}>
                  {getChatErrorMessage(chatError, t)}
                </Typography>
                <Button
                  size="small"
                  variant="outlined"
                  onClick={() => void regenerate()}
                >
                  {t("chatSidebar.refreshAI")}
                </Button>
              </Box>
            </Box>
          )}

          {historyDrawerOpen ? (
            /* Show chat history list */
            <Box sx={{ p: 2 }}>
              {isLoadingChat && chatHistories.length === 0 ? (
                <Box sx={{ display: "flex", justifyContent: "center", p: 3 }}>
                  <Skeleton
                    variant="rectangular"
                    width="100%"
                    height={60}
                    sx={{ borderRadius: 1 }}
                  />
                </Box>
              ) : chatHistories.length === 0 ? (
                <Box
                  sx={{
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    justifyContent: "center",
                    height: "100%",
                    color: "text.secondary",
                    textAlign: "center",
                    p: 3,
                  }}
                >
                  <HistoryIcon sx={{ fontSize: 48, mb: 2, opacity: 0.3 }} />
                  <Typography variant="body2">
                    {t("chatSidebar.noHistoryAvailable")}
                  </Typography>
                </Box>
              ) : (
                <>
                  {/* Active Chats */}
                  {chatHistories.filter((h) => !h.archived).length > 0 && (
                    <>
                      <Typography
                        variant="subtitle2"
                        sx={{
                          px: 2,
                          py: 1,
                          color: "text.secondary",
                          fontWeight: 600,
                        }}
                      >
                        {t("chatSidebar.activeChats")}
                      </Typography>
                      <List sx={{ p: 0 }}>
                        {chatHistories
                          .filter((h) => !h.archived)
                          .map((history, index) => {
                            console.log(
                              "[ChatSidebar] Rendering chat history:",
                              history.id,
                              history,
                            );
                            const isActive = assistantChat?.id === history.id;
                            const isArchived = history.archived;
                            let historyMessages = [];
                            let historyDraft = "";
                            try {
                              // Ensure messages is always an array (stored as JSON string in DB)
                              const rawMessages = history?.messages;
                              if (Array.isArray(rawMessages)) {
                                historyMessages = rawMessages;
                              } else if (
                                typeof rawMessages === "string" &&
                                rawMessages
                              ) {
                                historyMessages = JSON.parse(rawMessages);
                                if (!Array.isArray(historyMessages))
                                  historyMessages = [];
                              }
                              historyDraft = history?.draft || "";
                            } catch (err) {
                              console.error(
                                "[ChatSidebar] Error parsing messages:",
                                err,
                              );
                              historyMessages = [];
                            }
                            const messageCount = historyMessages.length;
                            const firstUserMessage = historyMessages.find(
                              (m) => m.role === "user",
                            );
                            console.log(
                              "First user message for history",
                              history.id,
                              ":",
                              firstUserMessage,
                              historyMessages,
                            );
                            // Extract text from message.parts array (AI SDK v6 format)
                            let preview =
                              historyDraft || t("chatSidebar.emptyChat");
                            if (
                              firstUserMessage?.parts &&
                              Array.isArray(firstUserMessage.parts)
                            ) {
                              preview = firstUserMessage.parts
                                .filter((p) => p.type === "text")
                                .map((p) => p.text)
                                .join("");
                            }
                            const displayPreview =
                              typeof preview === "string"
                                ? preview
                                : JSON.stringify(preview);
                            const createdAt = history.createdAt
                              ? new Date(history.createdAt).toLocaleDateString()
                              : t("chatSidebar.unknown");

                            return (
                              <React.Fragment key={history.id}>
                                <ListItemButton
                                  onClick={async () => {
                                    if (assistantChat && input.trim()) {
                                      try {
                                        // Flush + save draft with fresh _version before switching
                                        await flushSave();
                                        const client = getAmplifyClient();
                                        const { data: freshChat } =
                                          await client.models.AssistantChat.get(
                                            { id: assistantChat.id },
                                          );
                                        await client.models.AssistantChat.update(
                                          {
                                            id: assistantChat.id,
                                            draft: input,
                                            _version: freshChat?._version,
                                          },
                                        );
                                      } catch (error) {
                                        console.error(
                                          "[ChatSidebar] Error saving draft:",
                                          error,
                                        );
                                      }
                                    }
                                    if (tabContext?.switchToChat) {
                                      tabContext.switchToChat(history.id);
                                    } else {
                                      setCurrentChat(history);
                                      setMessages(
                                        JSON.parse(
                                          JSON.stringify(historyMessages),
                                        ),
                                      );
                                      dispatch({
                                        type: ACTIONS.SET_INPUT,
                                        payload: historyDraft || "",
                                      });
                                    }
                                    dispatch({
                                      type: ACTIONS.SET_HISTORY_DRAWER_OPEN,
                                      payload: false,
                                    });
                                    console.log(
                                      "[ChatSidebar] Switching to chat history:",
                                      history.id,
                                    );
                                  }}
                                  selected={isActive}
                                  sx={{
                                    borderRadius: 1,
                                    mb: 0.5,
                                    bgcolor: isActive
                                      ? "primary.light"
                                      : "transparent",
                                    "&:hover": {
                                      bgcolor: isActive
                                        ? "primary.light"
                                        : "action.hover",
                                    },
                                  }}
                                >
                                  <ListItemText
                                    primary={
                                      <Typography
                                        variant="body2"
                                        sx={{
                                          fontWeight: isActive ? 600 : 400,
                                          overflow: "hidden",
                                          textOverflow: "ellipsis",
                                          whiteSpace: "nowrap",
                                        }}
                                      >
                                        {displayPreview.substring(0, 50)}
                                        {displayPreview.length > 50
                                          ? "..."
                                          : ""}
                                      </Typography>
                                    }
                                    secondary={
                                      <Typography
                                        variant="caption"
                                        color="text.secondary"
                                      >
                                        {isArchived
                                          ? t(
                                              "chatSidebar.historyMetaArchived",
                                              {
                                                count: messageCount,
                                                createdAt,
                                              },
                                            )
                                          : t("chatSidebar.historyMeta", {
                                              count: messageCount,
                                              createdAt,
                                            })}
                                      </Typography>
                                    }
                                  />
                                </ListItemButton>
                                {index < chatHistories.length - 1 && (
                                  <Divider sx={{ my: 0.5 }} />
                                )}
                              </React.Fragment>
                            );
                          })}
                      </List>
                    </>
                  )}

                  {/* Archived Chats */}
                  {chatHistories.filter((h) => h.archived).length > 0 && (
                    <>
                      <Typography
                        variant="subtitle2"
                        sx={{
                          px: 2,
                          py: 1,
                          mt: 2,
                          color: "text.secondary",
                          fontWeight: 600,
                        }}
                      >
                        {t("chatSidebar.archivedChats")}
                      </Typography>
                      <List sx={{ p: 0 }}>
                        {chatHistories
                          .filter((h) => h.archived)
                          .map((history, index) => {
                            const isActive = assistantChat?.id === history.id;
                            const isLegacy = !history.assistantID;
                            let historyMessages = [];
                            let historyDraft = "";
                            try {
                              // Ensure messages is always an array (stored as JSON string in DB)
                              const rawMessages = history?.messages;
                              if (Array.isArray(rawMessages)) {
                                historyMessages = rawMessages;
                              } else if (
                                typeof rawMessages === "string" &&
                                rawMessages
                              ) {
                                historyMessages = JSON.parse(rawMessages);
                                if (!Array.isArray(historyMessages))
                                  historyMessages = [];
                              }
                              historyDraft = history?.draft || "";
                            } catch (err) {
                              console.error(
                                "[ChatSidebar] Error parsing messages:",
                                err,
                              );
                              historyMessages = [];
                            }
                            const messageCount = historyMessages.length;
                            const firstUserMessage = historyMessages.find(
                              (m) => m.role === "user",
                            );
                            // Extract text from message.parts array (AI SDK v6 format)
                            let preview =
                              historyDraft || t("chatSidebar.emptyChat");
                            if (
                              firstUserMessage?.parts &&
                              Array.isArray(firstUserMessage.parts)
                            ) {
                              preview = firstUserMessage.parts
                                .filter((p) => p.type === "text")
                                .map((p) => p.text)
                                .join("");
                            }
                            const displayPreview =
                              typeof preview === "string"
                                ? preview
                                : JSON.stringify(preview);
                            const createdAt = history.createdAt
                              ? new Date(history.createdAt).toLocaleDateString()
                              : t("chatSidebar.unknown");

                            return (
                              <React.Fragment key={history.id}>
                                <ListItemButton
                                  onClick={async () => {
                                    if (tabContext?.switchToChat) {
                                      tabContext.switchToChat(history.id);
                                    } else {
                                      setCurrentChat(history);
                                      setMessages(
                                        JSON.parse(
                                          JSON.stringify(historyMessages),
                                        ),
                                      );
                                      dispatch({
                                        type: ACTIONS.SET_INPUT,
                                        payload: historyDraft || "",
                                      });
                                    }
                                    dispatch({
                                      type: ACTIONS.SET_HISTORY_DRAWER_OPEN,
                                      payload: false,
                                    });
                                    console.log(
                                      "[ChatSidebar] Switching to archived chat:",
                                      history.id,
                                    );
                                  }}
                                  selected={isActive}
                                  sx={{
                                    borderRadius: 1,
                                    mb: 0.5,
                                    bgcolor: isActive
                                      ? "primary.light"
                                      : "transparent",
                                    "&:hover": {
                                      bgcolor: isActive
                                        ? "primary.light"
                                        : "action.hover",
                                    },
                                    opacity: 0.7,
                                  }}
                                >
                                  <ListItemText
                                    primary={
                                      <Typography
                                        variant="body2"
                                        sx={{
                                          fontWeight: isActive ? 600 : 400,
                                          overflow: "hidden",
                                          textOverflow: "ellipsis",
                                          whiteSpace: "nowrap",
                                        }}
                                      >
                                        {displayPreview.substring(0, 50)}
                                        {displayPreview.length > 50
                                          ? "..."
                                          : ""}
                                      </Typography>
                                    }
                                    secondary={
                                      <Typography
                                        variant="caption"
                                        color="text.secondary"
                                      >
                                        {isLegacy
                                          ? t("chatSidebar.historyMetaLegacy", {
                                              count: messageCount,
                                              createdAt,
                                            })
                                          : t("chatSidebar.historyMeta", {
                                              count: messageCount,
                                              createdAt,
                                            })}
                                      </Typography>
                                    }
                                  />
                                  <Tooltip
                                    title={
                                      isLegacy
                                        ? t("chatSidebar.cannotUnarchiveLegacy")
                                        : t("chatSidebar.unarchiveChat")
                                    }
                                  >
                                    <span>
                                      <IconButton
                                        size="small"
                                        onClick={async (e) => {
                                          e.stopPropagation();
                                          if (history.assistantID) {
                                            try {
                                              const client = getAmplifyClient();
                                              const { data: freshHistory } =
                                                await client.models.AssistantChat.get(
                                                  { id: history.id },
                                                );
                                              await client.models.AssistantChat.update(
                                                {
                                                  id: history.id,
                                                  archived: false,
                                                  _version:
                                                    freshHistory?._version,
                                                },
                                              );
                                              console.log(
                                                "[ChatSidebar] Unarchived chat:",
                                                history.id,
                                              );
                                            } catch (error) {
                                              console.error(
                                                "[ChatSidebar] Error unarchiving chat:",
                                                error,
                                              );
                                            }
                                          } else {
                                            console.warn(
                                              "[ChatSidebar] Cannot unarchive legacy chat",
                                            );
                                          }
                                        }}
                                        disabled={isLegacy}
                                        sx={{ opacity: isLegacy ? 0.3 : 1 }}
                                      >
                                        <UnarchiveIcon fontSize="small" />
                                      </IconButton>
                                    </span>
                                  </Tooltip>
                                </ListItemButton>
                                {index <
                                  chatHistories.filter((h) => h.archived)
                                    .length -
                                    1 && <Divider sx={{ my: 0.5 }} />}
                              </React.Fragment>
                            );
                          })}
                      </List>
                    </>
                  )}
                </>
              )}
            </Box>
          ) : (
            /* Show normal chat messages with virtualization */
            <VirtualizedMessageList
              key={assistantChat ? assistantChat.id : "no-history"}
              messages={messages}
              useLexicalRenderer={true}
              data-testid="chat-messages"
              renderMessage={(message, index) => {
                // Extract text content from message.parts (AI SDK v6 format)
                let textContent = "";
                if (message.parts && Array.isArray(message.parts)) {
                  textContent = message.parts
                    .filter((part) => part.type === "text")
                    .map((part) => part.text)
                    .join("");
                }

                // Extract tool invocations from message.parts
                const toolParts =
                  message.parts?.filter((part) =>
                    // eslint-disable-next-line i18next/no-literal-string -- message part type prefix
                    part.type?.startsWith("tool-"),
                  ) || [];

                return (
                  <Box
                    key={message.id || `message-${index}`}
                    sx={{ width: "100%", mb: 1 }}
                  >
                    {/* Render text content in speech bubble */}
                    {textContent && (
                      <Box
                        sx={{
                          display: "flex",
                          alignItems: "flex-start",
                          gap: 1,
                          ...(message.role === "user"
                            ? { justifyContent: "flex-end" }
                            : {}),
                        }}
                      >
                        {message.role === "assistant" && (
                          <BotAvatar
                            size={48}
                            style={botAvatarConfig.style}
                            overrides={botAvatarOverrides}
                          />
                        )}
                        <Box
                          className={
                            message.role === "user" ? "user" : "assistant"
                          }
                          data-role={message.role}
                          {...(message.role === "assistant"
                            ? // eslint-disable-next-line i18next/no-literal-string -- tour target id
                              { "data-tour": "ai-message" }
                            : // eslint-disable-next-line i18next/no-literal-string -- tour target id
                              { "data-tour": "user-message" })}
                          sx={{
                            m: 0.75,
                            p: "0.75rem 1rem",
                            borderRadius: "1rem",
                            maxWidth: "85%",
                            wordWrap: "break-word",
                            ...(message.role === "user"
                              ? {
                                  background:
                                    "linear-gradient(135deg, #667eea 0%, #764ba2 100%)",
                                  color: "white",
                                  alignSelf: "flex-end",
                                  marginLeft: "auto",
                                  borderBottomRightRadius: "0.25rem",
                                }
                              : {
                                  bgcolor: "custom.chatBubbleAssistant",
                                  color: "text.primary",
                                  alignSelf: "flex-start",
                                  borderBottomLeftRadius: "0.25rem",
                                  border: 1,
                                  borderColor: "divider",
                                  position: "relative",
                                  pr: 6,
                                  pb: 4,
                                }),
                          }}
                        >
                          <LexicalMessageRenderer
                            content={textContent}
                            isStreaming={message.isStreaming || false}
                          />

                          {/* AI Feedback Widget for assistant messages with text */}
                          {message.role === "assistant" && (
                            <Box
                              sx={{ position: "absolute", bottom: 4, right: 4 }}
                            >
                              <AIFeedbackWidget
                                contentType="CHAT_MESSAGE"
                                messageId={message.id}
                                generatedContent={textContent}
                                model={message.model}
                                unitId={unit?.id}
                                sessionId={assistantChat?.id}
                                metadata={{
                                  unitName: unit?.name,
                                }}
                              />
                            </Box>
                          )}
                        </Box>
                      </Box>
                    )}

                    {/* Render tool invocations at full width, outside speech bubbles */}
                    {toolParts.map((part, toolIdx) => {
                      const callId = part.toolCallId;
                      // Extract tool name from type (e.g., 'tool-search_content' -> 'search_content')
                      const toolName =
                        // eslint-disable-next-line i18next/no-literal-string -- message part type prefix
                        part.type?.replace("tool-", "") ||
                        part.toolName ||
                        t("chatSidebar.unknown");

                      if (
                        toolName === "update_assignment_due_date" &&
                        part.state === "output-available" &&
                        part.output?.action === "confirm_assignment_due_date"
                      ) {
                        return (
                          <AssignmentDueDateProposal
                            key={callId}
                            proposal={part.output}
                          />
                        );
                      }

                      // Render tool parts based on specific tool names
                      if (toolName === "search_content") {
                        const executionState = toolExecutionStates[callId];
                        let parsedOutput = null;

                        if (part.state === "output-available" && part.output) {
                          try {
                            parsedOutput =
                              typeof part.output === "string"
                                ? JSON.parse(part.output)
                                : part.output;
                          } catch (e) {
                            console.error(
                              "[ChatSidebar] Failed to parse search output:",
                              e,
                            );
                          }
                        }

                        return (
                          <Box
                            key={callId || toolIdx}
                            sx={{
                              width: "100%",
                              mb: 2,
                              p: 2,
                              bgcolor: "background.paper",
                              borderRadius: 2,
                              border: "1px solid",
                              borderColor:
                                part.state === "output-error"
                                  ? "error.main"
                                  : "divider",
                              boxShadow: 1,
                            }}
                          >
                            <Box
                              sx={{
                                display: "flex",
                                alignItems: "center",
                                gap: 1,
                                mb: 1.5,
                              }}
                            >
                              <Typography
                                variant="body2"
                                sx={{ fontWeight: 600, color: "primary.main" }}
                              >
                                {t("chatSidebar.searchResultsHeader")}
                              </Typography>
                              {executionState === "executing" && (
                                <Skeleton
                                  variant="circular"
                                  width={16}
                                  height={16}
                                />
                              )}
                            </Box>

                            {part.state === "input-streaming" && (
                              <Typography
                                variant="caption"
                                sx={{
                                  display: "block",
                                  fontStyle: "italic",
                                  color: "text.secondary",
                                }}
                              >
                                {t("chatSidebar.preparingSearch")}
                              </Typography>
                            )}

                            {part.state === "input-available" && (
                              <Typography
                                variant="body2"
                                sx={{
                                  color: "text.secondary",
                                  mb: 1,
                                  fontStyle: "italic",
                                }}
                              >
                                {t("chatSidebar.searchingFor", {
                                  query: part.input?.query,
                                })}
                              </Typography>
                            )}

                            {part.state === "output-available" &&
                              parsedOutput && (
                                <Box sx={{ width: "100%" }}>
                                  {parsedOutput.success ? (
                                    <>
                                      <Typography
                                        variant="body2"
                                        sx={{
                                          color: "success.dark",
                                          mb: 2,
                                          fontWeight: 500,
                                        }}
                                      >
                                        {t("chatSidebar.foundResults", {
                                          count:
                                            parsedOutput.results?.length || 0,
                                        })}
                                      </Typography>
                                      <SearchResults
                                        results={parsedOutput.results || []}
                                        unitId={unit?.id}
                                        searchQuery={part.input?.query || ""}
                                        tabHandlers={tabContext}
                                        onInsertWord={handleInsertWord}
                                        onInsertQuestion={handleInsertQuestion}
                                        onFocusItem={handleFocusItem}
                                      />
                                    </>
                                  ) : (
                                    <Typography
                                      variant="body2"
                                      sx={{ color: "error.main" }}
                                    >
                                      {parsedOutput.error ||
                                        t("chatSidebar.searchFailed")}
                                    </Typography>
                                  )}
                                </Box>
                              )}

                            {part.state === "output-error" && (
                              <Typography
                                variant="caption"
                                sx={{
                                  display: "block",
                                  color: "error.main",
                                  wordBreak: "break-word",
                                  overflowWrap: "break-word",
                                  whiteSpace: "normal",
                                }}
                              >
                                {t("chatSidebar.errorWithMark", {
                                  error: part.errorText,
                                })}
                              </Typography>
                            )}
                          </Box>
                        );
                      }

                      // Handle create_section tool
                      if (toolName === "create_section") {
                        return (
                          <Box
                            key={callId || toolIdx}
                            sx={{
                              width: "100%",
                              mb: 1,
                              p: 1,
                              bgcolor: "transparent",
                              borderLeft: "2px solid",
                              borderColor:
                                part.state === "output-error"
                                  ? "error.main"
                                  : "grey.400",
                              fontSize: "0.8rem",
                              color: "text.secondary",
                              overflow: "hidden",
                              overflowWrap: "break-word",
                              wordBreak: "break-word",
                            }}
                          >
                            <Typography
                              variant="caption"
                              sx={{
                                fontWeight: 600,
                                display: "block",
                                mb: 0.5,
                                color: "text.primary",
                              }}
                            >
                              {t("chatSidebar.createSection")}
                            </Typography>

                            {part.state === "input-streaming" && (
                              <Typography
                                variant="caption"
                                sx={{ display: "block", fontStyle: "italic" }}
                              >
                                {t("chatSidebar.preparing")}
                              </Typography>
                            )}

                            {part.state === "input-available" && (
                              <Typography
                                variant="caption"
                                sx={{
                                  display: "block",
                                  wordBreak: "break-word",
                                  overflowWrap: "break-word",
                                  whiteSpace: "normal",
                                }}
                              >
                                {t("chatSidebar.quotedName", {
                                  name: part.input?.name,
                                })}
                              </Typography>
                            )}

                            {part.state === "output-available" && (
                              <Typography
                                variant="caption"
                                sx={{
                                  display: "block",
                                  color: "success.dark",
                                  wordBreak: "break-word",
                                  overflowWrap: "break-word",
                                  whiteSpace: "normal",
                                }}
                              >
                                {t("chatSidebar.successWithMark", {
                                  message:
                                    part.output?.message ||
                                    t("chatSidebar.created"),
                                })}
                              </Typography>
                            )}

                            {part.state === "output-error" && (
                              <Typography
                                variant="caption"
                                sx={{
                                  display: "block",
                                  color: "error.main",
                                  wordBreak: "break-word",
                                  overflowWrap: "break-word",
                                  whiteSpace: "normal",
                                }}
                              >
                                {t("chatSidebar.errorWithMark", {
                                  error: part.errorText,
                                })}
                              </Typography>
                            )}
                          </Box>
                        );
                      }

                      // Handle block insertion tools (quiz, answer, meaning-association, custom-answer, content)
                      if (
                        /* eslint-disable i18next/no-literal-string -- tool name identifiers */
                        [
                          "insert_quiz",
                          "insert_answer_block",
                          "insert_meaning_association",
                          "insert_custom_answer",
                          "insert_content_block",
                        ].includes(toolName)
                        /* eslint-enable i18next/no-literal-string */
                      ) {
                        // Parse output to get block data
                        let parsedOutput = null;
                        if (part.state === "output-available" && part.output) {
                          try {
                            parsedOutput =
                              typeof part.output === "string"
                                ? JSON.parse(part.output)
                                : part.output;
                          } catch (e) {
                            console.error(
                              "[ChatSidebar] Failed to parse block output:",
                              e,
                            );
                          }
                        }

                        return (
                          <Box
                            key={callId || toolIdx}
                            sx={{
                              width: "100%",
                              maxWidth: "85%",
                              mb: 2,
                              overflow: "hidden",
                              overflowWrap: "break-word",
                              wordBreak: "break-word",
                            }}
                          >
                            {part.state === "input-streaming" && (
                              <Typography
                                variant="caption"
                                sx={{
                                  display: "block",
                                  fontStyle: "italic",
                                  color: "text.secondary",
                                }}
                              >
                                {t("chatSidebar.preparingBlock")}
                              </Typography>
                            )}

                            {part.state === "input-available" && (
                              <Typography
                                variant="caption"
                                sx={{
                                  display: "block",
                                  color: "text.secondary",
                                }}
                              >
                                {t("chatSidebar.creatingBlock", {
                                  blockType: toolName
                                    .replace("insert_", "")
                                    .replace(/_/g, " "),
                                })}
                              </Typography>
                            )}

                            {part.state === "output-available" &&
                              parsedOutput && (
                                <EditableBlockPreview
                                  toolOutput={parsedOutput}
                                  onInsert={handleInsertEditedBlock}
                                  onUndoInsert={handleUndoInsertedBlock}
                                  onReject={() =>
                                    console.log(
                                      "[ChatSidebar] Block insert rejected",
                                    )
                                  }
                                />
                              )}

                            {part.state === "output-error" && (
                              <Box
                                sx={{
                                  p: 2,
                                  bgcolor: "error.light",
                                  borderRadius: 1,
                                  color: "error.dark",
                                  wordBreak: "break-word",
                                  overflowWrap: "break-word",
                                }}
                              >
                                <Typography
                                  variant="body2"
                                  sx={{
                                    wordBreak: "break-word",
                                    overflowWrap: "break-word",
                                    whiteSpace: "normal",
                                  }}
                                >
                                  {t("chatSidebar.errorCreatingBlock", {
                                    error: part.errorText,
                                  })}
                                </Typography>
                              </Box>
                            )}
                          </Box>
                        );
                      }

                      // Handle create_recording_script tool
                      if (toolName === "create_recording_script") {
                        let parsedOutput = null;
                        if (part.state === "output-available" && part.output) {
                          try {
                            parsedOutput =
                              typeof part.output === "string"
                                ? JSON.parse(part.output)
                                : part.output;
                          } catch (e) {
                            console.error(
                              "[ChatSidebar] Failed to parse recording script output:",
                              e,
                            );
                          }
                        }

                        return (
                          <Box
                            key={callId || toolIdx}
                            sx={{
                              width: "100%",
                              mb: 2,
                              overflow: "hidden",
                              overflowWrap: "break-word",
                              wordBreak: "break-word",
                            }}
                          >
                            {part.state === "input-streaming" && (
                              <Typography
                                variant="caption"
                                sx={{
                                  display: "block",
                                  fontStyle: "italic",
                                  color: "text.secondary",
                                }}
                              >
                                {t("chatSidebar.generatingRecordingScript")}
                              </Typography>
                            )}

                            {part.state === "input-available" && (
                              <Typography
                                variant="caption"
                                sx={{
                                  display: "block",
                                  color: "text.secondary",
                                }}
                              >
                                {t("chatSidebar.creatingRecordingScript", {
                                  preset: part.input?.preset,
                                })}
                              </Typography>
                            )}

                            {part.state === "output-available" &&
                              parsedOutput && (
                                <RecordingScriptPreview
                                  toolOutput={parsedOutput}
                                  unitId={unit?.id}
                                  owner={user?.username}
                                  identityId={user?.identityId}
                                />
                              )}

                            {part.state === "output-error" && (
                              <Box
                                sx={{
                                  p: 2,
                                  bgcolor: "error.light",
                                  borderRadius: 1,
                                  color: "error.dark",
                                }}
                              >
                                <Typography variant="body2">
                                  {t(
                                    "chatSidebar.errorCreatingRecordingScript",
                                    {
                                      error: part.errorText,
                                    },
                                  )}
                                </Typography>
                              </Box>
                            )}
                          </Box>
                        );
                      }

                      // Handle generate_unit_content tool (deprecated - kept for backwards compatibility)
                      if (toolName === "generate_unit_content") {
                        return (
                          <Box
                            key={callId || toolIdx}
                            sx={{
                              width: "100%",
                              mb: 1,
                              p: 1,
                              bgcolor: "transparent",
                              borderLeft: "2px solid",
                              borderColor:
                                part.state === "output-error"
                                  ? "error.main"
                                  : "grey.400",
                              fontSize: "0.8rem",
                              color: "text.secondary",
                              overflow: "hidden",
                              overflowWrap: "break-word",
                              wordBreak: "break-word",
                            }}
                          >
                            <Typography
                              variant="caption"
                              sx={{
                                fontWeight: 600,
                                display: "block",
                                mb: 0.5,
                                color: "text.primary",
                              }}
                            >
                              {t("chatSidebar.generateContent")}
                            </Typography>

                            {part.state === "input-streaming" && (
                              <Typography
                                variant="caption"
                                sx={{ display: "block", fontStyle: "italic" }}
                              >
                                {t("chatSidebar.preparing")}
                              </Typography>
                            )}

                            {part.state === "input-available" && (
                              <Typography
                                variant="caption"
                                sx={{
                                  display: "block",
                                  wordBreak: "break-word",
                                  overflowWrap: "break-word",
                                  whiteSpace: "normal",
                                }}
                              >
                                {t("chatSidebar.contentTypeAndTopic", {
                                  contentType: part.input?.contentType,
                                  topic: part.input?.topic,
                                })}
                              </Typography>
                            )}

                            {part.state === "output-available" && (
                              <Typography
                                variant="caption"
                                sx={{
                                  display: "block",
                                  color: "success.dark",
                                  wordBreak: "break-word",
                                  overflowWrap: "break-word",
                                  whiteSpace: "normal",
                                }}
                              >
                                {t("chatSidebar.successWithMark", {
                                  message:
                                    part.output?.message ||
                                    t("chatSidebar.ready"),
                                })}
                              </Typography>
                            )}

                            {part.state === "output-error" && (
                              <Typography
                                variant="caption"
                                sx={{
                                  display: "block",
                                  color: "error.main",
                                  wordBreak: "break-word",
                                  overflowWrap: "break-word",
                                  whiteSpace: "normal",
                                }}
                              >
                                {t("chatSidebar.errorWithMark", {
                                  error: part.errorText,
                                })}
                              </Typography>
                            )}
                          </Box>
                        );
                      }

                      // Handle generate_quiz_questions tool
                      if (toolName === "generate_quiz_questions") {
                        return (
                          <Box
                            key={callId || toolIdx}
                            sx={{
                              width: "100%",
                              mb: 1,
                              p: 1,
                              bgcolor: "transparent",
                              borderLeft: "2px solid",
                              borderColor:
                                part.state === "output-error"
                                  ? "error.main"
                                  : "primary.main",
                              fontSize: "0.8rem",
                              color: "text.secondary",
                              overflow: "hidden",
                              overflowWrap: "break-word",
                              wordBreak: "break-word",
                            }}
                          >
                            <Typography
                              variant="caption"
                              sx={{
                                fontWeight: 600,
                                display: "block",
                                mb: 0.5,
                                color: "text.primary",
                              }}
                            >
                              {t("chatSidebar.generateQuizQuestions")}
                            </Typography>

                            {part.state === "input-streaming" && (
                              <Typography
                                variant="caption"
                                sx={{ display: "block", fontStyle: "italic" }}
                              >
                                {t("chatSidebar.preparing")}
                              </Typography>
                            )}

                            {part.state === "input-available" && (
                              <Typography
                                variant="caption"
                                sx={{
                                  display: "block",
                                  wordBreak: "break-word",
                                  overflowWrap: "break-word",
                                  whiteSpace: "normal",
                                }}
                              >
                                {t("chatSidebar.quizQuestionsSummary", {
                                  topic: part.input?.topic,
                                  count: part.input?.count,
                                  questionType: part.input?.questionType,
                                  difficulty: part.input?.difficulty,
                                })}
                              </Typography>
                            )}

                            {part.state === "output-available" && (
                              <Typography
                                variant="caption"
                                sx={{
                                  display: "block",
                                  color: "success.dark",
                                  wordBreak: "break-word",
                                  overflowWrap: "break-word",
                                  whiteSpace: "normal",
                                }}
                              >
                                {t("chatSidebar.successWithMark", {
                                  message:
                                    part.output?.message ||
                                    t("chatSidebar.generatedQuestions", {
                                      count:
                                        part.output?.questionsGenerated ||
                                        part.input?.count,
                                    }),
                                })}
                              </Typography>
                            )}

                            {part.state === "output-error" && (
                              <Typography
                                variant="caption"
                                sx={{
                                  display: "block",
                                  color: "error.main",
                                  wordBreak: "break-word",
                                  overflowWrap: "break-word",
                                  whiteSpace: "normal",
                                }}
                              >
                                {t("chatSidebar.errorWithMark", {
                                  error: part.errorText,
                                })}
                              </Typography>
                            )}
                          </Box>
                        );
                      }

                      // Handle dynamic or unknown tools
                      return (
                        <Box
                          key={callId || toolIdx}
                          sx={{
                            width: "100%",
                            mb: 1,
                            p: 1,
                            bgcolor: "transparent",
                            borderLeft: "2px solid",
                            borderColor:
                              part.state === "output-error"
                                ? "error.main"
                                : "grey.400",
                            fontSize: "0.8rem",
                            color: "text.secondary",
                            overflow: "hidden",
                            overflowWrap: "break-word",
                            wordBreak: "break-word",
                          }}
                        >
                          <Typography
                            variant="caption"
                            sx={{
                              fontWeight: 600,
                              display: "block",
                              color: "text.primary",
                            }}
                          >
                            {t("chatSidebar.toolNameWithIcon", {
                              name: toolName || t("chatSidebar.unknown"),
                            })}
                          </Typography>

                          {part.state === "input-streaming" && (
                            <Typography
                              variant="caption"
                              sx={{ display: "block", mt: 0.5 }}
                            >
                              {t("chatSidebar.preparing")}
                            </Typography>
                          )}

                          {part.state === "input-available" && (
                            <Typography
                              variant="caption"
                              sx={{ display: "block", mt: 0.5 }}
                            >
                              {t("chatSidebar.executing")}
                            </Typography>
                          )}

                          {part.state === "output-available" && (
                            <Typography
                              variant="caption"
                              sx={{
                                display: "block",
                                mt: 0.5,
                                color: "success.dark",
                              }}
                            >
                              {t("chatSidebar.complete")}
                            </Typography>
                          )}

                          {part.state === "output-error" && (
                            <Typography
                              variant="caption"
                              sx={{
                                display: "block",
                                mt: 0.5,
                                color: "error.main",
                                wordBreak: "break-word",
                                overflowWrap: "break-word",
                                whiteSpace: "normal",
                              }}
                            >
                              {t("chatSidebar.errorWithMark", {
                                error: part.errorText,
                              })}
                            </Typography>
                          )}
                        </Box>
                      );
                    })}

                    {/* Loading indicator for last message */}
                    {index === messages.length - 1 &&
                      isLoading &&
                      message.role !== "assistant" && (
                        <Box
                          sx={{
                            display: "flex",
                            alignItems: "center",
                            gap: 1,
                            p: 2,
                            alignSelf: "flex-start",
                            m: 0.75,
                          }}
                        >
                          <Box
                            sx={{
                              display: "flex",
                              gap: 0.5,
                              p: "0.75rem 1rem",
                              borderRadius: "1rem",
                              bgcolor: "custom.chatBubbleAssistant",
                              border: 1,
                              borderColor: "divider",
                            }}
                          >
                            <Box
                              sx={{
                                width: 8,
                                height: 8,
                                borderRadius: "50%",
                                bgcolor: "text.disabled",
                                animation: "typing 1s infinite",
                                animationDelay: "0s",
                                "@keyframes typing": {
                                  "0%, 60%, 100%": {
                                    transform: "translateY(0)",
                                    opacity: 0.7,
                                  },
                                  "30%": {
                                    transform: "translateY(-7px)",
                                    opacity: 1,
                                  },
                                },
                              }}
                            />
                            <Box
                              sx={{
                                width: 8,
                                height: 8,
                                borderRadius: "50%",
                                bgcolor: "text.disabled",
                                animation: "typing 1s infinite",
                                animationDelay: "0.2s",
                                "@keyframes typing": {
                                  "0%, 60%, 100%": {
                                    transform: "translateY(0)",
                                    opacity: 0.7,
                                  },
                                  "30%": {
                                    transform: "translateY(-7px)",
                                    opacity: 1,
                                  },
                                },
                              }}
                            />
                            <Box
                              sx={{
                                width: 8,
                                height: 8,
                                borderRadius: "50%",
                                bgcolor: "text.disabled",
                                animation: "typing 1s infinite",
                                animationDelay: "0.4s",
                                "@keyframes typing": {
                                  "0%, 60%, 100%": {
                                    transform: "translateY(0)",
                                    opacity: 0.7,
                                  },
                                  "30%": {
                                    transform: "translateY(-7px)",
                                    opacity: 1,
                                  },
                                },
                              }}
                            />
                          </Box>
                        </Box>
                      )}
                  </Box>
                );
              }}
              emptyState={
                <Box
                  sx={{
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    justifyContent: "center",
                    height: "100%",
                    color: "text.secondary",
                    textAlign: "center",
                    p: 3,
                  }}
                >
                  <ChatIcon sx={{ fontSize: 48, mb: 2, opacity: 0.3 }} />
                  <Typography
                    variant="body2"
                    sx={{
                      wordWrap: "break-word",
                      textAlign: "center",
                      whiteSpace: "normal",
                    }}
                  >
                    {t("chatSidebar.welcomeMessage")}
                  </Typography>
                </Box>
              }
            />
          )}
        </Box>

        {/* Input */}
        <Paper
          component="form"
          onSubmit={submitMessage}
          elevation={2}
          sx={{
            p: 1.5,
            borderTop: "1px solid",
            borderColor: "divider",
          }}
        >
          {/* File attachments */}
          {uploadedFiles.length > 0 && (
            <Box sx={{ mb: 1, display: "flex", gap: 1, flexWrap: "wrap" }}>
              {uploadedFiles.map((file, index) => {
                const isDocument = file.type === "application/pdf";
                const status = documentProcessingStatus[index];

                return (
                  <Paper
                    key={index}
                    elevation={1}
                    sx={{
                      p: 1,
                      display: "flex",
                      alignItems: "center",
                      gap: 1,
                      bgcolor: isDocument
                        ? status?.status === "error"
                          ? "error.light"
                          : status?.status === "analyzed"
                            ? "success.light"
                            : status?.status === "analyzing" ||
                                status?.status === "extracting"
                              ? "warning.light"
                              : status?.status === "cancelled"
                                ? "action.disabledBackground"
                                : "action.hover"
                        : "action.hover",
                      border: isDocument ? "1px solid" : "none",
                      borderColor: isDocument
                        ? status?.status === "error"
                          ? "error.main"
                          : status?.status === "analyzed"
                            ? "success.main"
                            : status?.status === "analyzing" ||
                                status?.status === "extracting"
                              ? "warning.main"
                              : status?.status === "cancelled"
                                ? "text.disabled"
                                : "divider"
                        : "transparent",
                    }}
                  >
                    {isDocument && (
                      <PictureAsPdfIcon
                        sx={{ fontSize: 18, color: "error.main" }}
                      />
                    )}
                    {!isDocument && <AttachFileIcon sx={{ fontSize: 18 }} />}

                    <Box sx={{ flex: 1 }}>
                      <Typography variant="body2" sx={{ fontSize: "0.75rem" }}>
                        {file.name}
                      </Typography>
                      {status && (
                        <Typography
                          variant="caption"
                          sx={{
                            fontSize: "0.65rem",
                            display: "flex",
                            alignItems: "center",
                            gap: 0.5,
                            color:
                              status.status === "error"
                                ? "error.main"
                                : status.status === "analyzed"
                                  ? "success.main"
                                  : "text.secondary",
                          }}
                        >
                          {status.status === "uploading" && (
                            <Skeleton
                              variant="circular"
                              width={10}
                              height={10}
                            />
                          )}
                          {status.status === "analyzed" && (
                            <CheckCircleIcon sx={{ fontSize: 12 }} />
                          )}
                          {status.message}
                        </Typography>
                      )}
                    </Box>

                    {/* Cancel button for processing documents */}
                    {isDocument &&
                      status &&
                      [
                        t("chatSidebar.uploading"),
                        t("chatSidebar.analyzing"),
                        t("chatSidebar.extracting"),
                      ].includes(status.status) && (
                        <IconButton
                          size="small"
                          onClick={() => cancelProcessing(index)}
                          sx={{ p: 0.5 }}
                          title={t("chatSidebar.cancelAnalysis")}
                        >
                          <CancelIcon
                            sx={{ fontSize: 16, color: "warning.main" }}
                          />
                        </IconButton>
                      )}

                    {/* Review Vocabulary button for completed documents */}
                    {isDocument &&
                      status &&
                      status.status === "analyzed" &&
                      status.documentId && (
                        <IconButton
                          size="small"
                          onClick={() =>
                            openVocabularyReview(status.documentId)
                          }
                          sx={{ p: 0.5 }}
                          title={t("chatSidebar.reviewVocabulary")}
                          color="primary"
                        >
                          <RateReviewIcon sx={{ fontSize: 16 }} />
                        </IconButton>
                      )}

                    {/* Remove/Delete button */}
                    <IconButton
                      size="small"
                      onClick={() => removeFile(index)}
                      sx={{ p: 0.5 }}
                      title={t("chatSidebar.removeFile")}
                    >
                      <DeleteIcon sx={{ fontSize: 16 }} />
                    </IconButton>
                  </Paper>
                );
              })}
            </Box>
          )}

          {/* Warning for legacy chats without assistantID */}
          {/* {currentChatHistory && !currentChatHistory.assistantID && (
                        <Box sx={{ mb: 2, p: 2, bgcolor: 'warning.light', borderRadius: 1 }}>
                            <Typography variant="body2" color="warning.dark" sx={{ mb: 1 }}>
                                ⚠️ This chat session is using an outdated format and cannot be saved.
                            </Typography>
                            <Button
                                size="small"
                                variant="contained"
                                color="warning"
                                onClick={async () => {
                                    try {
                                        const client = getAmplifyClient();
                                        await client.models.AssistantChat.delete({ id: currentChatHistory.id });
                                        console.log('[ChatSidebar] Deleted legacy chat record');
                                        // TabContext will create a new one automatically
                                    } catch (error) {
                                        console.error('[ChatSidebar] Error deleting legacy chat:', error);
                                    }
                                }}
                            >
                                Delete and Create New Chat
                            </Button>
                        </Box>
                    )} */}

          {/* Chat creation error */}
          {chatCreationError && (
            <Box
              sx={{
                mb: 2,
                p: 2,
                bgcolor: "error.light",
                borderRadius: 1,
                border: "1px solid",
                borderColor: "error.main",
              }}
            >
              <Typography
                variant="body2"
                color="error.dark"
                sx={{ mb: 1, fontWeight: 600 }}
              >
                {t("chatSidebar.chatCreationFailed")}
              </Typography>
              <Typography variant="body2" color="error.dark" sx={{ mb: 1.5 }}>
                {chatCreationError}
              </Typography>
              <Typography
                variant="caption"
                color="error.dark"
                sx={{ display: "block", mb: 2 }}
              >
                {t("chatSidebar.chatCreationCauses")}
              </Typography>
              <Button
                size="small"
                variant="contained"
                color="error"
                onClick={() => window.location.reload()}
              >
                {t("chatSidebar.reloadPage")}
              </Button>
            </Box>
          )}

          {/* Authentication required message */}
          {!authLoading && !user && !chatCreationError && (
            <Box
              sx={{
                mb: 2,
                p: 2,
                bgcolor: "info.light",
                borderRadius: 1,
                border: "1px solid",
                borderColor: "info.main",
              }}
            >
              <Typography
                variant="body2"
                color="info.dark"
                sx={{ mb: 1, fontWeight: 600 }}
              >
                {t("chatSidebar.authRequired")}
              </Typography>
              <Typography variant="body2" color="info.dark">
                {t("chatSidebar.signInToUseAssistant")}
              </Typography>
            </Box>
          )}

          <Box sx={{ display: "flex", gap: 1 }}>
            {/* Hidden file input */}
            <input
              ref={fileInputRef}
              type="file"
              multiple
              hidden
              onChange={handleFileSelect}
            />

            {/* Attach button */}
            <IconButton
              onClick={() => fileInputRef.current?.click()}
              disabled={isLoading || !assistantChat?.id}
              sx={{ alignSelf: "flex-end" }}
            >
              <UploadFile />
            </IconButton>

            <TextField
              fullWidth
              size="small"
              data-tour="chat-input"
              data-testid="chat-input"
              value={input}
              onChange={handleInputChange}
              onKeyPress={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  submitMessage(e);
                }
              }}
              placeholder={
                !user && !authLoading
                  ? t("chatSidebar.signInToUseChat")
                  : !assistantChat?.id
                    ? t("chatSidebar.settingUpChat")
                    : t("chatSidebar.askMeAnything")
              }
              disabled={isLoading || !assistantChat?.id || !user}
              multiline
              maxRows={4}
              variant="outlined"
              sx={{
                "& .MuiOutlinedInput-root": {
                  borderRadius: 2,
                },
              }}
            />
            <Button
              type="submit"
              variant="contained"
              aria-label={tCommon("actions.send")}
              disabled={isLoading || !assistantChat?.id || !user}
              data-tour="chat-send"
              data-testid="chat-send"
              sx={{
                minWidth: "auto",
                px: 2,
                borderRadius: 2,
              }}
            >
              {isLoading ? (
                <Skeleton variant="circular" width={20} height={20} />
              ) : (
                <SendIcon />
              )}
            </Button>
          </Box>
        </Paper>
      </Box>

      {/* Vocabulary Review Dialog */}
      <Dialog
        open={vocabularyReviewDialogOpen}
        onClose={() =>
          dispatch({
            type: ACTIONS.SET_VOCABULARY_REVIEW_DIALOG,
            payload: false,
          })
        }
        maxWidth="md"
        fullWidth
      >
        <DialogTitle>
          {t("chatSidebar.reviewImportVocabulary")}
          <IconButton
            onClick={() =>
              dispatch({
                type: ACTIONS.SET_VOCABULARY_REVIEW_DIALOG,
                payload: false,
              })
            }
            sx={{ position: "absolute", right: 8, top: 8 }}
          >
            <DeleteIcon />
          </IconButton>
        </DialogTitle>
        <DialogContent dividers sx={{ p: 0 }}>
          {reviewDocumentId && (
            <VocabularyReview
              documentId={reviewDocumentId}
              unitId={unit?.id}
              owner={session?.sub}
              identityId={identityId}
              onImportComplete={handleVocabularyImportComplete}
            />
          )}
        </DialogContent>
      </Dialog>

      {/* Confirmation Snackbar - Rendered in Portal to escape container overflow */}
      <Portal>
        <Snackbar
          open={confirmDialog.open}
          anchorOrigin={{ vertical: "top", horizontal: "center" }}
          onClose={(event, reason) => {
            if (reason === "clickaway") {
              return;
            }
          }}
        >
          <Alert
            severity={confirmDialog.severity}
            sx={{
              width: "100%",
              minWidth: "300px",
              boxShadow: 3,
            }}
            action={
              <Box sx={{ display: "flex", gap: 1, ml: 2 }}>
                <Button
                  color="inherit"
                  size="small"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (confirmDialog.onConfirm) {
                      confirmDialog.onConfirm();
                    }
                  }}
                  variant="outlined"
                >
                  {t("chatSidebar.confirm")}
                </Button>
                <Button
                  color="inherit"
                  size="small"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (confirmDialog.onCancel) {
                      confirmDialog.onCancel();
                    } else {
                      dispatch({
                        type: ACTIONS.SET_CONFIRM_DIALOG,
                        payload: {
                          open: false,
                          message: "",
                          onConfirm: null,
                          severity: "info",
                        },
                      });
                    }
                  }}
                  variant="contained"
                >
                  {t("chatSidebar.cancel")}
                </Button>
              </Box>
            }
          >
            {confirmDialog.message}
          </Alert>
        </Snackbar>
      </Portal>
      <NailedItCelebration
        open={showCelebration}
        nailedItReason={nailedItResult?.nailedItReason || ""}
        onClose={dismissCelebration}
      />
      {practiceDrillOpen && practiceDrillConfig && (
        <PracticeDrillDialog
          open={practiceDrillOpen}
          onClose={() => {
            setPracticeDrillOpen(false);
            setPracticeDrillConfig(null);
          }}
          unitId={unit?.id || ""}
          unitName={unit?.name || ""}
          config={practiceDrillConfig}
          sectionId={sectionId || undefined}
        />
      )}
    </>
  );
};

// Memoize the entire component to prevent re-renders from parent context updates
const ChatSidebar = React.memo(ChatSidebarContent);

export default function ChatSidebarWithRecovery(props) {
  return (
    <ComponentErrorBoundary name="AI Assistant">
      <ChatSidebar {...props} />
    </ComponentErrorBoundary>
  );
}
