import React, { useState, useEffect, useMemo } from "react";
import {
  Box,
  Button,
  Card,
  CardContent,
  CardHeader,
  Checkbox,
  FormControlLabel,
  LinearProgress,
  Stack,
  Tab,
  Tabs,
  Tooltip,
  Typography,
  Divider,
  Chip,
  ThemeProvider,
  createTheme,
  Link,
  Collapse,
  List,
} from "@mui/material";
import { styled, keyframes } from "@mui/material/styles";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import CircleIcon from "@mui/icons-material/Circle";
import PersonIcon from "@mui/icons-material/Person";
import SchoolIcon from "@mui/icons-material/School";
import TranslateIcon from "@mui/icons-material/Translate";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import LaunchIcon from "@mui/icons-material/Launch";
import { useTheme } from "@mui/material/styles";
import {
  useTheme as useStorybookTheme,
  themes as sbThemes,
  ensure,
} from "storybook/theming";
import {
  getOnboardingEmitter,
  UserPersona,
  OnboardingMode,
} from "../code/onboarding-events";
import {
  ONBOARDING_TASKS,
  getTasksForPersona,
  getTasksByCategory,
  OnboardingTaskWithCriteria,
} from "../code/onboarding-tasks";
import SpotlightOverlay, { SpotlightStep } from "./SpotlightOverlay";
import { getSpotlightConfigForTask } from "../code/spotlight-configs";
import { createNavigationStep } from "../../src/tours/tourAdapters";
import { RewardsConnectionPanel } from "./RewardsConnectionPanel";

import "./OnboardingPanel.css";

// Build MUI theme from Storybook's active theme
function buildMuiTheme(isDark: boolean) {
  return createTheme({
    palette: {
      mode: isDark ? "dark" : "light",
      background: {
        paper: isDark ? "#1a1a1a" : "#ffffff",
        default: isDark ? "#1a1a1a" : "#f6f9fc",
      },
      text: {
        primary: isDark ? "#e0e0e0" : "#2E3338",
        secondary: isDark ? "#999999" : "#5C6570",
      },
    },
  });
}

const CardOutline = styled("div")(({ theme }) => ({
  position: "relative",
  width: "100%",
  height: "100%",
  padding: 1,
  overflow: "hidden",
  backgroundColor: theme.palette.background.paper,
  borderRadius: 4,
  boxShadow: `inset 0 0 0 1px ${theme.palette.divider}`,
  display: "flex",
  flexDirection: "column",
}));

const CardContentWrapper = styled("div")(({ theme }) => ({
  borderRadius: 4,
  backgroundColor: theme.palette.background.paper,
  position: "relative",
  flex: "1 1 0",
  minHeight: 0,
  overflowY: "auto",
  overflowX: "hidden",
  color: theme.palette.text.primary,
  WebkitOverflowScrolling: "touch",
  // Custom scrollbar styling
  scrollbarWidth: "thin",
  scrollbarColor: `${theme.palette.action.hover} transparent`,
  "&::-webkit-scrollbar": {
    width: "8px",
  },
  "&::-webkit-scrollbar-track": {
    background: "transparent",
  },
  "&::-webkit-scrollbar-thumb": {
    background: theme.palette.action.hover,
    borderRadius: "4px",
  },
  "&::-webkit-scrollbar-thumb:hover": {
    background: theme.palette.action.selected,
  },
}));

interface PersonaOption {
  id: UserPersona;
  label: string;
  icon: React.ReactNode;
  color: string;
}

const PERSONAS: PersonaOption[] = [
  {
    id: "instructor",
    label: "Instructor",
    icon: <PersonIcon />,
    color: "#2196F3",
  },
  {
    id: "learner",
    label: "Learner",
    icon: <SchoolIcon />,
    color: "#4CAF50",
  },
  {
    id: "translator",
    label: "Translator",
    icon: <TranslateIcon />,
    color: "#FF9800",
  },
];

