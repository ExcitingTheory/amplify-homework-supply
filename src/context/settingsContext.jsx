"use client";
import React, { createContext, useReducer, useRef } from "react";
import { getAmplifyClient } from "../utils/amplifyClient";
import { squadAction } from "../utils/squadActions";
import AuthContext from "./authContext";
import {
  settingsReducer,
  initialState,
  actionTypes,
} from "./reducers/settingsReducer";

const SettingsContext = createContext();

/**
 * The signed-in user's own settings record, or null. Everyone's settings are
 * readable (public profiles show each user's name and theme), so a list holds
 * other people's records too. Loading one of those shows the wrong
 * preferences, and saving to it is refused.
 */
export function findOwnSettings(items, sub) {
  if (!sub) return null;
  const own = (items || []).filter(
    (item) =>
      item != null &&
      item.id != null &&
      String(item.owner || "").split("::")[0] === sub,
  );
  // Prefer the record with the most saves if a user ever has two.
  own.sort(
    (a, b) =>
      (b._version || 0) - (a._version || 0) || a.id.localeCompare(b.id),
  );
  return own[0] || null;
}

/** Reads every page: a filtered page can be empty with more to come. */
async function loadOwnSettings(client, sub) {
  const items = [];
  let nextToken;
  do {
    const page = await client.models.Settings.list({
      filter: { owner: { beginsWith: sub } },
      limit: 1000,
      ...(nextToken ? { nextToken } : {}),
    });
    if (page.errors?.length) {
      throw new Error(page.errors[0]?.message || "Failed to load settings");
    }
    items.push(...(page.data || []));
    nextToken = page.nextToken;
  } while (nextToken);
  return findOwnSettings(items, sub);
}

