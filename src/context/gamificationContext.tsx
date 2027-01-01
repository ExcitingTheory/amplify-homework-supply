"use client";
/**
 * GamificationContext — Unified context for all gamification state:
 * XP, Progress, Campaign, Squad, SkillTree, and ContentLock.
 *
 * Consolidates 6 separate contexts into one provider with a single
 * useReducer + domain-specific useMemo selectors.
 *
 * @module GamificationContext
 */

import React, {
  createContext,
  useContext,
  useEffect,
  useReducer,
  useCallback,
  useMemo,
  useState,
  useRef,
} from "react";
import type {
  SkillNodeData,
  SkillStatus,
} from "../components/Gamification/SkillTree";
import type { AvatarUnlockConfig } from "../components/Gamification/DiceBearAvatar";
import { XPToast } from "../components/Gamification/XPToast";
import { ChapterUnlockCelebration } from "../components/Gamification/ChapterUnlockCelebration";
import {
  calculateMultipliedXP,
  getLevelInfoWithThresholds,
  XPReason,
} from "../utils/xpCalculation";
import type { StudentXPLog, LevelInfo } from "../utils/xpCalculation";
import { trackBadgeEarned, trackLevelUp } from "../utils/analytics";
import { observeQueryWithPolling } from "../utils/observeQueryWithPolling";
import { squadAction } from "../utils/squadActions";
import {
  sectionCompletionForUnit,
  type SectionCompletionData,
} from "../utils/sectionCompletion";
import {
  gamificationReducer,
  initialState,
  actionTypes,
} from "./reducers/gamificationReducer";
import type {
  ModuleProgress,
  PersonalBest,
  StreakInfo,
  CampaignInfo,
  GroupChallengeInfo,
  SquadInfo,
  SquadMember,
  LockStatus,
} from "./reducers/gamificationReducer";

// Re-export types so consumers can import from this file
export type {
  ModuleProgress,
  PersonalBest,
  StreakInfo,
  CampaignInfo,
  GroupChallengeInfo,
  SquadInfo,
  SquadMember,
  LockStatus,
};

export interface BadgeEntry {
  badgeType: string;
  sourceId?: string | null;
  awardedAt?: string | null;
  sectionID?: string | null;
  unitID?: string | null;
  isAnti?: boolean;
  count?: number;
}

export interface ActiveDebuff {
  badgeType: string;
  appliedAt: string;
  expiresAt: string;
  xpMultiplier?: number;
  temporaryTitle?: string;
  shameText?: string;
  avatarDowngrade?: string;
  hideFromLeaderboard?: boolean;
  extraDrills?: number;
  mascotBorrow?: boolean;
  borrowedSlot?: string;
  borrowedAccessoryId?: string;
}

// ============================================================================
// Context value interface
// ============================================================================

export interface GamificationContextValue {
  // XP
  totalXP: number;
  sectionXP: number;
  level: LevelInfo;
  sectionLevel: LevelInfo;
  xpLogs: StudentXPLog[];
  xpLoading: boolean;

  // Progress
  modules: ModuleProgress[];
  personalBests: PersonalBest[];
  badges: BadgeEntry[];
  activeDebuffs: ActiveDebuff[];
  hasActiveDebuff: (badgeType: string) => boolean;
  streak: StreakInfo | null;
  progressLoading: boolean;

  // Campaign
  campaign: CampaignInfo | null;
  activeChallenges: GroupChallengeInfo[];
  completedChallenges: GroupChallengeInfo[];
  campaignLoading: boolean;

  // Squad
  mySquad: SquadInfo | null;
  myMembership: SquadMember | null;
  squadLeaderboard: SquadInfo[];
  squadMembers: SquadMember[];
  squadLoading: boolean;
  /** Re-fetch the list of squads to join (after joining, leaving or starting one). */
  refreshSquadDirectory: () => void;

  // SkillTree
  skillNodes: SkillNodeData[];
  skillTreeLoading: boolean;
  selectedSkillId: string | null;
  setSelectedSkillId: (id: string | null) => void;

  // ContentLock
  locks: LockStatus[];
  isLocked: (contentId: string, section?: SectionCompletionData) => boolean;
  getLockStatus: (contentId: string, section?: SectionCompletionData) => LockStatus | undefined;
  contentLockLoading: boolean;

  // Global settings (from PlatformSettings singleton)
  avatarUnlockConfig: AvatarUnlockConfig | null;
  platformSettings: any | null;
  autoAnalyzeDocuments: boolean;

  // Overall
  isLoading: boolean;
}

// ============================================================================
// Context
// ============================================================================

const GamificationContext = createContext<GamificationContextValue>({
  // XP
  totalXP: 0,
  sectionXP: 0,
  level: {
    level: 1,
    label: "Beginner",
    xpRequired: 0,
    xpForNextLevel: 100,
    progress: 0,
  },
  sectionLevel: {
    level: 1,
    label: "Beginner",
    xpRequired: 0,
    xpForNextLevel: 100,
    progress: 0,
  },
  xpLogs: [],
  xpLoading: true,

  // Progress
  modules: [],
  personalBests: [],
  badges: [],
  activeDebuffs: [],
  hasActiveDebuff: () => false,
  streak: null,
  progressLoading: true,

  // Campaign
  campaign: null,
  activeChallenges: [],
  completedChallenges: [],
  campaignLoading: true,

  // Squad
  mySquad: null,
  myMembership: null,
  squadLeaderboard: [],
  squadMembers: [],
  squadLoading: true,
  refreshSquadDirectory: () => {},

  // SkillTree
  skillNodes: [],
  skillTreeLoading: true,
  selectedSkillId: null,
  setSelectedSkillId: () => {},

  // ContentLock
  locks: [],
  isLocked: () => false,
  getLockStatus: () => undefined,
  contentLockLoading: true,

  // Global settings
  avatarUnlockConfig: null,
  platformSettings: null,
  autoAnalyzeDocuments: true,

  // Overall
  isLoading: true,
});

// ============================================================================
// Convenience hooks — one per domain, matching the old APIs
// ============================================================================

export function useGamification(): GamificationContextValue {
  return useContext(GamificationContext);
}

/** Drop-in replacement for the old useProgress() hook */
export function useProgress() {
  const ctx = useContext(GamificationContext);
  return {
    modules: ctx.modules,
    personalBests: ctx.personalBests,
    streak: ctx.streak,
    isLoading: ctx.progressLoading,
  };
}

/** Hook for earned badges from StudentProfile */
export function useBadges() {
  const ctx = useContext(GamificationContext);
  return {
    badges: ctx.badges,
    isLoading: ctx.progressLoading,
  };
}

/** Drop-in replacement for the old useCampaign() hook */
export function useCampaign() {
  const ctx = useContext(GamificationContext);
  return {
    campaign: ctx.campaign,
    activeChallenges: ctx.activeChallenges,
    completedChallenges: ctx.completedChallenges,
    isLoading: ctx.campaignLoading,
  };
}

/** Drop-in replacement for the old useSquad() hook */
export function useSquad() {
  const ctx = useContext(GamificationContext);
  return {
    mySquad: ctx.mySquad,
    myMembership: ctx.myMembership,
    squadLeaderboard: ctx.squadLeaderboard,
    squadMembers: ctx.squadMembers,
    isLoading: ctx.squadLoading,
    refreshSquadDirectory: ctx.refreshSquadDirectory,
  };
}