const OnboardingPanel: React.FC<{ api?: any }> = ({ api }) => {
  const theme = useTheme();
  // Detect Storybook theme to build matching MUI theme
  let sbTheme: any;
  try {
    sbTheme = useStorybookTheme();
  } catch {
    sbTheme = null;
  }
  const isDark =
    sbTheme?.base === "dark" ||
    (sbTheme == null &&
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-color-scheme: dark)").matches);
  const muiTheme = useMemo(() => buildMuiTheme(isDark), [isDark]);
  const emitter = getOnboardingEmitter();
  const [selectedPersona, setSelectedPersona] = useState<UserPersona | null>(
    null,
  );
  const selectedPersonaRef = React.useRef<UserPersona | null>(null);
  const [tabValue, setTabValue] = useState(0);
  const [completedTasks, setCompletedTasks] = useState<Set<string>>(new Set());
  const [completionPercentage, setCompletionPercentage] = useState(0);
  const [mode, setModeState] = useState<OnboardingMode>(() =>
    emitter.getMode(),
  );
  const [expandedTasks, setExpandedTasks] = useState<Set<string>>(new Set());
  const [apiReady, setApiReady] = useState(false);

  // Spotlight state
  const [spotlightOpen, setSpotlightOpen] = useState(false);
  const [spotlightSteps, setSpotlightSteps] = useState<SpotlightStep[]>([]);
  const [spotlightCurrentStep, setSpotlightCurrentStep] = useState(0);
  const [activeTask, setActiveTask] =
    useState<OnboardingTaskWithCriteria | null>(null);
  const [isNavigating, setIsNavigating] = useState(false);
  const iframeLoadCleanupRef = React.useRef<(() => void) | null>(null);

  // Wrap setMode to also sync to the emitter for task-completion matching
  const setMode = (newMode: OnboardingMode) => {
    setModeState(newMode);
    emitter.setMode(newMode);
  };

  // Wait for Storybook API to be ready
  useEffect(() => {
    if (!api) {
      setApiReady(false);
      return;
    }

    // Check if store is ready
    const checkReady = async () => {
      try {
        if (api.store?.readyPromise) {
          await api.store.readyPromise;
          console.debug("[OnboardingPanel] Storybook store is ready");
          setApiReady(true);
        } else if (api.selectStory) {
          // API exists but no readyPromise, assume it's ready
          console.debug("[OnboardingPanel] API available without readyPromise");
          setApiReady(true);
        }
      } catch (error) {
        console.warn("[OnboardingPanel] Error waiting for store:", error);
        setApiReady(false);
      }
    };

    checkReady();
  }, [api]);

  // Listen for the sidebar summary widget asking us to scroll a specific
  // task card into view (dispatched on `window` since manager UI and this
  // panel share the same window context). Retries briefly in case the
  // panel/task list hasn't finished mounting yet.
  useEffect(() => {
    const handleScrollToTask = (event: Event) => {
      const taskId = (event as CustomEvent<{ taskId?: string }>).detail?.taskId;
      if (!taskId) return;

      let attempts = 0;
      const tryScroll = () => {
        const el = document.querySelector(
          `[data-task-id="${taskId}"]`,
        ) as HTMLElement | null;
        if (el) {
          el.scrollIntoView({ behavior: "smooth", block: "center" });
          el.classList.add("onboarding-task-highlight");
          setTimeout(
            () => el.classList.remove("onboarding-task-highlight"),
            1400,
          );
        } else if (attempts < 10) {
          attempts += 1;
          setTimeout(tryScroll, 100);
        }
      };
      tryScroll();
    };

    window.addEventListener(
      "onboarding-scroll-to-task",
      handleScrollToTask as EventListener,
    );
    return () =>
      window.removeEventListener(
        "onboarding-scroll-to-task",
        handleScrollToTask as EventListener,
      );
  }, []);

  useEffect(() => {
    console.debug(
      "[OnboardingPanel] Panel mounted - select a persona to begin",
    );

    // Load initial state
    const persona = emitter.getPersona();
    if (persona) {
      setSelectedPersona(persona);
      selectedPersonaRef.current = persona;
      const completed = emitter.getCompletedTasks(persona, ONBOARDING_TASKS);
      setCompletedTasks(new Set(completed.map((e) => e.taskId)));
      updateCompletionPercentage(persona);
    }

    // Subscribe to events
    const unsubscribe = emitter.on((event) => {
      if (event.type === "persona-selected" && event.persona) {
        setSelectedPersona(event.persona);
        selectedPersonaRef.current = event.persona;
        const completed = emitter.getCompletedTasks(
          event.persona,
          ONBOARDING_TASKS,
        );
        setCompletedTasks(new Set(completed.map((e) => e.taskId)));
        updateCompletionPercentage(event.persona);
      } else if (event.type === "task-completed" && event.persona) {
        // Only add to the set if this event belongs to the currently selected persona
        if (event.persona === selectedPersonaRef.current) {
          setCompletedTasks((prev) => new Set([...prev, event.taskId]));
        } else {
          // Cross-persona completion (e.g. secret discovered as different persona)
          // Re-derive from emitter to pick up shared "all" tasks
          const currentPersona = selectedPersonaRef.current;
          if (currentPersona) {
            const completed = emitter.getCompletedTasks(
              currentPersona,
              ONBOARDING_TASKS,
            );
            setCompletedTasks(new Set(completed.map((e) => e.taskId)));
          }
        }
        updateCompletionPercentage(event.persona);
      }
    });

    return unsubscribe;
  }, [emitter]);

  // Collapse the bottom panel while a spotlight task is active so the preview
  // stays fully visible. The SpotlightOverlay tooltip provides all step guidance.
  // Restore the panel automatically when the spotlight closes.
  const panelHiddenBySpotlight = React.useRef(false);
  useEffect(() => {
    if (!api?.togglePanel) return;
    if (spotlightOpen) {
      panelHiddenBySpotlight.current = true;
      try {
        (api as any).togglePanel(false);
      } catch {
        /* ignore */
      }
    } else if (panelHiddenBySpotlight.current) {
      panelHiddenBySpotlight.current = false;
      try {
        (api as any).togglePanel(true);
      } catch {
        /* ignore */
      }
    }
  }, [spotlightOpen, api]);

  const updateCompletionPercentage = (persona: UserPersona) => {
    const percentage = emitter.getCompletionPercentage(
      persona,
      ONBOARDING_TASKS,
    );
    setCompletionPercentage(percentage);
  };

  const handlePersonaSelect = (persona: UserPersona) => {
    setSelectedPersona(persona);
    selectedPersonaRef.current = persona;
    emitter.setPersona(persona);
  };

  const handleResetProgress = () => {
    if (
      window.confirm("Are you sure you want to reset all onboarding progress?")
    ) {
      emitter.reset();
      setSelectedPersona(null);
      selectedPersonaRef.current = null;
      setCompletedTasks(new Set());
      setCompletionPercentage(0);
      setTabValue(0);
    }
  };

  const toggleTaskExpanded = (taskId: string) => {
    setExpandedTasks((prev) => {
      const next = new Set(prev);
      if (next.has(taskId)) {
        next.delete(taskId);
      } else {
        next.add(taskId);
      }
      return next;
    });
  };

  /**
   * Get the appropriate story ID based on current mode
   */
  const getStoryIdForMode = (
    task: OnboardingTaskWithCriteria,
  ): string | null => {
    if (!task.completionCriteria) {
      console.warn("⚠️ No completionCriteria for task:", task.id);
      return null;
    }

    const { tutorialStoryId, quizStoryId, storyId } = task.completionCriteria;

    // Use mode-specific story ID if available
    if (mode === "tutorial" && tutorialStoryId) {
      return tutorialStoryId;
    }
    if (mode === "quiz" && quizStoryId) {
      return quizStoryId;
    }

    // Fall back to legacy single storyId
    if (storyId) {
      return storyId;
    }

    return null;
  };

  const getStoryLink = (task: OnboardingTaskWithCriteria): string | null => {
    const storyId = getStoryIdForMode(task);
    if (!storyId) return null;

    // Convert story ID to URL path
    return `/?path=/story/${storyId}`;
  };

  const handleNavigateToStory = (storyId: string) => {
    console.debug("🚀 Navigating to story:", storyId);
    console.debug("🔧 API available:", !!api?.selectStory);
    console.debug("✅ API ready:", apiReady);
    console.debug("🌍 Window parent:", window.parent);

    // Signal navigation start — disables Next in SpotlightOverlay
    setIsNavigating(true);

    // Clean up any previous iframe load listener
    if (iframeLoadCleanupRef.current) {
      iframeLoadCleanupRef.current();
      iframeLoadCleanupRef.current = null;
    }

    // Listen for iframe load to clear the navigating state. This only fires
    // for a hard navigation (iframe src actually changes) — Storybook's
    // normal api.selectStory() SPA transition swaps the rendered story over
    // the existing channel without reloading the iframe document, so "load"
    // never fires and this alone left the "Loading page..." banner up for
    // the full 5s fallback below on every single navigation.
    const iframe = document.querySelector(
      "#storybook-preview-iframe",
    ) as HTMLIFrameElement;
    if (iframe) {
      const handleLoad = () => {
        console.debug("✅ Iframe loaded after navigation");
        setIsNavigating(false);
      };
      iframe.addEventListener("load", handleLoad, { once: true });
      iframeLoadCleanupRef.current = () =>
        iframe.removeEventListener("load", handleLoad);
    }

    // Also listen for Storybook's storyRendered postMessage — the real signal
    // for the common SPA-navigation case, same heuristic SpotlightOverlay
    // already uses to detect when the destination story has actually painted.
    const handleStoryRenderedMessage = (event: MessageEvent) => {
      if (event.source !== iframe?.contentWindow) return;
      const data = event.data;
      if (
        data?.type === "storyRendered" ||
        data?.event === "storyRendered" ||
        data?.eventName === "storyRendered" ||
        data?.name === "storyRendered"
      ) {
        console.debug("✅ storyRendered message received after navigation");
        setIsNavigating(false);
      }
    };
    window.addEventListener("message", handleStoryRenderedMessage);
    const prevMessageCleanup = iframeLoadCleanupRef.current;
    iframeLoadCleanupRef.current = () => {
      window.removeEventListener("message", handleStoryRenderedMessage);
      prevMessageCleanup?.();
    };

    // Fallback timeout in case neither signal fires (last resort only —
    // shortened from 5s since the message listener above normally clears
    // this within a couple hundred ms).
    const fallbackTimeout = setTimeout(() => {
      setIsNavigating(false);
    }, 1500);
    const prevCleanup = iframeLoadCleanupRef.current;
    iframeLoadCleanupRef.current = () => {
      clearTimeout(fallbackTimeout);
      prevCleanup?.();
    };

    // Only use API if it's ready
    if (api?.selectStory && apiReady) {
      // Use Storybook API if available and ready
      try {
        console.debug("📍 Using Storybook API to navigate");
        api.selectStory(storyId);
        return; // Success, exit early
      } catch (error) {
        console.error("❌ Error selecting story:", error);
        // Fall through to URL navigation
      }
    }

    // Fallback to URL navigation if API not ready or failed
    console.debug("🌐 Using window.parent.location.href");
    const url = `/?path=/story/${encodeURIComponent(storyId)}`;
    console.debug("🔗 URL:", url);

    try {
      if (window.parent && window.parent !== window) {
        window.parent.location.href = url;
      } else {
        window.location.href = url;
      }
    } catch (error) {
      console.error("❌ Navigation failed:", error);
      setIsNavigating(false);
    }
  };

  /**
   * Generate spotlight steps from a task
   */
  const generateSpotlightSteps = (
    task: OnboardingTaskWithCriteria,
  ): SpotlightStep[] => {
    const storyId = getStoryIdForMode(task);
    // Try to get configured steps for this task
    const configuredSteps = getSpotlightConfigForTask(task.id, mode);

    if (configuredSteps && configuredSteps.length > 0) {
      if (!storyId) return configuredSteps;
      return [
        createNavigationStep({
          id: `${task.id}-navigate`,
          title:
            mode === "tutorial"
              ? "Open the guided story"
              : "Open the challenge",
          description:
            mode === "tutorial"
              ? "The destination story is opening. The next steps will highlight the controls you need."
              : "The challenge story is opening. Complete the task there when you are ready.",
          storyId,
        }) as SpotlightStep,
        ...configuredSteps,
      ];
    }

    // Fallback to auto-generated steps if no configuration exists
    const steps: SpotlightStep[] = [];

    // Introduction step
    steps.push({
      id: `${task.id}-intro`,
      title: task.title,
      description: task.description,
      tooltipPosition: "center",
      actions:
        mode === "tutorial" && task.instructions
          ? task.instructions
          : undefined,
    });

    // If there's a story link, add a step for navigation
    if (storyId) {
      steps.push(
        createNavigationStep({
          id: `${task.id}-navigate`,
          title: mode === "tutorial" ? "View Documentation" : "Try It Out",
          description:
            mode === "tutorial"
              ? "We'll navigate to the component documentation where you can see examples and interact with the component."
              : "Navigate to the interactive demo and complete the task on your own.",
          storyId,
          actions:
            mode === "tutorial"
              ? [
                  "The story will open automatically",
                  "Explore the interactive examples",
                  "Try different configurations",
                  "Read the component documentation",
                ]
              : undefined,
        }),
      );
    }

    // Completion step
    steps.push({
      id: `${task.id}-complete`,
      title: "Task Complete!",
      description:
        mode === "tutorial"
          ? "Great job! You've learned about this feature. Your progress is saved automatically."
          : "Your actions are tracked automatically. Move on when you're ready, or skip to try again later.",
      tooltipPosition: "center",
      isLast: true,
    });

    return steps;
  };

  /**
   * Handle clicking on a task to start spotlight tour
   */
  const handleTaskClick = (task: OnboardingTaskWithCriteria) => {
    console.debug("🎯 Task clicked:", task.id, task.title);
    console.debug("🔍 Current mode:", mode);

    // Don't start spotlight for already completed tasks in quiz mode
    if (mode === "quiz" && completedTasks.has(task.id)) {
      console.debug("⏭️ Task already completed in quiz mode, skipping");
      return;
    }

    // Both modes: Show spotlight tour with mode-appropriate steps
    console.debug(
      `✨ ${mode === "tutorial" ? "Tutorial" : "Quiz"} mode: Starting spotlight tour...`,
    );
    setActiveTask(task);
    const steps = generateSpotlightSteps(task);
    console.debug(
      "📋 Generated steps:",
      steps.length,
      "steps for",
      mode,
      "mode",
    );
    setSpotlightSteps(steps);
    setSpotlightCurrentStep(0);
    setSpotlightOpen(true);

    // Both modes open the task's destination story directly — no manual
    // sidebar navigation required, matching tutorial mode's behavior.
    const storyId = getStoryIdForMode(task);
    console.debug("📍 Story ID for", mode, "mode:", storyId);

    if (storyId) {
      console.debug("🚀 Navigating to", mode, "story:", storyId);
      handleNavigateToStory(storyId);
    } else {
      console.warn("⚠️ No story ID found for", mode, "mode task:", task.id);
      console.warn("Task completionCriteria:", task.completionCriteria);
    }
  };

  /**
   * Handle moving to next spotlight step
   */
  const handleSpotlightNext = () => {
    const nextStepIndex = spotlightCurrentStep + 1;
    const currentStepConfig = spotlightSteps[spotlightCurrentStep];
    const nextStep = spotlightSteps[nextStepIndex];

    // Manager-frame steps (Storybook sidebar/toolbar orientation) invite the
    // user to browse other stories. Leaving one for a step that targets the
    // preview iframe re-navigates to the task's own story first, so drifting
    // away during orientation can't strand the tour on the wrong page.
    if (
      currentStepConfig?.targetFrame === "manager" &&
      nextStep?.targetFrame !== "manager" &&
      activeTask
    ) {
      const storyId = getStoryIdForMode(activeTask);
      if (storyId) {
        handleNavigateToStory(storyId);
      }
    }

    setSpotlightCurrentStep(nextStepIndex);
  };

  /**
   * Handle completing the spotlight tour.
   * Task completion is event-driven in both modes.
   * Closing the spotlight never marks a task complete.
   */
  const handleSpotlightComplete = () => {
    // Completing the spotlight tour does NOT mark the task as done.
    // Tasks complete only when the user clicks the specific data-tour element
    // that proves they understood the instructions (detected by task-completion.ts).
    setSpotlightOpen(false);
    setSpotlightCurrentStep(0);
    setActiveTask(null);
    setIsNavigating(false);
    if (iframeLoadCleanupRef.current) {
      iframeLoadCleanupRef.current();
      iframeLoadCleanupRef.current = null;
    }
  };

  /**
   * Handle skipping the spotlight tour
   */
  const handleSpotlightSkip = () => {
    if (activeTask && selectedPersona) {
      // Emit skip event
      emitter.emit({
        type: "task-skipped",
        taskId: activeTask.id,
        persona: selectedPersona,
        timestamp: Date.now(),
        metadata: { skippedFromSpotlight: true },
      });
    }

    setSpotlightOpen(false);
    setSpotlightCurrentStep(0);
    setActiveTask(null);
    setIsNavigating(false);
    if (iframeLoadCleanupRef.current) {
      iframeLoadCleanupRef.current();
      iframeLoadCleanupRef.current = null;
    }
  };

  /**
   * Handle closing the spotlight tour
   */
  const handleSpotlightClose = () => {
    setSpotlightOpen(false);
    setSpotlightCurrentStep(0);
    setActiveTask(null);
    setIsNavigating(false);
    if (iframeLoadCleanupRef.current) {
      iframeLoadCleanupRef.current();
      iframeLoadCleanupRef.current = null;
    }
  };

  // Close spotlight automatically when the active task is completed by events.
  useEffect(() => {
    const unsubscribe = emitter.on((event) => {
      if (event.type !== "task-completed") return;
      if (!spotlightOpen || !activeTask || !selectedPersona) return;
      if (event.taskId !== activeTask.id) return;
      if (event.persona !== selectedPersona) return;

      setSpotlightOpen(false);
      setSpotlightCurrentStep(0);
      setActiveTask(null);
      setIsNavigating(false);
      if (iframeLoadCleanupRef.current) {
        iframeLoadCleanupRef.current();
        iframeLoadCleanupRef.current = null;
      }
    });

    return unsubscribe;
  }, [emitter, spotlightOpen, activeTask, selectedPersona]);

  const renderContent = () => {
    if (!selectedPersona) {
      return renderPersonaSelection();
    }
    return renderTaskView();
  };

  const renderPersonaSelection = () => (
    <>
      <Typography
        variant="h6"
        sx={{ mb: 2, fontWeight: 600, color: "text.primary", p: 3, pb: 0 }}
      >
        Welcome to Homework Supply
      </Typography>
      <Typography
        variant="body2"
        sx={{ mb: 3, color: "text.secondary", px: 3 }}
      >
        Select your role to see personalized onboarding tasks
      </Typography>

      <Stack spacing={2} sx={{ px: 3, pb: 3 }}>
        {PERSONAS.map((persona) => (
          <Card
            key={persona.id}
            sx={{
              cursor: "pointer",
              transition: "all 0.2s ease",
              borderLeft: `4px solid ${persona.color}`,
              "&:hover": {
                boxShadow: 3,
              },
            }}
            onClick={() => handlePersonaSelect(persona.id)}
          >
            <CardContent sx={{ display: "flex", alignItems: "center", gap: 2 }}>
              <Box sx={{ color: persona.color, fontSize: 32 }}>
                {persona.icon}
              </Box>
              <Box>
                <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
                  {persona.label}
                </Typography>
                <Typography variant="caption" sx={{ color: "text.secondary" }}>
                  Click to start onboarding
                </Typography>
              </Box>
            </CardContent>
          </Card>
        ))}
      </Stack>
    </>
  );

  const renderTaskView = () => {
    if (!selectedPersona) return null;

    const persona = PERSONAS.find((p) => p.id === selectedPersona)!;
    const tasks = getTasksForPersona(selectedPersona);
    const mainTasks = tasks.filter((t) => t.category !== "🎁 Extra Credit");
    const secretTasks = tasks.filter((t) => t.category === "🎁 Extra Credit");
    const completedMainCount = mainTasks.filter((t) =>
      completedTasks.has(t.id),
    ).length;
    const completedSecretCount = secretTasks.filter((t) =>
      completedTasks.has(t.id),
    ).length;
    const tasksByCategory = getTasksByCategory(selectedPersona);
    const categories = Object.keys(tasksByCategory);

    return (
      <>
        {/* Header */}
        <Box
          sx={{
            display: "flex",
            alignItems: "center",
            gap: 1,
            mb: 2,
            p: 2,
            pb: 0,
          }}
        >
          <Box sx={{ color: persona.color, fontSize: 24 }}>{persona.icon}</Box>
          <Box sx={{ flex: 1 }}>
            <Typography
              variant="subtitle2"
              sx={{ fontWeight: 600, color: "text.primary" }}
            >
              {persona.label} Onboarding
            </Typography>
            <Typography variant="caption" sx={{ color: "text.secondary" }}>
              {completedMainCount} of {mainTasks.length} tasks completed
            </Typography>
          </Box>
          <Tooltip title="Learning mode">
            <Box sx={{ display: "flex", gap: 0.5 }}>
              <Chip
                label="Tutorial"
                size="small"
                color={mode === "tutorial" ? "primary" : "default"}
                onClick={() => setMode("tutorial")}
                sx={{ cursor: "pointer", fontSize: "0.7rem" }}
              />
              <Chip
                label="Quiz"
                size="small"
                color={mode === "quiz" ? "primary" : "default"}
                onClick={() => setMode("quiz")}
                sx={{ cursor: "pointer", fontSize: "0.7rem" }}
              />
            </Box>
          </Tooltip>
          <Tooltip title="Change role">
            <Button
              size="small"
              variant="outlined"
              onClick={() => {
                emitter.clearPersona();
                setSelectedPersona(null);
                selectedPersonaRef.current = null;
              }}
              sx={{ textTransform: "none" }}
              ariaLabel={false}
            >
              Change
            </Button>
          </Tooltip>
        </Box>

        {/* Progress Bar */}
        <LinearProgress
          variant="determinate"
          value={completionPercentage}
          sx={{ mb: 2, height: 8, borderRadius: 1, mx: 2 }}
        />
        <Typography
          variant="caption"
          sx={{ color: "text.secondary", mb: 2, display: "block", px: 2 }}
        >
          {completionPercentage}% Complete ·{" "}
          {mode === "tutorial" ? "📖 Tutorial Mode" : "🎯 Quiz Mode"}
        </Typography>

        {/* Quiz Mode Instructions */}
        {mode === "quiz" && (
          <Box
            sx={{
              mx: 2,
              mb: 2,
              p: 2,
              backgroundColor: "rgba(33, 150, 243, 0.1)",
              borderRadius: 1,
              borderLeft: "4px solid #2196F3",
            }}
          >
            <Typography
              variant="caption"
              sx={{
                color: "text.primary",
                display: "block",
                fontWeight: 600,
                mb: 0.5,
              }}
            >
              🎯 Quiz Mode Active
            </Typography>
            <Typography
              variant="caption"
              sx={{ color: "text.secondary", display: "block" }}
            >
              Click a task to open Sidebar Navigation first, then open the
              destination page story from there. Completion is tracked
              automatically by events.
            </Typography>
          </Box>
        )}

        {/* Quick Stats */}
        <Stack direction="row" spacing={1} sx={{ mb: 2, px: 2 }}>
          <Chip
            label={`${completedMainCount} Completed`}
            icon={<CheckCircleIcon />}
            color="success"
            variant="outlined"
            size="small"
          />
          <Chip
            label={`${mainTasks.length - completedMainCount} Remaining`}
            icon={<CircleIcon />}
            color="default"
            variant="outlined"
            size="small"
          />
        </Stack>

        {/* Task List */}
        <List sx={{ px: 2 }}>
          {mainTasks.map((task: OnboardingTaskWithCriteria) => {
            const isCompleted = completedTasks.has(task.id);
            const isExpanded = expandedTasks.has(task.id);
            const storyLink = getStoryLink(task);
            const hasInstructions =
              task.instructions && task.instructions.length > 0;

            return (
              <Card
                key={task.id}
                data-testid="task-item"
                data-task-id={task.id}
                sx={{
                  mb: 1.5,
                  backgroundColor: isCompleted
                    ? "rgba(76, 175, 80, 0.05)"
                    : "transparent",
                  cursor: "pointer",
                  transition: "all 0.2s ease",
                  "&:hover": {
                    backgroundColor: isCompleted
                      ? "rgba(76, 175, 80, 0.08)"
                      : "action.hover",
                    boxShadow: 2,
                    "& .spotlight-hint": {
                      opacity: 1,
                    },
                  },
                }}
              >
                <CardContent
                  sx={{
                    p: 1.5,
                    pb: hasInstructions || storyLink ? 1 : 1.5,
                    cursor: "pointer",
                  }}
                  onClick={() => handleTaskClick(task)}
                >
                  <Box
                    sx={{ display: "flex", gap: 1, alignItems: "flex-start" }}
                  >
                    <Checkbox
                      checked={isCompleted}
                      disabled
                      size="small"
                      sx={{ mt: 0.5, cursor: "default", pointerEvents: "none" }}
                    />
                    <Box sx={{ flex: 1, minWidth: 0, pointerEvents: "none" }}>
                      <Box
                        sx={{
                          display: "flex",
                          alignItems: "flex-start",
                          justifyContent: "space-between",
                        }}
                      >
                        <Box sx={{ flex: 1 }}>
                          <Typography
                            variant="subtitle2"
                            sx={{
                              fontWeight: 500,
                              textDecoration: isCompleted
                                ? "line-through"
                                : "none",
                              color: isCompleted
                                ? "text.secondary"
                                : "text.primary",
                            }}
                          >
                            {task.title}
                          </Typography>
                          <Typography
                            variant="caption"
                            sx={{
                              color: "text.secondary",
                              display: "block",
                              mt: 0.5,
                            }}
                          >
                            {task.description}
                          </Typography>

                          {/* Estimated time and mode indicator */}
                          <Box
                            sx={{
                              display: "flex",
                              gap: 1,
                              mt: 0.5,
                              alignItems: "center",
                              pointerEvents: "none",
                            }}
                          >
                            <Chip
                              label={`~${Math.ceil(task.estimatedTime / 60)} min`}
                              size="small"
                              sx={{
                                height: 18,
                                fontSize: "0.65rem",
                                pointerEvents: "none",
                              }}
                            />
                            {storyLink && (
                              <Chip
                                label={
                                  mode === "tutorial"
                                    ? "Example Available"
                                    : "Interactive Demo"
                                }
                                size="small"
                                color={
                                  mode === "tutorial" ? "success" : "primary"
                                }
                                variant="outlined"
                                sx={{
                                  height: 18,
                                  fontSize: "0.65rem",
                                  pointerEvents: "none",
                                }}
                              />
                            )}
                            <Chip
                              label="Click to start"
                              size="small"
                              color="info"
                              variant="outlined"
                              className="spotlight-hint"
                              sx={{
                                height: 18,
                                fontSize: "0.65rem",
                                opacity: isCompleted ? 0 : 0.6,
                                transition: "opacity 0.2s",
                                pointerEvents: "none",
                              }}
                            />
                          </Box>
                        </Box>

                        {(hasInstructions || storyLink) && (
                          <Button
                            size="small"
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleTaskExpanded(task.id);
                            }}
                            sx={{
                              transform: isExpanded
                                ? "rotate(180deg)"
                                : "rotate(0deg)",
                              transition: "transform 0.2s",
                              pointerEvents: "auto",
                              minWidth: "auto",
                              color: "inherit",
                              p: 0.5,
                            }}
                            ariaLabel="Expand task details"
                          >
                            <ExpandMoreIcon fontSize="small" />
                          </Button>
                        )}
                      </Box>

                      {/* Expandable content */}
                      <Collapse in={isExpanded} timeout="auto" unmountOnExit>
                        <Box
                          sx={{
                            mt: 1.5,
                            pt: 1.5,
                            borderTop: 1,
                            borderColor: "divider",
                          }}
                        >
                          {/* Instructions - Tutorial Mode Only */}
                          {mode === "tutorial" && hasInstructions && (
                            <Box sx={{ mb: storyLink ? 1.5 : 0 }}>
                              <Typography
                                variant="caption"
                                sx={{
                                  fontWeight: 600,
                                  color: "text.primary",
                                  display: "block",
                                  mb: 0.5,
                                }}
                              >
                                📋 Step-by-Step Instructions:
                              </Typography>
                              <Box
                                component="ol"
                                sx={{
                                  m: 0,
                                  pl: 2.5,
                                  fontSize: "0.7rem",
                                  color: "text.secondary",
                                }}
                              >
                                {task.instructions.map((instruction, i) => (
                                  <li key={i} style={{ marginBottom: "4px" }}>
                                    {instruction}
                                  </li>
                                ))}
                              </Box>
                            </Box>
                          )}

                          {/* Quiz Mode - Brief Reminder */}
                          {mode === "quiz" && (
                            <Box sx={{ mb: storyLink ? 1.5 : 0 }}>
                              <Box
                                sx={{
                                  p: 1,
                                  backgroundColor: "rgba(33, 150, 243, 0.08)",
                                  borderRadius: 1,
                                  borderLeft: "3px solid #2196F3",
                                }}
                              >
                                <Typography
                                  variant="caption"
                                  sx={{
                                    fontWeight: 700,
                                    color: "text.primary",
                                    display: "block",
                                    mb: 0.5,
                                    fontSize: "0.7rem",
                                  }}
                                >
                                  🎯 Do this action:
                                </Typography>
                                <Typography
                                  variant="caption"
                                  sx={{
                                    color: "text.secondary",
                                    display: "block",
                                    fontSize: "0.7rem",
                                  }}
                                >
                                  {task.description}
                                </Typography>
                              </Box>
                            </Box>
                          )}

                          {/* Story Link - Both Modes */}
                          {storyLink && (
                            <Box
                              sx={{
                                p: 1,
                                backgroundColor:
                                  mode === "tutorial"
                                    ? "rgba(76, 175, 80, 0.1)"
                                    : "rgba(33, 150, 243, 0.1)",
                                borderRadius: 1,
                                borderLeft:
                                  mode === "tutorial"
                                    ? "3px solid #4CAF50"
                                    : "3px solid #2196F3",
                              }}
                            >
                              <Typography
                                variant="caption"
                                sx={{
                                  fontWeight: 600,
                                  color: "text.primary",
                                  display: "block",
                                  mb: 0.5,
                                }}
                              >
                                {mode === "quiz"
                                  ? "🧭 Start here:"
                                  : "📖 View Example:"}
                              </Typography>
                              <Box
                                sx={{
                                  display: "flex",
                                  alignItems: "center",
                                  gap: 0.5,
                                }}
                              >
                                <Link
                                  component="button"
                                  variant="caption"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    const storyId = getStoryIdForMode(task);
                                    storyId && handleNavigateToStory(storyId);
                                  }}
                                  sx={{
                                    color:
                                      mode === "tutorial"
                                        ? "#4CAF50"
                                        : "#2196F3",
                                    textAlign: "left",
                                    display: "flex",
                                    alignItems: "center",
                                    gap: 0.5,
                                    fontSize: "0.7rem",
                                    fontWeight: 600,
                                    pointerEvents: "auto",
                                    "&:hover": {
                                      textDecoration: "underline",
                                    },
                                  }}
                                >
                                  {mode === "quiz"
                                    ? "Open Task Page"
                                    : "See Documentation Example"}
                                  <LaunchIcon sx={{ fontSize: 12 }} />
                                </Link>
                              </Box>
                              <Typography
                                variant="caption"
                                sx={{
                                  color: "text.secondary",
                                  display: "block",
                                  mt: 0.5,
                                  fontSize: "0.65rem",
                                  fontStyle: "italic",
                                }}
                              >
                                {mode === "quiz"
                                  ? "Task progress updates automatically from tracked actions."
                                  : "Follow along with the interactive example to learn how it works"}
                              </Typography>
                            </Box>
                          )}
                        </Box>
                      </Collapse>
                    </Box>
                  </Box>
                </CardContent>
              </Card>
            );
          })}
        </List>

        {/* Secret Achievements */}
        {secretTasks.length > 0 && (
          <>
            <Divider sx={{ my: 1, mx: 2 }}>
              <Typography
                variant="caption"
                sx={{ color: "text.secondary", fontSize: "0.65rem" }}
              >
                🎁 Secret Achievements ({completedSecretCount}/
                {secretTasks.length} discovered)
              </Typography>
            </Divider>
            <List sx={{ px: 2 }}>
              {secretTasks.map((task: OnboardingTaskWithCriteria) => {
                const isCompleted = completedTasks.has(task.id);
                return (
                  <Card
                    key={task.id}
                    data-testid="secret-task-item"
                    sx={{
                      mb: 1.5,
                      opacity: isCompleted ? 1 : 0.55,
                      backgroundColor: isCompleted
                        ? "rgba(255, 193, 7, 0.08)"
                        : "transparent",
                      cursor: "default",
                      transition: "opacity 0.3s ease",
                    }}
                  >
                    <CardContent sx={{ p: 1.5 }}>
                      <Box
                        sx={{
                          display: "flex",
                          gap: 1,
                          alignItems: "flex-start",
                        }}
                      >
                        <Checkbox
                          checked={isCompleted}
                          disabled
                          size="small"
                          sx={{
                            mt: 0.5,
                            cursor: "default",
                            pointerEvents: "none",
                          }}
                        />
                        <Box sx={{ flex: 1, minWidth: 0 }}>
                          <Typography
                            variant="subtitle2"
                            sx={{
                              fontWeight: 500,
                              color: isCompleted
                                ? "text.primary"
                                : "text.disabled",
                              textDecoration: isCompleted
                                ? "line-through"
                                : "none",
                            }}
                          >
                            {isCompleted ? task.title : "🔒 Secret Achievement"}
                          </Typography>
                          <Typography
                            variant="caption"
                            sx={{
                              color: "text.disabled",
                              display: "block",
                              mt: 0.5,
                              fontStyle: "italic",
                            }}
                          >
                            {isCompleted
                              ? task.description
                              : "Discover this achievement through exploration"}
                          </Typography>
                          {isCompleted && (
                            <Chip
                              label="✨ Discovered!"
                              size="small"
                              color="warning"
                              sx={{ mt: 0.5, height: 18, fontSize: "0.65rem" }}
                            />
                          )}
                        </Box>
                      </Box>
                    </CardContent>
                  </Card>
                );
              })}
            </List>
          </>
        )}

        {/* Reset Button */}
        <Divider sx={{ mb: 2, mx: 2 }} />
        <Box sx={{ px: 2, pb: 2 }}>
          <Button
            variant="outlined"
            color="error"
            size="small"
            onClick={handleResetProgress}
            sx={{ textTransform: "none" }}
            ariaLabel={false}
          >
            Reset Progress
          </Button>
        </Box>
      </>
    );
  };

  return (
    <ThemeProvider theme={muiTheme}>
      <CardOutline data-testid="onboarding-panel">
        <CardContentWrapper>
          <RewardsConnectionPanel />
          {renderContent()}
        </CardContentWrapper>
      </CardOutline>

      {/* Spotlight Overlay */}
      <SpotlightOverlay
        steps={spotlightSteps}
        currentStepIndex={spotlightCurrentStep}
        isOpen={spotlightOpen}
        isNavigating={isNavigating}
        mode={mode}
        onNext={handleSpotlightNext}
        onSkip={handleSpotlightSkip}
        onComplete={handleSpotlightComplete}
        onClose={handleSpotlightClose}
      />
    </ThemeProvider>
  );
};

export default OnboardingPanel;
