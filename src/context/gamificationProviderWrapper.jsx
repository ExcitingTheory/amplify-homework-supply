"use client";
import React, { useContext, useMemo } from "react";
import AuthContext from "./authContext";
import SectionContext from "./sectionContext";
import { GamificationProvider } from "./gamificationContext";
import { getAmplifyClient } from "../utils/amplifyClient";
import { GamificationToastLayer } from "../components/Gamification/GamificationToastLayer";

// True below a wrapper, so a page's own wrapper can tell that the app shell
// already provides gamification data.
const InsideGamificationContext = React.createContext(false);

/**
 * The app shell mounts one wrapper for the whole app (the toolbar shows the
 * student's level and streak). A page that adds its own for the same data gets
 * the shell's; one that needs its section's data gets a provider of its own,
 * without a second set of toasts.
 */
export function GamificationProviderWrapper({ children, sectionID }) {
  const inside = useContext(InsideGamificationContext);
  // Only a SectionProvider supplies refetchSections; the context's default
  // value has the same empty lists a provider starts with.
  const hasSectionData =
    typeof useContext(SectionContext)?.refetchSections === "function";

  if (inside && !sectionID && !hasSectionData) return <>{children}</>;
  return (
    <InsideGamificationContext.Provider value={true}>
      <UserGamificationProvider sectionID={sectionID} nested={inside}>
        {children}
      </UserGamificationProvider>
    </InsideGamificationContext.Provider>
  );
}

/**
 * Bridges AuthContext → GamificationProvider by extracting the current user's
 * identity and passing it along with the Amplify Data Client.
 * Derives sectionID from the user's Cognito group membership (section groups).
 * Passes Section/Assignment data from SectionContext when available
 * to avoid duplicate subscriptions (zero extra API calls).
 * Renders children directly when no user is logged in.
 */
function UserGamificationProvider({
  children,
  sectionID: sectionIDProp,
  nested,
}) {
  const { user, session } = useContext(AuthContext);
  const client = useMemo(() => getAmplifyClient(), []);
  const [resolvedSectionIDs, setResolvedSectionIDs] = React.useState([]);

  // Skip gamification subscriptions for instructors/admins — they don't earn XP
  const isInstructor =
    session?.groups?.includes("Instructors") ||
    session?.groups?.includes("Admins");
  const studentId = isInstructor
    ? ""
    : user?.username || user?.attributes?.sub || "";

  // Consume from SectionContext if a SectionProvider exists above us.
  // At app-level there is no SectionProvider, so we get defaults (empty arrays).
  // This is correct: linear locks only apply on pages that have section data.
  const { sections, assignments } = useContext(SectionContext) || {};

  // Derive all cohort candidates from section-based Cognito groups.
  // Some environments use section slugs in group names, while GroupChallenge
  // rows store actual Section IDs. We resolve both forms below.
  const sectionGroupNames = useMemo(() => {
    const groups = session?.groups || [];
    return groups.filter((group) =>
      /^section-(.+?)-(learners|instructors)$/.test(group),
    );
  }, [session?.groups]);

  const extractedSectionIDs = useMemo(() => {
    const ids = [];
    for (const group of sectionGroupNames) {
      const match = group.match(/^section-(.+?)-(learners|instructors)$/);
      if (match?.[1]) ids.push(match[1]);
    }
    return ids;
  }, [sectionGroupNames]);

  React.useEffect(() => {
    if (sectionIDProp) {
      setResolvedSectionIDs([sectionIDProp]);
      return;
    }
    if (!sectionGroupNames.length) {
      setResolvedSectionIDs([]);
      return;
    }
    if (!client?.models?.Section?.observeQuery) {
      setResolvedSectionIDs(extractedSectionIDs);
      return;
    }

    const subscription = client.models.Section.observeQuery().subscribe({
      next: ({ items }) => {
        const valid = (items || []).filter(
          (item) => item != null && item.id && item.deletedAt == null,
        );
        const resolvedFromGroups = valid
          .filter((section) => sectionGroupNames.includes(section.learner))
          .map((section) => section.id);

        const merged = Array.from(
          new Set([...resolvedFromGroups, ...extractedSectionIDs]),
        );
        setResolvedSectionIDs(merged);
      },
      error: () => {
        setResolvedSectionIDs(extractedSectionIDs);
      },
    });

    return () => subscription.unsubscribe();
  }, [client, sectionIDProp, extractedSectionIDs, sectionGroupNames]);

  const sectionIDs = useMemo(() => {
    if (sectionIDProp) return [sectionIDProp];
    return resolvedSectionIDs;
  }, [sectionIDProp, resolvedSectionIDs]);

  const sectionID = sectionIDs[0];

  // Always render Provider so child hooks (useSquad, useXP, etc.) never read
  // the static default context. Subscriptions inside the Provider bail early
  // and set loading=false when studentId is empty.
  return (
    <GamificationProvider
      client={client}
      studentId={studentId}
      sectionID={sectionID}
      sectionIDs={sectionIDs}
      explicitSectionID={sectionIDProp}
      sections={sections}
      assignments={assignments}
      celebrations={!nested}
    >
      {children}
      {studentId && !nested && <GamificationToastLayer />}
    </GamificationProvider>
  );
}