/** Drop-in replacement for the old useSkillTree() hook */
export function useSkillTree() {
  const ctx = useContext(GamificationContext);
  return {
    skillNodes: ctx.skillNodes,
    isLoading: ctx.skillTreeLoading,
    selectedSkillId: ctx.selectedSkillId,
    setSelectedSkillId: ctx.setSelectedSkillId,
  };
}

/** Drop-in replacement for the old useContentLock() hook */
export function useContentLock() {
  const ctx = useContext(GamificationContext);
  return {
    locks: ctx.locks,
    isLocked: ctx.isLocked,
    getLockStatus: ctx.getLockStatus,
    isLoading: ctx.contentLockLoading,
  };
}

/** Drop-in replacement for the old useXP() hook */
export function useXP() {
  const ctx = useContext(GamificationContext);
  return {
    totalXP: ctx.totalXP,
    sectionXP: ctx.sectionXP,
    level: ctx.level,
    sectionLevel: ctx.sectionLevel,
    xpLogs: ctx.xpLogs,
    isLoading: ctx.xpLoading,
    avatarUnlockConfig: ctx.avatarUnlockConfig,
  };
}

/** Access global platform settings (admin-configured singleton) */
export function usePlatformSettings() {
  const ctx = useContext(GamificationContext);
  return {
    platformSettings: ctx.platformSettings,
    autoAnalyzeDocuments: ctx.autoAnalyzeDocuments,
    avatarUnlockConfig: ctx.avatarUnlockConfig,
  };
}

// ============================================================================
// XP Toast friendly labels
// ============================================================================

const REASON_LABELS: Record<string, string> = {
  [XPReason.HOMEWORK_SUBMITTED]: "Homework submitted",
  [XPReason.AI_FEEDBACK_REVISED]: "Revised after AI feedback",
  [XPReason.ALL_BLOCKS_COMPLETED]: "All blocks complete",
  [XPReason.PEER_REVIEW_GIVEN]: "Peer review (reviewer)",
  [XPReason.PEER_REVIEW_HOSTED]: "Peer review (host)",
  [XPReason.NAILED_IT]: "Nailed It!",
  [XPReason.ON_TIME_SUBMISSION]: "On-time submission",
  [XPReason.STREAK_3DAY]: "3-day streak",
  [XPReason.STREAK_7DAY]: "7-day streak",
  [XPReason.STREAK_14DAY]: "14-day streak",
  [XPReason.STREAK_30DAY]: "30-day streak",
  [XPReason.PERFECT_SCORE]: "Perfect score",
  [XPReason.COMEBACK]: "Comeback!",
  [XPReason.PERSONAL_BEST]: "New personal best!",
  [XPReason.EASTER_EGG]: "Secret discovered!",
  [XPReason.SQUAD_CHALLENGE_BONUS]: "Squad challenge bonus",
};

interface XPToastItem {
  id: string;
  xpAmount: number;
  xpReason: string;
}

// ============================================================================
// Provider
// ============================================================================

/**
 * Returns the first value seen for a given content key, so props whose
 * defaults create new instances every render keep a stable identity until
 * their content changes.
 */
function useStableByKey<T>(value: T, key: string): T {
  const cacheRef = useRef<{ key: string; value: T }>({ key, value });
  if (cacheRef.current.key !== key) {
    cacheRef.current = { key, value };
  }
  return cacheRef.current.value;
}

export interface GamificationProviderProps {
  client: any;
  studentId: string;
  sectionID?: string;
  sectionIDs?: string[];
  /**
   * Set when the page is about one section (e.g. a section page). Without it
   * the squad directory lists squads from all of the user's sections; scoping
   * it to the first section the user belongs to left the Squads page empty
   * for students whose squads were in another section.
   */
  explicitSectionID?: string;
  /** Optional map of moduleId → display name for progress rings */
  moduleNames?: Record<string, string>;
  /** Set of badge types the student has earned */
  earnedBadgeTypes?: Set<string>;
  /** Optional sections array — pass from SectionContext to avoid duplicate subscriptions */
  sections?: any[];
  /** Optional assignments array — pass from SectionContext to avoid duplicate subscriptions */
  assignments?: any[];
  /**
   * Show XP toasts and chapter celebrations, and report level-ups and new
   * badges to analytics. Off for a provider nested in another one, which
   * already does.
   */
  celebrations?: boolean;
  children: React.ReactNode;
}