const SettingsProvider = ({ children }) => {
  const [state, dispatch] = useReducer(settingsReducer, initialState);
  const settingsVersionRef = useRef(0);

  // Get auth state from centralized context
  const authContext = React.useContext(AuthContext);
  const { user, isLoading: authLoading } = authContext || {
    user: undefined,
    isLoading: true,
  };

  React.useEffect(() => {
    // Wait for auth to be ready
    if (authLoading || !user) {
      console.log("[SettingsContext] Waiting for auth...", {
        authLoading,
        hasUser: !!user,
      });
      return;
    }

    console.log(
      "[SettingsContext] Setting up Settings subscription for user:",
      user.attributes.sub,
    );
    const client = getAmplifyClient();
    let cancelled = false;
    let subscription = null;

    function handleError(label, error) {
      const msg =
        error?.message ||
        error?.errors?.[0]?.message ||
        error?.error?.errors?.[0]?.message ||
        JSON.stringify(error);
      if (msg.includes("DuplicatedOperationError")) {
        console.warn(
          `[SettingsContext] ${label}: transient DuplicatedOperationError (safe to ignore)`,
        );
        return;
      }
      console.error(`[SettingsContext] ${label} error:`, error);
    }

    async function initSettings() {
      let own = null;
      try {
        // Check if this user has settings; if not, create defaults first
        own = await loadOwnSettings(client, user.attributes.sub);
        if (cancelled) return;

        if (!own) {
          // Create default settings with _version: 1 for optimistic concurrency
          const { data: created, errors } = await client.models.Settings.create({
            _version: 1,
            autoAnalyzeDocuments: true,
            documentAnalysisModel: "gpt-4o",
            editorTheme: "auto",
            editorFontSize: 14,
            defaultAIModel: "gpt-4o",
            assistantVoice: "shimmer",
            emailNotifications: true,
            webhookNotifications: false,
            language: "en",
            profileThemeId: "default",
            audioCleanupStrength: "standard",
          });
          if (cancelled) return;
          if (errors?.length) {
            throw new Error(errors[0]?.message || "Failed to create settings");
          }
          own = created;
        }
      } catch (error) {
        console.error("[SettingsContext] initSettings error:", error);
      }
      if (cancelled) return;
      if (!own?.id) {
        dispatch({ type: actionTypes.SETTINGS_LOAD_FAILED });
        return;
      }

      settingsVersionRef.current = own._version || 0;
      dispatch({ type: actionTypes.SETTINGS_LOADED, payload: own });

      // Live updates for this record only
      subscription = client.models.Settings.observeQuery({
        filter: { id: { eq: own.id } },
      }).subscribe({
        next: ({ items }) => {
          if (cancelled) return;
          const settings = (items || []).find((item) => item?.id === own.id);
          if (!settings) return;

          // Version guard: only process if incoming version is strictly greater
          if (
            settings._version != null &&
            !(settings._version > settingsVersionRef.current)
          ) {
            return;
          }

          settingsVersionRef.current = settings._version || 0;
          dispatch({ type: actionTypes.SETTINGS_LOADED, payload: settings });
        },
        error: (error) => handleError("Settings observeQuery", error),
      });
    }

    initSettings();

    return () => {
      cancelled = true;
      subscription?.unsubscribe();
    };
  }, [authLoading, user]);

  // Sync avatar config from Settings.metadata → StudentProfile + Squad.members (denormalized for leaderboard/chat)
  async function syncAvatarToProfile(client, authUser, metadata) {
    if (!client?.models?.StudentProfile || !authUser) return;
    const studentId = authUser.username || authUser.userId;
    if (!studentId) return;

    const avatarUpdate = {
      avatarStyle: metadata.avatarStyle || undefined,
      avatarOverrides: metadata.avatarOverrides
        ? JSON.stringify(metadata.avatarOverrides)
        : undefined,
      avatarSeed: metadata.avatarSeed || studentId,
    };

    // Profiles and section progress are read-only for students; the backend
    // copies the avatar onto the caller's own rows.
    if (typeof client.mutations?.gamificationAction === "function") {
      try {
        const { errors } = await client.mutations.gamificationAction({
          action: "syncAvatar",
          args: JSON.stringify(avatarUpdate),
        });
        if (errors?.length) throw new Error(errors[0]?.message);
      } catch (err) {
        console.warn("[SettingsContext] profile avatar sync failed:", err);
      }
    }

    // Update the student's entry in Squad.members (denormalized for squad
    // display). Students can't write squads directly; the squad function
    // updates only the caller's own entry.
    if (typeof client.mutations?.squadAction === "function") {
      try {
        await squadAction(client, "syncSquadAvatar", {
          avatarStyle: metadata.avatarStyle || undefined,
          avatarOverrides: metadata.avatarOverrides
            ? JSON.stringify(metadata.avatarOverrides)
            : undefined,
          avatarSeed: metadata.avatarSeed || studentId,
        });
      } catch (err) {
        console.warn("[SettingsContext] squad avatar sync failed:", err);
      }
    }
  }

  const updateSettings = React.useCallback(
    async (updates) => {
      if (!state.settings) throw new Error("Settings are not loaded yet");

      // ── Theme level-gating enforcement ──────────────────────────────────
      // Prevent users from persisting a theme they haven't unlocked.
      if (updates.profileThemeId && updates.profileThemeId !== "default") {
        const THEME_MIN_LEVELS = {
          midnight: 2,
          forest: 3,
          sunset: 4,
          aurora: 5,
          custom: 2,
        };
        const requiredLevel = THEME_MIN_LEVELS[updates.profileThemeId];
        if (requiredLevel) {
          try {
            const client = getAmplifyClient();
            const { data: profiles } = await client.models.StudentProfile.list({
              filter: { owner: { eq: user } },
              selectionSet: ["id", "level"],
            });
            const userLevel = profiles?.[0]?.level || 1;
            if (userLevel < requiredLevel) {
              console.warn(
                `[SettingsContext] Theme "${updates.profileThemeId}" requires level ${requiredLevel}, user is level ${userLevel}. Blocked.`,
              );
              return;
            }
          } catch (err) {
            console.warn(
              "[SettingsContext] Could not verify theme level-gate, allowing update:",
              err,
            );
            // Fail open — don't block if the profile query fails
          }
        }
      }

      // Optimistic version bump — blocks subscription echo
      const predictedNextVersion = (state.settings._version || 0) + 1;
      settingsVersionRef.current = predictedNextVersion;

      try {
        const client = getAmplifyClient();
        const { data: updated, errors } = await client.models.Settings.update({
          id: state.settings.id,
          _version: predictedNextVersion,
          ...updates,
        });
        if (errors?.length) {
          // Let the caller know: a refused save used to look like a saved one.
          throw new Error(errors[0]?.message || "Settings were not saved");
        }
        if (updated) {
          settingsVersionRef.current = updated._version || 0;
          dispatch({ type: actionTypes.SET_SETTINGS, payload: updated });

          // Sync avatar config to StudentProfile (denormalized for leaderboard/chat)
          if (updates.metadata) {
            const meta =
              typeof updates.metadata === "string"
                ? JSON.parse(updates.metadata)
                : updates.metadata;
            if (meta.avatarStyle || meta.avatarOverrides) {
              syncAvatarToProfile(client, user, meta).catch((err) =>
                console.warn(
                  "[SettingsContext] avatar sync to profile failed:",
                  err,
                ),
              );
            }
          }
        }
        return updated;
      } catch (error) {
        console.error("Error updating settings:", error);
        settingsVersionRef.current = state.settings._version || 0;
        throw error;
      }
    },
    [state.settings, user],
  );

  const contextValue = React.useMemo(
    () => ({
      settings: state.settings,
      isLoading: state.isLoading,
      updateSettings,
    }),
    [state.settings, state.isLoading, updateSettings],
  );

  return (
    <SettingsContext.Provider value={contextValue}>
      {children}
    </SettingsContext.Provider>
  );
};

export { SettingsProvider };
export default SettingsContext;