export function GamificationProvider({
  client,
  studentId,
  sectionID,
  sectionIDs = [],
  explicitSectionID,
  moduleNames = {},
  earnedBadgeTypes = new Set(),
  sections: sectionsProp,
  assignments: assignmentsProp,
  celebrations = true,
  children,
}: GamificationProviderProps) {
  const [state, dispatch] = useReducer(gamificationReducer, initialState);

  // The safety-timeout below fires once, 5s after mount, and must read
  // whatever `state` is *at that time* — not the `state` captured when the
  // effect first ran (which would always be the all-loading initial state).
  const stateRef = useRef(state);
  stateRef.current = state;

  // XP toast queue (local state — not in reducer since it triggers UI side-effects)
  const [toastQueue, setToastQueue] = useState<XPToastItem[]>([]);
  const [currentToast, setCurrentToast] = useState<XPToastItem | null>(null);
  const knownXpIdsRef = useRef<Set<string>>(new Set());
  const xpInitialLoadRef = useRef(true);
  const profileVersionRef = useRef(0);
  const challengeVersionMapRef = useRef<Record<string, number>>({});
  const squadVersionMapRef = useRef<Record<string, number>>({});
  const skillVersionMapRef = useRef<Record<string, number>>({});
  const xpLogVersionMapRef = useRef<Record<string, number>>({});
  const unitLockVersionMapRef = useRef<Record<string, number>>({});

  // Stabilize reference-identity of array/object/Set props whose default values
  // (= [], = {}, = new Set()) create new instances on every render, which would
  // cause useEffect/useMemo deps to always appear changed.
  const stableSectionIDs = useStableByKey(sectionIDs, sectionIDs.join(","));
  const stableModuleNames = useStableByKey(
    moduleNames,
    JSON.stringify(moduleNames),
  );
  const stableEarnedBadgeTypes = useStableByKey(
    earnedBadgeTypes,
    [...earnedBadgeTypes].sort().join(","),
  );

  // Stable setter for selectedSkillId
  const setSelectedSkillId = useCallback(
    (id: string | null) =>
      dispatch({ type: actionTypes.SET_SELECTED_SKILL_ID, payload: id }),
    [],
  );

  // ── Safety timeout: if subscriptions never fire, unblock UI after 5s ──
  useEffect(() => {
    const timer = setTimeout(() => {
      // Read via ref, not the `state` closed over when this effect ran (mount) —
      // otherwise this always sees the initial all-loading state and fires
      // every time regardless of whether everything actually resolved sooner.
      const s = stateRef.current;
      const stillLoading =
        s.progressLoading ||
        s.campaignsLoading ||
        s.challengesLoading ||
        s.squadsLoading ||
        s.membershipsLoading ||
        s.skillsLoading ||
        s.skillProgressLoading ||
        s.locksLoading ||
        s.xpLoading;
      if (!stillLoading) return;
      console.warn(
        "[GamificationContext] Safety timeout: forcing loading states to false",
      );
      dispatch({ type: actionTypes.SET_PROGRESS_LOADING, payload: false });
      dispatch({ type: actionTypes.SET_CAMPAIGNS_LOADING, payload: false });
      dispatch({ type: actionTypes.SET_CHALLENGES_LOADING, payload: false });
      dispatch({ type: actionTypes.SET_SQUADS_LOADING, payload: false });
      dispatch({ type: actionTypes.SET_MEMBERSHIPS_LOADING, payload: false });
      dispatch({ type: actionTypes.SET_SKILLS_LOADING, payload: false });
      dispatch({
        type: actionTypes.SET_SKILL_PROGRESS_LOADING,
        payload: false,
      });
      dispatch({ type: actionTypes.SET_LOCKS_LOADING, payload: false });
      dispatch({ type: actionTypes.SET_XP_LOADING, payload: false });
    }, 5000);
    return () => clearTimeout(timer);
  }, []);

  // ── StudentProfile subscription (replaces 7 individual model subs) ──
  useEffect(() => {
    if (!client?.models?.StudentProfile || !studentId) {
      dispatch({ type: actionTypes.SET_PROGRESS_LOADING, payload: false });
      dispatch({
        type: actionTypes.SET_SKILL_PROGRESS_LOADING,
        payload: false,
      });
      dispatch({ type: actionTypes.SET_LOCKS_LOADING, payload: false });
      return;
    }
    const filter = { studentId: { eq: studentId } };

    const processProfile = (data: any[]) => {
      const valid = (data || []).filter((i: any) => i != null && i.id != null);
      const profile = valid[0];
      // Clear loading on every response — previously only cleared when no
      // profile existed, so a real profile left these stuck true until the
      // 5s safety timeout forced them false.
      dispatch({ type: actionTypes.SET_PROGRESS_LOADING, payload: false });
      dispatch({
        type: actionTypes.SET_SKILL_PROGRESS_LOADING,
        payload: false,
      });
      if (!profile) {
        dispatch({ type: actionTypes.SET_LOCKS_LOADING, payload: false });
        return;
      }

      // Version guard: only rerender if incoming version is greater than expected
      if (
        profile._version != null &&
        !(profile._version > profileVersionRef.current)
      ) {
        return;
      }
      profileVersionRef.current = profile._version || 0;

      // Progress (was StudentProgress)
      dispatch({
        type: actionTypes.SET_RAW_MODULES,
        payload: profile.moduleProgress || [],
      });

      // Badges (was StudentBadge)
      dispatch({
        type: actionTypes.SET_RAW_BADGES,
        payload: profile.badges || [],
      });

      // Active debuffs from anti-badges
      dispatch({
        type: actionTypes.SET_RAW_DEBUFFS,
        payload: profile.activeDebuffs || [],
      });

      // Personal bests (was StudentPersonalBest)
      dispatch({
        type: actionTypes.SET_RAW_PERSONAL_BESTS,
        payload: (profile.personalBests || []).map((pb: any) => ({
          ...pb,
          id: pb.unitID,
        })),
      });

      // Streak (was StudentStreak)
      if (profile.currentStreak != null) {
        dispatch({
          type: actionTypes.SET_STREAK,
          payload: {
            currentStreak: profile.currentStreak || 0,
            longestStreak: profile.longestStreak || 0,
            lastActivityDate: profile.lastActivityDate || "",
            freezesRemaining: profile.freezesRemaining || 0,
            freezesUsed: profile.freezesUsed || 0,
          },
        });
      }

      // Skill progress (was StudentSkillProgress)
      dispatch({
        type: actionTypes.SET_RAW_SKILL_PROGRESS,
        payload: (profile.skillProgress || []).map((sp: any) => ({
          ...sp,
          id: sp.skillId,
        })),
      });

      // Content locks are derived from Unit model fields (requiredXP, requiredBadgeId,
      // requiredModuleCompletion) — see Unit subscription below. Not stored on profile.
    };

    // Single observeQuery replaces list() + onCreate + onUpdate
    const subscription = client.models.StudentProfile.observeQuery({
      filter,
    }).subscribe({
      next: ({ items }: any) => {
        processProfile(items);
      },
      error: (err: any) => {
        const msg = err?.message || err?.errors?.[0]?.message || String(err);
        if (!msg.includes("DuplicatedOperationError"))
          console.error("[GamificationContext] StudentProfile error:", err);
      },
    });

    return () => subscription.unsubscribe();
  }, [client, studentId]);

  // ── GroupChallenge subscription (includes campaign + contributions) ──
  useEffect(() => {
    if (!client?.models?.GroupChallenge) {
      dispatch({ type: actionTypes.SET_CAMPAIGNS_LOADING, payload: false });
      dispatch({ type: actionTypes.SET_CHALLENGES_LOADING, payload: false });
      return;
    }

    const normalizedSectionIDs = Array.from(
      new Set((stableSectionIDs || []).filter(Boolean)),
    );
    const primarySectionID = sectionID || normalizedSectionIDs[0];
    if (!primarySectionID && normalizedSectionIDs.length === 0) {
      dispatch({ type: actionTypes.SET_CAMPAIGNS_LOADING, payload: false });
      dispatch({ type: actionTypes.SET_CHALLENGES_LOADING, payload: false });
      return;
    }

    const cohortSet = new Set(
      normalizedSectionIDs.length > 0
        ? normalizedSectionIDs
        : [primarySectionID],
    );

    const filter =
      cohortSet.size === 1
        ? { sectionID: { eq: Array.from(cohortSet)[0] } }
        : undefined;

    const processData = (data: any[]) => {
      const valid = (data || [])
        .filter((i: any) => i != null && i.id != null)
        .filter((i: any) => cohortSet.has(i.sectionID));

      // Clear loading on every response — previously only cleared in the
      // early-guard, so a real GroupChallenge response left these stuck true
      // until the 5s safety timeout forced them false.
      dispatch({ type: actionTypes.SET_CAMPAIGNS_LOADING, payload: false });
      dispatch({ type: actionTypes.SET_CHALLENGES_LOADING, payload: false });

      // Version map guard
      const hasChanges = valid.some((item: any) => {
        const tracked = challengeVersionMapRef.current[item.id];
        return tracked == null || item._version > tracked;
      });
      if (!hasChanges && Object.keys(challengeVersionMapRef.current).length > 0)
        return;

      challengeVersionMapRef.current = {};
      valid.forEach((item: any) => {
        challengeVersionMapRef.current[item.id] = item._version;
      });

      dispatch({ type: actionTypes.SET_RAW_CHALLENGES, payload: valid });
      // Extract campaign info deterministically from ordered chapter data.
      // Prefer the active chapter with the smallest chapterOrder.
      // Fallback to the smallest chapterOrder overall, then first available.
      const challengeWithNarrative = valid.filter(
        (c: any) => c.setting || c.stakes,
      );
      const orderedNarrative = [...challengeWithNarrative].sort(
        (a: any, b: any) => {
          const aOrder = a.chapterOrder ?? Number.MAX_SAFE_INTEGER;
          const bOrder = b.chapterOrder ?? Number.MAX_SAFE_INTEGER;
          return aOrder - bOrder;
        },
      );
      const campaignChallenge =
        orderedNarrative.find((c: any) => c.active !== false) ||
        orderedNarrative[0] ||
        valid[0];
      dispatch({
        type: actionTypes.SET_RAW_CAMPAIGNS,
        payload: campaignChallenge ? [campaignChallenge] : [],
      });
    };

    const subscription = client.models.GroupChallenge.observeQuery(
      filter ? { filter } : undefined,
    ).subscribe({
      next: ({ items }: any) => {
        processData(items);
      },
      error: (err: any) => {
        const msg = err?.message || err?.errors?.[0]?.message || String(err);
        if (!msg.includes("DuplicatedOperationError"))
          console.error("[GamificationContext] GroupChallenge error:", err);
      },
    });

    return () => subscription.unsubscribe();
  }, [client, sectionID, stableSectionIDs]);

  // ── Squad subscription (includes members) ───────────────────────
  useEffect(() => {
    if (!client?.models?.Squad) {
      dispatch({ type: actionTypes.SET_SQUADS_LOADING, payload: false });
      dispatch({ type: actionTypes.SET_MEMBERSHIPS_LOADING, payload: false });
      return;
    }
    const filter = sectionID ? { sectionID: { eq: sectionID } } : undefined;

    const processSquads = (data: any[]) => {
      const valid = (data || []).filter((i: any) => i != null && i.id != null);

      // Clear loading on every response — previously only cleared in the
      // early-guard, so a real Squad response left these stuck true until
      // the 5s safety timeout forced them false.
      dispatch({ type: actionTypes.SET_SQUADS_LOADING, payload: false });
      dispatch({ type: actionTypes.SET_MEMBERSHIPS_LOADING, payload: false });

      // Version map guard
      const hasChanges = valid.some((item: any) => {
        const tracked = squadVersionMapRef.current[item.id];
        return tracked == null || item._version > tracked;
      });
      if (!hasChanges && Object.keys(squadVersionMapRef.current).length > 0)
        return;

      squadVersionMapRef.current = {};
      valid.forEach((item: any) => {
        squadVersionMapRef.current[item.id] = item._version;
      });

      dispatch({ type: actionTypes.SET_RAW_SQUADS, payload: valid });
      // Extract memberships from Squad.members arrays
      const allMemberships: any[] = [];
      for (const squad of valid) {
        for (const member of squad.members || []) {
          allMemberships.push({
            ...member,
            id: `${squad.id}-${member.studentId}`,
            squadId: squad.id,
          });
        }
      }
      dispatch({
        type: actionTypes.SET_RAW_MEMBERSHIPS,
        payload: allMemberships,
      });
    };

    // Students read only their own squad (memberIds); instructors read their
    // sections' squads (instructorGroup). Live updates are filtered by the
    // user's groups; the helper polls instead for users in too many groups
    // for that filter. Other squads to join come from the directory below.
    const subscription = observeQueryWithPolling(
      client.models.Squad as any,
      filter ? { filter } : undefined,
      {
        next: (items: any[]) => {
          processSquads(items);
        },
        error: (err: any) => {
          const msg = err?.message || err?.errors?.[0]?.message || String(err);
          if (!msg.includes("DuplicatedOperationError"))
            console.error("[GamificationContext] Squad error:", err);
        },
      },
    );

    return () => subscription.unsubscribe();
  }, [client, sectionID]);

  // ── Squad directory (squads to join) ───────────────────────────
  // Names, crests and members' avatars of every squad in the user's
  // sections, from listSectionSquads. No posts or team XP.
  const [squadDirectory, setSquadDirectory] = useState<any[]>([]);
  const [squadDirectoryVersion, setSquadDirectoryVersion] = useState(0);
  const refreshSquadDirectory = useCallback(
    () => setSquadDirectoryVersion((v) => v + 1),
    [],
  );
  const readableSquadKey = state.rawSquads
    .map((s: any) => s.id)
    .sort()
    .join(",");
  useEffect(() => {
    if (typeof client?.queries?.listSectionSquads !== "function") return;
    let cancelled = false;
    squadAction<any[]>(
      client,
      "listSectionSquads",
      explicitSectionID ? { sectionId: explicitSectionID } : {},
    )
      .then((entries) => {
        if (!cancelled) setSquadDirectory(Array.isArray(entries) ? entries : []);
      })
      .catch((err) => {
        if (!cancelled) console.warn("[GamificationContext] Squad directory error:", err);
      });
    return () => {
      cancelled = true;
    };
  }, [client, explicitSectionID, squadDirectoryVersion, readableSquadKey]);

  // ── Skill definitions subscription ─────────────────────────────
  useEffect(() => {
    if (!client?.models?.Skill) {
      dispatch({ type: actionTypes.SET_SKILLS_LOADING, payload: false });
      return;
    }
    const filter = sectionID ? { sectionID: { eq: sectionID } } : undefined;

    const subscription = client.models.Skill.observeQuery(
      filter ? { filter } : undefined,
    ).subscribe({
      next: ({ items }: any) => {
        const valid = (items || []).filter(
          (i: any) => i != null && i.id != null,
        );

        // Clear loading on every response — previously only cleared in the
        // early-guard, so a real Skill response left this stuck true until
        // the 5s safety timeout forced it false.
        dispatch({ type: actionTypes.SET_SKILLS_LOADING, payload: false });

        // Version map guard
        const hasChanges = valid.some((item: any) => {
          const tracked = skillVersionMapRef.current[item.id];
          return tracked == null || item._version > tracked;
        });
        if (!hasChanges && Object.keys(skillVersionMapRef.current).length > 0)
          return;

        skillVersionMapRef.current = {};
        valid.forEach((item: any) => {
          skillVersionMapRef.current[item.id] = item._version;
        });

        dispatch({ type: actionTypes.SET_RAW_SKILLS, payload: valid });
      },
      error: (err: any) => {
        const msg = err?.message || err?.errors?.[0]?.message || String(err);
        if (!msg.includes("DuplicatedOperationError"))
          console.error("[GamificationContext] Skill error:", err);
      },
    });

    return () => subscription.unsubscribe();
  }, [client, sectionID]);

  // ── Unit subscription (content lock fields) ─────────────────────
  // Reads requiredXP, requiredBadgeId, requiredModuleCompletion from
  // published units to derive content locks. This is the source of truth
  // for XP/badge/completion gates — NOT StudentProfile.contentLocks.
  useEffect(() => {
    if (!client?.models?.Unit || !studentId) {
      unitLockVersionMapRef.current = {};
      dispatch({ type: actionTypes.SET_RAW_LOCKS, payload: [] });
      return;
    }

    const subscription = client.models.Unit.observeQuery({
      filter: { status: { eq: "PUBLISHED" } },
    }).subscribe({
      next: ({ items }: any) => {
        const valid = (items || []).filter(
          (u: any) => u != null && u.id != null && u.deletedAt == null,
        );

        // Clear loading on every response — previously only cleared in the
        // early-guard/error path, so a real Unit response left this stuck
        // true until the 5s safety timeout forced it false.
        dispatch({ type: actionTypes.SET_LOCKS_LOADING, payload: false });

        // Version map guard
        const hasChanges = valid.some((item: any) => {
          const tracked = unitLockVersionMapRef.current[item.id];
          return tracked == null || item._version > tracked;
        });
        if (
          !hasChanges &&
          Object.keys(unitLockVersionMapRef.current).length > 0
        )
          return;

        unitLockVersionMapRef.current = {};
        valid.forEach((item: any) => {
          unitLockVersionMapRef.current[item.id] = item._version;
        });

        // Extract units that have at least one lock requirement set
        const lockData = valid
          .filter(
            (u: any) =>
              (u.requiredXP != null && u.requiredXP > 0) ||
              u.requiredBadgeId ||
              (u.requiredModuleCompletion != null &&
                u.requiredModuleCompletion > 0),
          )
          .map((u: any) => ({
            contentId: u.id,
            requiredXP: u.requiredXP || undefined,
            requiredBadgeId: u.requiredBadgeId || undefined,
            requiredModuleCompletion: u.requiredModuleCompletion || undefined,
          }));

        dispatch({ type: actionTypes.SET_RAW_LOCKS, payload: lockData });
      },
      error: (err: any) => {
        const msg = err?.message || err?.errors?.[0]?.message || String(err);
        if (!msg.includes("DuplicatedOperationError"))
          console.error("[GamificationContext] Unit lock error:", err);
        dispatch({ type: actionTypes.SET_LOCKS_LOADING, payload: false });
      },
    });

    return () => subscription.unsubscribe();
  }, [client, studentId]);

  // ── PlatformSettings subscription (global singleton) ────────
  // One record for the whole platform: XP multipliers, level thresholds,
  // avatar unlock config, badge toggles, caps, AI settings. Admin-only write.
  const [globalSettings, setGlobalSettings] = useState<any>(null);

  useEffect(() => {
    if (!client?.models?.PlatformSettings) return;

    const subscription =
      client.models.PlatformSettings.observeQuery().subscribe({
        next: ({ items }: any) => {
          const valid = (items || []).filter(
            (item: any) => item != null && item.id != null,
          );
          // Take the first (and only) record
          setGlobalSettings(valid[0] || null);
        },
        error: (err: any) => {
          const msg =
            err?.message ||
            err?.errors?.[0]?.message ||
            err?.error?.errors?.[0]?.message ||
            String(err);
          if (!msg.includes("DuplicatedOperationError")) {
            console.warn("[GamificationContext] PlatformSettings error:", msg);
          }
        },
      });

    return () => subscription.unsubscribe();
  }, [client]);

  // ── Linear Lock data (Sections, Assignments, Grades) ───────────
  // Sections and Assignments are accepted from parent contexts via props —
  // zero additional API calls for those models.
  // Grades are fetched only when a section actually has linearLockEnabled,
  // since no existing context provides all grades across all units.
  useEffect(() => {
    if (sectionsProp !== undefined) {
      dispatch({ type: actionTypes.SET_RAW_SECTIONS, payload: sectionsProp });
    } else {
      dispatch({ type: actionTypes.SET_SECTIONS_LOADING, payload: false });
    }
  }, [sectionsProp]);

  useEffect(() => {
    if (assignmentsProp !== undefined) {
      dispatch({
        type: actionTypes.SET_RAW_ASSIGNMENTS,
        payload: assignmentsProp,
      });
    } else {
      dispatch({ type: actionTypes.SET_ASSIGNMENTS_LOADING, payload: false });
    }
  }, [assignmentsProp]);

  // Grades: fetch only when linear lock is enabled on at least one section
  const gradesFetchedRef = useRef(false);
  useEffect(() => {
    const hasLinearLock = (sectionsProp || []).some(
      (s: any) => s?.linearLockEnabled,
    );
    if (
      !hasLinearLock ||
      !client?.models?.Grade ||
      !studentId ||
      gradesFetchedRef.current
    ) {
      dispatch({ type: actionTypes.SET_GRADES_LOADING, payload: false });
      return;
    }
    gradesFetchedRef.current = true;

    client.models.Grade.list()
      .then(({ data }: { data: any[] }) => {
        const valid = (data || []).filter(
          (g: any) => g != null && g.id != null,
        );
        dispatch({ type: actionTypes.SET_RAW_GRADES, payload: valid });
      })
      .catch((err: any) => {
        console.error(
          "[GamificationContext] Grade fetch for linear lock error:",
          err,
        );
        dispatch({ type: actionTypes.SET_GRADES_LOADING, payload: false });
      });
  }, [sectionsProp, client, studentId]);

  // ── XP subscription ─────────────────────────────────────────────
  useEffect(() => {
    if (!client?.models?.StudentXPLog || !studentId) {
      dispatch({ type: actionTypes.SET_XP_LOADING, payload: false });
      return;
    }
    const filter = { studentId: { eq: studentId } };

    const processXPLogs = (data: any[]) => {
      const valid = (data || []).filter((i: any) => i != null && i.id != null);

      // Clear loading on every response — previously only cleared in the
      // early-guard, so a real StudentXPLog response left this stuck true
      // until the 5s safety timeout forced it false.
      dispatch({ type: actionTypes.SET_XP_LOADING, payload: false });

      // Version map guard
      const hasChanges = valid.some((item: any) => {
        const tracked = xpLogVersionMapRef.current[item.id];
        return tracked == null || item._version > tracked;
      });
      if (!hasChanges && Object.keys(xpLogVersionMapRef.current).length > 0)
        return;

      xpLogVersionMapRef.current = {};
      valid.forEach((item: any) => {
        xpLogVersionMapRef.current[item.id] = item._version;
      });

      dispatch({ type: actionTypes.SET_XP_LOGS, payload: valid });

      // Queue toasts for new entries (skip initial load)
      if (!xpInitialLoadRef.current) {
        const newEntries = valid.filter(
          (item: any) => !knownXpIdsRef.current.has(item.id),
        );
        for (const entry of newEntries) {
          setToastQueue((prev) => [
            ...prev,
            {
              id: entry.id,
              xpAmount: entry.xpAmount,
              xpReason: REASON_LABELS[entry.reason] || entry.reason,
            },
          ]);
        }
      }

      knownXpIdsRef.current = new Set(valid.map((item: any) => item.id));
      xpInitialLoadRef.current = false;
    };

    const subscription = client.models.StudentXPLog.observeQuery({
      filter,
    }).subscribe({
      next: ({ items }: any) => {
        processXPLogs(items);
      },
      error: (err: any) => {
        const msg = err?.message || err?.errors?.[0]?.message || String(err);
        if (!msg.includes("DuplicatedOperationError"))
          console.error("[GamificationContext] XPLog error:", err);
      },
    });

    return () => subscription.unsubscribe();
  }, [client, studentId]);

  // ── XP toast queue — show one at a time ─────────────────────────
  useEffect(() => {
    if (currentToast || toastQueue.length === 0) return;
    const [next, ...rest] = toastQueue;
    setCurrentToast(next);
    setToastQueue(rest);
  }, [toastQueue, currentToast]);

  const handleToastClose = useCallback(() => setCurrentToast(null), []);

  // ── Derived: XP ─────────────────────────────────────────────────
  // Parse multipliers and level thresholds from global settings
  const xpMultipliers = useMemo<Record<string, number> | null>(() => {
    if (!globalSettings?.xpMultipliers) return null;
    try {
      return typeof globalSettings.xpMultipliers === "string"
        ? JSON.parse(globalSettings.xpMultipliers)
        : globalSettings.xpMultipliers;
    } catch {
      return null;
    }
  }, [globalSettings?.xpMultipliers]);

  const dbLevelThresholds = useMemo<
    { level: number; xpRequired: number; title?: string }[] | null
  >(() => {
    if (!globalSettings?.levelThresholds) return null;
    try {
      const parsed =
        typeof globalSettings.levelThresholds === "string"
          ? JSON.parse(globalSettings.levelThresholds)
          : globalSettings.levelThresholds;
      return Array.isArray(parsed) && parsed.length > 0 ? parsed : null;
    } catch {
      return null;
    }
  }, [globalSettings?.levelThresholds]);

  // Total XP applies multipliers globally (all logs)
  const computedTotalXP = useMemo(
    () => calculateMultipliedXP(state.xpLogs, xpMultipliers),
    [state.xpLogs, xpMultipliers],
  );
  // Level uses DB thresholds when configured, otherwise hardcoded defaults
  const level = useMemo(
    () => getLevelInfoWithThresholds(computedTotalXP, dbLevelThresholds),
    [computedTotalXP, dbLevelThresholds],
  );

  // Section-scoped XP: only XP logs matching the current sectionID
  const computedSectionXP = useMemo(() => {
    if (!sectionID) return 0;
    const sectionLogs = state.xpLogs.filter(
      (log: any) => log.sectionID === sectionID,
    );
    return calculateMultipliedXP(sectionLogs, xpMultipliers);
  }, [state.xpLogs, sectionID, xpMultipliers]);
  const sectionLevel = useMemo(
    () => getLevelInfoWithThresholds(computedSectionXP, dbLevelThresholds),
    [computedSectionXP, dbLevelThresholds],
  );

  // Avatar unlock config from global settings
  const avatarUnlockConfig = useMemo<AvatarUnlockConfig | null>(() => {
    if (!globalSettings?.avatarUnlockConfig) return null;
    try {
      const parsed =
        typeof globalSettings.avatarUnlockConfig === "string"
          ? JSON.parse(globalSettings.avatarUnlockConfig)
          : globalSettings.avatarUnlockConfig;
      return parsed?.unlocks?.length ? parsed : null;
    } catch {
      return null;
    }
  }, [globalSettings?.avatarUnlockConfig]);

  // ── Derived: Progress ───────────────────────────────────────────
  const modules = useMemo<ModuleProgress[]>(
    () =>
      state.rawModules.map((m: any) => ({
        moduleId: m.moduleId,
        moduleName: stableModuleNames[m.moduleId] || m.moduleId,
        completionPercent: m.completionPercent || 0,
        totalWorkbooks: m.totalWorkbooks || 0,
        completedWorkbooks: m.completedWorkbooks || 0,
      })),
    [state.rawModules, stableModuleNames],
  );

  const personalBests = useMemo<PersonalBest[]>(
    () =>
      state.rawPersonalBests.map((pb: any) => ({
        id: pb.id,
        unitID: pb.unitID,
        bestScore: pb.bestScore,
        previousBest: pb.previousBest ?? null,
        achievedAt: pb.achievedAt || "",
      })),
    [state.rawPersonalBests],
  );

  const badges = useMemo<BadgeEntry[]>(
    () =>
      (state.rawBadges || []).map((b: any) => ({
        badgeType: b.badgeType,
        sourceId: b.sourceId || null,
        awardedAt: b.awardedAt || null,
        sectionID: b.sectionID || null,
        unitID: b.unitID || null,
        isAnti: b.isAnti || false,
        count: b.count || 1,
      })),
    [state.rawBadges],
  );

  // Emit analytics when the student levels up (baseline is set on first render)
  const prevLevelRef = useRef<number | null>(null);
  useEffect(() => {
    const current = level?.level;
    if (!celebrations || current == null) return;
    if (prevLevelRef.current == null) {
      prevLevelRef.current = current;
      return;
    }
    if (current > prevLevelRef.current) {
      trackLevelUp(current, computedTotalXP);
    }
    prevLevelRef.current = current;
  }, [celebrations, level?.level, computedTotalXP]);

  // Emit analytics when a new (non-anti) badge is earned
  const trackedBadgesRef = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!celebrations) return;
    const keys = new Set(
      badges
        .filter((b) => !b.isAnti)
        .map((b) => `${b.badgeType}:${b.sourceId ?? ""}`),
    );
    if (trackedBadgesRef.current == null) {
      trackedBadgesRef.current = keys;
      return;
    }
    keys.forEach((key) => {
      if (!trackedBadgesRef.current?.has(key)) {
        trackBadgeEarned(key.split(":")[0]);
      }
    });
    trackedBadgesRef.current = keys;
  }, [celebrations, badges]);

  const activeDebuffs = useMemo<ActiveDebuff[]>(() => {
    try {
      const raw =
        typeof state.rawDebuffs === "string"
          ? JSON.parse(state.rawDebuffs || "[]")
          : state.rawDebuffs || [];
      const now = Date.now();
      return (raw as any[]).filter(
        (d) => d && d.expiresAt && new Date(d.expiresAt).getTime() > now,
      );
    } catch {
      return [];
    }
  }, [state.rawDebuffs]);

  const hasActiveDebuff = useCallback(
    (badgeType: string) => activeDebuffs.some((d) => d.badgeType === badgeType),
    [activeDebuffs],
  );

  // ── Derived: Campaign ───────────────────────────────────────────
  const campaign = useMemo<CampaignInfo | null>(() => {
    if (state.rawCampaigns.length === 0) return null;
    const c = state.rawCampaigns[0];
    return {
      id: c.id,
      sectionID: c.sectionID,
      title: c.title,
      setting: c.setting,
      stakes: c.stakes,
      systemPromptSeed: c.systemPromptSeed,
    };
  }, [state.rawCampaigns]);

  const { activeChallenges, completedChallenges } = useMemo(() => {
    const active: GroupChallengeInfo[] = [];
    const completed: GroupChallengeInfo[] = [];
    state.rawChallenges.forEach((ch: any) => {
      const info: GroupChallengeInfo = {
        id: ch.id,
        sectionID: ch.sectionID,
        title: ch.title,
        targetXP: ch.targetXP,
        currentXP: ch.currentXP || 0,
        deadline: ch.deadline,
        active: ch.active !== false,
        bonusMultiplier: ch.bonusMultiplier || 1.5,
        chapterOrder: ch.chapterOrder,
        setting: ch.setting,
        stakes: ch.stakes,
        linkedUnitIds: ch.linkedUnitIds || [],
        contributions: ch.contributions || [],
        progressPercent:
          ch.targetXP > 0
            ? Math.min(
                100,
                Math.round(((ch.currentXP || 0) / ch.targetXP) * 100),
              )
            : 0,
      };
      if (info.active) active.push(info);
      else completed.push(info);
    });
    return { activeChallenges: active, completedChallenges: completed };
  }, [state.rawChallenges]);

  // ── Chapter-unlock celebration detection ────────────────────────
  const prevCompletedIdsRef = useRef<Set<string>>(new Set());
  const [chapterCelebration, setChapterCelebration] = useState<{
    open: boolean;
    title: string;
    order: number | null;
    nextTitle: string | null;
  }>({ open: false, title: "", order: null, nextTitle: null });

  useEffect(() => {
    if (completedChallenges.length === 0) return;
    const currentIds = new Set(completedChallenges.map((c) => c.id));
    const prevIds = prevCompletedIdsRef.current;

    // Skip first mount — just record baseline
    if (prevIds.size === 0) {
      prevCompletedIdsRef.current = currentIds;
      return;
    }

    // Find newly completed challenges
    for (const ch of completedChallenges) {
      if (!prevIds.has(ch.id)) {
        // Find next chapter in sequence
        const allSorted = [...activeChallenges, ...completedChallenges].sort(
          (a, b) => (a.chapterOrder || 0) - (b.chapterOrder || 0),
        );
        const idx = allSorted.findIndex((c) => c.id === ch.id);
        const next =
          idx >= 0 && idx < allSorted.length - 1 ? allSorted[idx + 1] : null;

        setChapterCelebration({
          open: true,
          title: ch.title,
          order: ch.chapterOrder ?? null,
          nextTitle: next?.title ?? null,
        });
        break; // One celebration at a time
      }
    }

    prevCompletedIdsRef.current = currentIds;
  }, [completedChallenges, activeChallenges]);

  // ── Derived: Squad ──────────────────────────────────────────────
  const myMembership = useMemo<SquadMember | null>(() => {
    const found = state.rawMemberships.find(
      (m: any) => m.studentId === studentId,
    );
    if (!found) return null;
    return {
      id: found.id,
      squadId: found.squadId,
      studentId: found.studentId,
      role: found.role || "MEMBER",
      joinedAt: found.joinedAt,
    };
  }, [state.rawMemberships, studentId]);

  const memberCountMap = useMemo(() => {
    const counts = new Map<string, number>();
    state.rawMemberships.forEach((m: any) => {
      counts.set(m.squadId, (counts.get(m.squadId) || 0) + 1);
    });
    return counts;
  }, [state.rawMemberships]);

  const squadLeaderboard = useMemo<SquadInfo[]>(
    () =>
      state.rawSquads
        .map((g: any) => ({
          id: g.id,
          name: g.name,
          sectionID: g.sectionID,
          totalXP: g.totalXP || 0,
          crestSvg: g.crestSvg || null,
          description: g.description,
          memberCount: memberCountMap.get(g.id) || 0,
          members: (g.members || []).map((m: any) => ({
            studentId: m.studentId,
            role: m.role,
            avatarStyle: m.avatarStyle,
            avatarOverrides:
              typeof m.avatarOverrides === "string"
                ? JSON.parse(m.avatarOverrides)
                : m.avatarOverrides,
            avatarSeed: m.avatarSeed || m.studentId,
          })),
          posts: g.posts || [],
        }))
        // Squads the user can't read in full (not theirs) come from the
        // directory: no posts, no team XP.
        .concat(
          squadDirectory
            .filter(
              (entry: any) =>
                entry?.id &&
                !state.rawSquads.some((g: any) => g.id === entry.id),
            )
            .map((entry: any) => ({
              id: entry.id,
              name: entry.name,
              sectionID: entry.sectionID,
              totalXP: 0,
              crestSvg: entry.crestSvg || null,
              description: entry.description ?? undefined,
              memberCount: entry.memberCount || 0,
              members: (entry.members || []).map((m: any) => ({
                studentId: m.studentId,
                role: m.role ?? undefined,
                avatarStyle: m.avatarStyle ?? undefined,
                avatarOverrides: (() => {
                  if (typeof m.avatarOverrides !== "string") {
                    return m.avatarOverrides ?? undefined;
                  }
                  try {
                    return JSON.parse(m.avatarOverrides);
                  } catch {
                    return undefined;
                  }
                })(),
                avatarSeed: m.avatarSeed || m.studentId,
              })),
              posts: [],
            })),
        )
        .sort((a: SquadInfo, b: SquadInfo) => b.totalXP - a.totalXP),
    [state.rawSquads, memberCountMap, squadDirectory],
  );

  const mySquad = useMemo<SquadInfo | null>(() => {
    if (!myMembership) return null;
    return squadLeaderboard.find((g) => g.id === myMembership.squadId) || null;
  }, [myMembership, squadLeaderboard]);

  const squadMembers = useMemo<SquadMember[]>(() => {
    if (!myMembership) return [];
    return state.rawMemberships
      .filter((m: any) => m.squadId === myMembership.squadId)
      .map((m: any) => ({
        id: m.id,
        squadId: m.squadId,
        studentId: m.studentId,
        role: m.role || "MEMBER",
        joinedAt: m.joinedAt,
      }));
  }, [state.rawMemberships, myMembership]);

  // ── Derived: SkillTree ──────────────────────────────────────────
  const skillNodes = useMemo<SkillNodeData[]>(() => {
    const progressBySkill = new Map<string, string>(
      state.rawSkillProgress.map((p: any) => [p.skillId, p.status]),
    );
    return state.rawSkills.map((skill: any) => {
      const status = (progressBySkill.get(skill.id) || "LOCKED") as SkillStatus;
      let prerequisites: string[] = [];
      if (skill.prerequisites) {
        try {
          const parsed =
            typeof skill.prerequisites === "string"
              ? JSON.parse(skill.prerequisites)
              : skill.prerequisites;
          if (Array.isArray(parsed)) prerequisites = parsed;
        } catch {
          // ignore malformed
        }
      }
      return {
        skillId: skill.id,
        title: skill.title,
        description: skill.description || undefined,
        status,
        xpReward: skill.xpReward ?? undefined,
        prerequisites,
        sectionID: skill.sectionID || undefined,
      };
    });
  }, [state.rawSkills, state.rawSkillProgress]);

  // ── Derived: ContentLock ────────────────────────────────────────
  const locks = useMemo<LockStatus[]>(() => {
    return state.rawLocks.map((lock: any) => {
      let isLockedVal = false;
      const status: LockStatus = { contentId: lock.contentId, isLocked: false };

      if (lock.requiredXP != null && lock.requiredXP > 0) {
        status.requiredXP = lock.requiredXP;
        status.currentXP = computedTotalXP;
        if (computedTotalXP < lock.requiredXP) isLockedVal = true;
      }
      if (lock.requiredBadgeId) {
        status.requiredBadge = lock.requiredBadgeId;
        status.hasBadge =
          stableEarnedBadgeTypes.has(lock.requiredBadgeId) ||
          badges.some((b) => !b.isAnti && b.badgeType === lock.requiredBadgeId);
        if (!status.hasBadge) isLockedVal = true;
      }
      if (
        lock.requiredModuleCompletion != null &&
        lock.requiredModuleCompletion > 0
      ) {
        status.requiredCompletion = lock.requiredModuleCompletion;
        status.currentCompletion = 0;
        isLockedVal = true;
      }
      status.isLocked = isLockedVal;
      return status;
    });
  }, [
    state.rawLocks,
    computedTotalXP,
    stableEarnedBadgeTypes,
    badges,
  ]);

  // ── Derived: Linear Lock (sequential by due date) ───────────────
  const linearLocks = useMemo<LockStatus[]>(() => {
    // Find sections with linearLockEnabled
    const linearSections = state.rawSections.filter(
      (s: any) => s.linearLockEnabled,
    );
    if (linearSections.length === 0) return [];

    const completedUnitIds = new Set(
      state.rawGrades.filter((g: any) => g.complete).map((g: any) => g.unitID),
    );

    const now = new Date();
    const result: LockStatus[] = [];

    for (const section of linearSections) {
      // Get assignments for this section, sorted by dueDate ascending
      const sectionAssignments = state.rawAssignments
        .filter((a: any) => a.sectionID === section.id && a.dueDate)
        .sort(
          (a: any, b: any) =>
            new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime(),
        );

      if (sectionAssignments.length < 2) continue;

      // First assignment is always unlocked; subsequent ones require prior completion
      // OR their unlockDate has passed
      let blocked = false;
      for (let i = 1; i < sectionAssignments.length; i++) {
        const prevAssignment = sectionAssignments[i - 1];
        const currentAssignment = sectionAssignments[i];

        if (!blocked && !completedUnitIds.has(prevAssignment.unitID)) {
          blocked = true;
        }

        if (blocked) {
          // Check if date-based unlock overrides the linear lock
          const unlockDate = currentAssignment.unlockDate;
          const unlockedByDate = unlockDate && new Date(unlockDate) <= now;

          if (!unlockedByDate) {
            result.push({
              contentId: currentAssignment.unitID,
              isLocked: true,
              requiredPriorUnitId: prevAssignment.unitID,
              unlockDate: unlockDate || undefined,
            });
          }
        }
      }

      // Also apply linear lock to challenges (chapters) in this section
      const sectionChallenges = state.rawChallenges
        .filter(
          (c: any) => c.sectionID === section.id && c.chapterOrder != null,
        )
        .sort(
          (a: any, b: any) => (a.chapterOrder || 0) - (b.chapterOrder || 0),
        );

      if (sectionChallenges.length >= 2) {
        let challengeBlocked = false;
        for (let i = 1; i < sectionChallenges.length; i++) {
          const prevChallenge = sectionChallenges[i - 1];
          const currentChallenge = sectionChallenges[i];

          // A challenge chapter is "complete" when currentXP >= targetXP or active === false
          const prevComplete =
            !prevChallenge.active ||
            (prevChallenge.currentXP || 0) >= prevChallenge.targetXP;
          if (!challengeBlocked && !prevComplete) {
            challengeBlocked = true;
          }

          if (challengeBlocked) {
            const unlockDate = currentChallenge.unlockDate;
            const unlockedByDate = unlockDate && new Date(unlockDate) <= now;

            if (!unlockedByDate) {
              result.push({
                contentId: currentChallenge.id,
                isLocked: true,
                requiredPriorUnitId: prevChallenge.id,
                requiredPriorUnitName: prevChallenge.title,
                unlockDate: unlockDate || undefined,
              });
            }
          }
        }
      }
    }

    return result;
  }, [
    state.rawSections,
    state.rawAssignments,
    state.rawGrades,
    state.rawChallenges,
  ]);

  // ── Combined lock map (ContentLock + Linear Lock) ───────────────
  const lockMap = useMemo(() => {
    const map = new Map<string, LockStatus>(locks.map((l) => [l.contentId, l]));
    // Merge linear locks — if already locked by ContentLock, keep that; otherwise add linear lock
    for (const ll of linearLocks) {
      const existing = map.get(ll.contentId);
      if (existing) {
        // Already locked by ContentLock — add linear lock info
        if (!existing.isLocked) {
          map.set(ll.contentId, { ...existing, ...ll });
        } else {
          // Both locked — merge the linear fields into existing
          map.set(ll.contentId, {
            ...existing,
            requiredPriorUnitId: ll.requiredPriorUnitId,
          });
        }
      } else {
        map.set(ll.contentId, ll);
      }
    }
    return map;
  }, [locks, linearLocks]);

  const getLockStatus = useCallback(
    (contentId: string, section?: SectionCompletionData) => {
      const status = lockMap.get(contentId);
      if (!status || !section || status.requiredCompletion == null) return status;
      const completion = sectionCompletionForUnit(contentId, section);
      const otherLock =
        (status.requiredXP != null && (status.currentXP ?? 0) < status.requiredXP) ||
        (!!status.requiredBadge && !status.hasBadge) ||
        linearLocks.some((lock) => lock.contentId === contentId && lock.isLocked);
      return {
        ...status,
        currentCompletion: completion ?? 0,
        isLocked: otherLock || completion == null || completion < status.requiredCompletion,
      };
    },
    [lockMap, linearLocks],
  );
  const isLockedFn = useCallback(
    (contentId: string, section?: SectionCompletionData) =>
      getLockStatus(contentId, section)?.isLocked ?? false,
    [getLockStatus],
  );

  // ── Loading flags ───────────────────────────────────────────────
  const campaignLoading = state.campaignsLoading || state.challengesLoading;
  const squadLoading = state.squadsLoading || state.membershipsLoading;
  const skillTreeLoading = state.skillsLoading || state.skillProgressLoading;
  const isLoading =
    state.xpLoading ||
    state.progressLoading ||
    campaignLoading ||
    squadLoading ||
    skillTreeLoading ||
    state.locksLoading;

  // ── Context value ───────────────────────────────────────────────
  const contextValue = useMemo<GamificationContextValue>(
    () => ({
      // XP
      totalXP: computedTotalXP,
      sectionXP: computedSectionXP,
      level,
      sectionLevel,
      xpLogs: state.xpLogs,
      xpLoading: state.xpLoading,

      // Progress
      modules,
      personalBests,
      badges,
      activeDebuffs,
      hasActiveDebuff,
      streak: state.streak,
      progressLoading: state.progressLoading,

      // Campaign
      campaign,
      activeChallenges,
      completedChallenges,
      campaignLoading,

      // Squad
      mySquad,
      myMembership,
      squadLeaderboard,
      squadMembers,
      squadLoading,
      refreshSquadDirectory,

      // SkillTree
      skillNodes,
      skillTreeLoading,
      selectedSkillId: state.selectedSkillId,
      setSelectedSkillId,

      // ContentLock
      locks,
      isLocked: isLockedFn,
      getLockStatus,
      contentLockLoading: state.locksLoading,

      // Global settings
      avatarUnlockConfig,
      platformSettings: globalSettings,
      autoAnalyzeDocuments: globalSettings?.autoAnalyzeDocuments !== false,

      // Overall
      isLoading,
    }),
    [
      computedTotalXP,
      computedSectionXP,
      level,
      sectionLevel,
      state.xpLogs,
      state.xpLoading,
      modules,
      personalBests,
      badges,
      activeDebuffs,
      hasActiveDebuff,
      state.streak,
      state.progressLoading,
      campaign,
      activeChallenges,
      completedChallenges,
      campaignLoading,
      mySquad,
      myMembership,
      squadLeaderboard,
      squadMembers,
      squadLoading,
      refreshSquadDirectory,
      skillNodes,
      skillTreeLoading,
      state.selectedSkillId,
      setSelectedSkillId,
      locks,
      isLockedFn,
      getLockStatus,
      state.locksLoading,
      avatarUnlockConfig,
      globalSettings,
      isLoading,
    ],
  );

  return (
    <GamificationContext.Provider value={contextValue}>
      {children}
      <XPToast
        open={celebrations && currentToast != null}
        xpAmount={currentToast?.xpAmount || 0}
        xpReason={currentToast?.xpReason || ""}
        onClose={handleToastClose}
      />
      <ChapterUnlockCelebration
        open={celebrations && chapterCelebration.open}
        chapterTitle={chapterCelebration.title}
        chapterOrder={chapterCelebration.order}
        nextChapterTitle={chapterCelebration.nextTitle}
        onClose={() =>
          setChapterCelebration((prev) => ({ ...prev, open: false }))
        }
      />
    </GamificationContext.Provider>
  );
}

export default GamificationContext;
