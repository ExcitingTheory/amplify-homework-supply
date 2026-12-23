"use client";
import React, { useState, useEffect, useRef } from "react";
import { getAmplifyClient } from "@/utils/amplifyClient";
import { useTranslations } from "next-intl";
import {
  Button,
  Box,
  Typography,
  Card,
  CardContent,
  CardMedia,
  Skeleton,
  Tabs,
  Tab,
  Alert,
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";

import CommunityUnitCard from "@/components/CommunityUnitCard";
import SharedUnitCard from "@/components/SharedUnitCard";
import { EmptyState } from "@/components/EmptyState";
import { useChatPageContext } from "@/hooks/useChatPageContext";
import AuthContext from "@/context/authContext";
import { ContentLockCard } from "@/components/Gamification/ContentLockCard";
import { UnitCard } from "./UnitCard";
import { SEMANTIC_THEME } from "@/themes/semanticTheme";
import {
  useContentLock,
  useXP,
  useBadges,
} from "@/context/gamificationContext";
import { GamificationProviderWrapper } from "@/context/gamificationProviderWrapper";
import PracticeDrillConfigPopup from "@/components/PracticeDrill/PracticeDrillConfigPopup";
import PracticeDrillDialog from "@/components/PracticeDrill/PracticeDrillDialog";

import { fetchAuthSession } from "aws-amplify/auth";
import { useRouter, useSearchParams } from "next/navigation";
import {
  listSharedWithMe,
  listCommunityUnits,
} from "../../actions/collaborator";
import { forkUnit } from "../../actions/forkUnit";
import { getAsyncContentState } from "@/utils/asyncContentState";
import { trackEvent, AnalyticsEvents } from "@/utils/analytics";
import { getOwnerIdentifiers, partitionByAccess } from "@/utils/ownership";
import { canCreateUnits } from "@/utils/unitAccess";

function Units({ initialUnits = [] }) {
  const t = useTranslations("pages");
  const {
    user,
    session,
    isLoading: authLoading,
  } = React.useContext(AuthContext) || {
    user: undefined,
    session: undefined,
    isLoading: true,
  };

  /**
   * Units is a page that displays a list of units.
   * For Instructor users, it displays a list of units they are teaching.
   * For Student users, it displays a list of units they are enrolled in.
   * For Admin users, it displays a list of all units.
   *
   * Units can be created by Instructors and Admins.
   * Units can be edited by Instructors and Admins.
   * Units can be deleted by Admins.
   *
   * Units can be searched by name.
   * Units can be filtered by status (draft, published, inactive, archived).
   * Units can be sorted by name, status, and date created.
   *
   * Units can be exported as a CSV file.
   * Units can be imported as a CSV file.
   *
   * Units can be archived by Instructors and Admins.
   * Units can be unarchived by Instructors and Admins.
   * Units can be deleted by Admins.
   *
   * Units can be copied by Instructors and Admins.
   */
  // Partition server-pre-fetched units by status for initial render
  const [allDraftUnits, setDraftUnits] = useState(() =>
    initialUnits.filter(
      (u) => !u.deletedAt && u.status !== "PUBLISHED" && u.status !== "ARCHIVED",
    ),
  );
  const [allPublishedUnits, setPublishedUnits] = useState(() =>
    initialUnits.filter((u) => !u.deletedAt && u.status === "PUBLISHED"),
  );
  const [archivedUnits, setArchivedUnits] = useState(() =>
    initialUnits.filter((u) => !u.deletedAt && u.status === "ARCHIVED"),
  );

  // Published/draft lists only hold units the user owns. Learners reach other
  // units through assignments under the sections they attend, so staff see the
  // rest under "Administering" and learners see nothing extra.
  const ownerIds = React.useMemo(() => getOwnerIdentifiers(session), [session]);
  // AuthContext's user is { attributes }; the Cognito username (the sub for
  // these accounts) comes from the ID token, with the sub as a fallback.
  const currentUsername =
    session?.idToken?.payload?.["cognito:username"] ||
    user?.attributes?.sub ||
    "";
  const userGroups = session?.groups;
  const canCreate = canCreateUnits(userGroups);
  const isStaff = React.useMemo(
    () =>
      (userGroups || []).some((g) =>
        ["Admins", "Moderators", "Instructors"].includes(g),
      ),
    [userGroups],
  );
  const { draftUnits, publishedUnits, administeringUnits } =
    React.useMemo(() => {
      if (ownerIds.length === 0) {
        return {
          draftUnits: allDraftUnits,
          publishedUnits: allPublishedUnits,
          administeringUnits: [],
        };
      }
      const groups = userGroups || [];
      const published = partitionByAccess(allPublishedUnits, ownerIds, groups);
      const drafts = partitionByAccess(allDraftUnits, ownerIds, groups);
      return {
        draftUnits: drafts.owned,
        publishedUnits: published.owned,
        administeringUnits: isStaff
          ? [...published.administering, ...drafts.administering].filter(
              // Another teacher's unit comes back with only its owner field
              // readable (name and status null); it can't be opened from
              // here, so it isn't listed as an "Untitled Unit".
              (unit) => unit.name != null || unit.status != null,
            )
          : [],
      };
    }, [allDraftUnits, allPublishedUnits, ownerIds, userGroups, isStaff]);
  const [unitsLoaded, setUnitsLoaded] = useState(false);

  // Tab state: 0 = My Units, 1 = Shared With Me, 2 = Community
  const [activeTab, setActiveTab] = useState(0);
  const [sharedUnits, setSharedUnits] = useState([]);
  const [sharedLoaded, setSharedLoaded] = useState(false);
  const [sharedError, setSharedError] = useState("");
  const [communityUnits, setCommunityUnits] = useState([]);
  const [communityLoaded, setCommunityLoaded] = useState(false);
  const [communityError, setCommunityError] = useState("");
  const [forking, setForking] = useState(false);
  const [forkError, setForkError] = useState("");
  const [createError, setCreateError] = useState("");

  const sharedState = getAsyncContentState({
    loaded: sharedLoaded,
    error: sharedError,
    items: sharedUnits,
  });
  const communityState = getAsyncContentState({
    loaded: communityLoaded,
    error: communityError,
    items: communityUnits,
  });

  const [work, setIsWorking] = useState(false);
  const router = useRouter();
  const searchParams = useSearchParams();
  const searchQuery = searchParams?.get("q") || "";
  const { badges: earnedBadges } = useBadges();
  const { isLocked, getLockStatus } = useContentLock();
  const { totalXP } = useXP();
  // Practice drill state
  const [practiceConfigOpen, setPracticeConfigOpen] = useState(false);
  const [practiceDrillOpen, setPracticeDrillOpen] = useState(false);
  const [practiceUnit, setPracticeUnit] = useState(null);
  const [drillConfig, setDrillConfig] = useState(null);

  const handleOpenPractice = (unit) => {
    setPracticeUnit(unit);
    setPracticeConfigOpen(true);
  };

  const handleStartDrill = (config) => {
    setDrillConfig(config);
    setPracticeConfigOpen(false);
    setPracticeDrillOpen(true);
  };

  const handleCloseDrill = () => {
    setPracticeDrillOpen(false);
    setDrillConfig(null);
    setPracticeUnit(null);
  };

  // Group badges by sourceId (unit ID) for per-card display
  const badgesByUnit = React.useMemo(() => {
    const map = {};
    earnedBadges.forEach((b) => {
      if (!b.sourceId) return;
      if (!map[b.sourceId]) map[b.sourceId] = [];
      map[b.sourceId].push(b);
    });
    return map;
  }, [earnedBadges]);

  // Register page context with global chat
  // Combine all units for chat context
  const allUnits = React.useMemo(
    () => [...allDraftUnits, ...allPublishedUnits, ...archivedUnits],
    [allDraftUnits, allPublishedUnits, archivedUnits],
  );

  // Filter units by ?q= search param for URL-driven highlighting
  const filterBySearchQuery = React.useCallback(
    (units) => {
      if (!searchQuery) return units;
      const q = searchQuery.toLowerCase();
      return units.filter(
        (u) =>
          u.name?.toLowerCase().includes(q) ||
          u.description?.toLowerCase().includes(q),
      );
    },
    [searchQuery],
  );

  useChatPageContext({
    // No specific unit, but chat can list/search all units
  });

  // Consolidated Unit observer - handles published, archived, and draft units with client-side filtering
  const unitVersionMapRef = useRef({});

  useEffect(() => {
    // Wait for authentication
    if (authLoading || !user) {
      console.log("[Units] Waiting for authentication...", {
        authLoading,
        hasUser: !!user,
      });
      return;
    }

    console.log(
      "[Units] Setting up Unit observeQuery for user:",
      currentUsername,
    );
    const client = getAmplifyClient();
    let cancelled = false;

    function updateUnitsState(items) {
      const published = items.filter((u) => u.status === "PUBLISHED");
      const archived = items.filter((u) => u.status === "ARCHIVED");
      const draft = items.filter(
        (u) => u.status !== "ARCHIVED" && u.status !== "PUBLISHED",
      );

      setPublishedUnits(published);
      setArchivedUnits(archived);
      setDraftUnits(draft);
    }

    // Single observeQuery replaces list() + 3 manual subscriptions
    const subscription = client.models.Unit.observeQuery().subscribe({
      next: ({ items }) => {
        if (cancelled) return;
        // Units in the Recycle Bin (soft-deleted) stay out of every list.
        const validItems = (items || []).filter(
          (u) => u != null && u.id != null && !u.deletedAt,
        );

        // Version map guard: skip if no item has a newer _version
        // and none has left the list (deleted units go to the Recycle Bin)
        const hasChanges =
          validItems.length !== Object.keys(unitVersionMapRef.current).length ||
          validItems.some((item) => {
            const tracked = unitVersionMapRef.current[item.id];
            return tracked == null || item._version > tracked;
          });

        if (!hasChanges && Object.keys(unitVersionMapRef.current).length > 0) {
          return;
        }

        // Update version map
        unitVersionMapRef.current = {};
        validItems.forEach((item) => {
          unitVersionMapRef.current[item.id] = item._version;
        });

        console.log(
          "[Units] Unit observeQuery update:",
          validItems.length,
          "units",
        );
        updateUnitsState(validItems);
        setUnitsLoaded(true);
      },
      error: (error) => console.error("[Units] observeQuery error:", error),
    });

    return function cleanup() {
      cancelled = true;
      subscription.unsubscribe();
    };
  }, [user, authLoading]);

  // Units the user does not own, grouped by how access is granted.
  function renderAccessGroup(heading, units) {
    if (units.length === 0) return null;
    const labels = {
      untitledUnit: t("units.untitledUnit"),
      viewWorkbook: t("units.viewWorkbook"),
      practice: t("units.practice", "Practice"),
      editUnit: t("units.editUnit"),
    };
    return (
      <>
        <Typography
          variant="h4"
          component="div"
          sx={{
            flexGrow: 1,
            width: "100%",
            margin: "1rem auto",
          }}
        >
          {heading}
        </Typography>
        {units.map(function (unit) {
          if (unit.status !== "PUBLISHED") {
            return (
              <UnitCard
                key={unit.id}
                unit={unit}
                badges={badgesByUnit[unit.id]}
                disabled={work}
                labels={labels}
              />
            );
          }
          const lockStatus = getLockStatus(unit.id);
          return (
            <ContentLockCard
              key={unit.id}
              id={`unit-${unit.id}`}
              title={unit.name || t("units.untitledUnit")}
              isLocked={isLocked(unit.id)}
              thumbnailPath={unit.featuredImage || unit.thumbnail}
              requiredXP={lockStatus?.requiredXP}
              currentXP={totalXP}
              requiredCompletion={lockStatus?.requiredCompletion}
              currentCompletion={lockStatus?.currentCompletion}
              requiredBadge={lockStatus?.requiredBadge}
              requiredPriorUnitId={lockStatus?.requiredPriorUnitId}
            >
              <UnitCard
                unit={unit}
                badges={badgesByUnit[unit.id]}
                disabled={work}
                showPractice
                onPractice={() => handleOpenPractice(unit)}
                labels={labels}
              />
            </ContentLockCard>
          );
        })}
      </>
    );
  }

  async function createUnit(event) {
    setIsWorking(true);
    event.preventDefault();
    setCreateError("");

    try {
      const { identityId } = await fetchAuthSession();
      const client = getAmplifyClient();
      const response = await client.models.Unit.create({
        name: "",
        description: "",
        identityId,
      });

      if (response.errors?.length > 0) {
        console.error("Error creating unit:", response.errors);
        throw new Error(response.errors[0].message);
      }

      console.log("newUnit", response.data);
      router.push(`/unit/${response.data.id}`);
    } catch (errors) {
      console.error(errors);
      setCreateError(
        errors?.message || "Unable to create a unit. Please try again.",
      );
    } finally {
      setIsWorking(false);
    }
  }

  // Load "Shared With Me" data when tab is selected
  useEffect(() => {
    if (activeTab !== 1 || !currentUsername) return;
    if (sharedLoaded) return;
    let cancelled = false;

    async function loadShared() {
      setSharedError("");
      const result = await listSharedWithMe(currentUsername);
      if (cancelled) return;
      if (result.success) {
        setSharedUnits(result.data || []);
        setSharedError("");
      } else {
        setSharedUnits([]);
        setSharedError(result.error || "Unable to load shared units.");
      }
      setSharedLoaded(true);
    }
    loadShared();
    return () => {
      cancelled = true;
    };
  }, [activeTab, currentUsername, sharedLoaded]);

  // Load "Community" data when tab is selected
  useEffect(() => {
    if (activeTab !== 2 || !currentUsername) return;
    if (communityLoaded) return;
    let cancelled = false;

    async function loadCommunity() {
      setCommunityError("");
      const result = await listCommunityUnits(currentUsername);
      if (cancelled) return;
      if (result.success) {
        setCommunityUnits(result.data || []);
        setCommunityError("");
      } else {
        setCommunityUnits([]);
        setCommunityError(result.error || "Unable to load community units.");
      }
      setCommunityLoaded(true);
    }
    loadCommunity();
    return () => {
      cancelled = true;
    };
  }, [activeTab, currentUsername, communityLoaded]);

  // Fork handler for community tab
  async function handleForkUnit(unitId) {
    setForking(true);
    setForkError("");
    try {
      const { identityId } = await fetchAuthSession();
      const result = await forkUnit(unitId, currentUsername, identityId);
      if (result.success && result.unitId) {
        trackEvent(AnalyticsEvents.ENGAGED_TIME_UPDATE, {
          action: "fork_unit",
          unitId,
          forkedUnitId: result.unitId,
        });
        router.push(`/unit/${result.unitId}`);
      } else {
        console.error("[Units] Fork failed:", result.error);
        setForkError(
          result.error || "Unable to copy this unit. Please try again.",
        );
      }
    } catch (err) {
      console.error("[Units] Fork error:", err);
      setForkError(
        err?.message || "Unable to copy this unit. Please try again.",
      );
    }
    setForking(false);
  }

  return (
    <>
      <Box
        data-tour="units-page"
        style={
          {
            // padding: '2rem 1rem',
          }
        }
      >
        {forkError && (
          <Alert severity="error" sx={{ maxWidth: "80rem", mx: "auto", my: 2 }}>
            {forkError}
          </Alert>
        )}
        {createError && (
          <Alert severity="error" sx={{ maxWidth: "80rem", mx: "auto", my: 2 }}>
            {createError}
          </Alert>
        )}
        <div
          style={{
            margin: "0",
            padding: "2rem",
            flexGrow: "1",
            minWidth: "min-content",
            // center the text both horizontally and vertically
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            // maxWidth: '50rem'
          }}
        >
          <Typography
            variant="h2"
            component="div"
            sx={{
              flexGrow: 1,
            }}
          >
            {t("units.title")}&nbsp;
          </Typography>
          {canCreate && (
            <Button
              data-tour="create-unit-button"
              variant="outlined"
              color="primary"
              disabled={work}
              onClick={createUnit}
            >
              <AddIcon />
              &nbsp;{t("units.createNew")}
            </Button>
          )}
        </div>

        {/* Instructor/Admin Tab Bar */}
        <Box
          sx={{
            width: "calc(100% - 2rem)",
            maxWidth: "80rem",
            margin: "0 auto",
          }}
        >
          <Tabs
            value={activeTab}
            onChange={(_, newValue) => {
              setActiveTab(newValue);
              trackEvent(AnalyticsEvents.ENGAGED_TIME_UPDATE, {
                action: "switch_units_tab",
                tab: String(newValue),
              });
            }}
            sx={{ mb: 1 }}
          >
            <Tab label={t("units.tabMyUnits")} />
            <Tab label={t("units.tabSharedWithMe")} />
            <Tab label={t("units.tabCommunity")} />
          </Tabs>
        </Box>

        {/* Tab: Shared With Me */}
        {activeTab === 1 && (
          <Box
            sx={{
              display: "flex",
              flexDirection: "column",
              flexGrow: 1,
              margin: "1rem auto",
            }}
          >
            {sharedState === "loading" ? (
              <Box sx={{ display: "flex", justifyContent: "center", py: 4 }}>
                <Skeleton
                  variant="rounded"
                  width="100%"
                  height={180}
                  sx={{ maxWidth: "80rem" }}
                />
              </Box>
            ) : sharedState === "error" ? (
              <Box sx={{ maxWidth: "80rem", margin: "0 auto", px: 2, py: 4 }}>
                <Alert
                  severity="error"
                  action={
                    <Button
                      color="inherit"
                      size="small"
                      onClick={() => {
                        setSharedLoaded(false);
                        setSharedUnits([]);
                        setSharedError("");
                      }}
                      aria-label="Retry loading shared units"
                    >
                      Retry
                    </Button>
                  }
                >
                  {sharedError}
                </Alert>
              </Box>
            ) : sharedState === "success-empty" ? (
              <EmptyState
                dense
                title={t("units.noSharedUnits")}
                description={t("units.noSharedUnitsDescription")}
                ctaLabel={t("units.browseCommunityUnits")}
                onCtaClick={() => setActiveTab(2)}
              />
            ) : (
              sharedUnits.map((unit) => (
                <SharedUnitCard
                  key={unit.id}
                  unit={unit}
                  onOpen={(unitId) => router.push(`/unit/${unitId}`)}
                />
              ))
            )}
          </Box>
        )}

        {/* Tab: Community */}
        {activeTab === 2 && (
          <Box
            sx={{
              display: "flex",
              flexDirection: "column",
              flexGrow: 1,
              margin: "1rem auto",
            }}
          >
            {communityState === "loading" ? (
              <Box sx={{ display: "flex", justifyContent: "center", py: 4 }}>
                <Skeleton
                  variant="rounded"
                  width="100%"
                  height={180}
                  sx={{ maxWidth: "80rem" }}
                />
              </Box>
            ) : communityState === "error" ? (
              <Box sx={{ maxWidth: "80rem", margin: "0 auto", px: 2, py: 4 }}>
                <Alert
                  severity="error"
                  action={
                    <Button
                      color="inherit"
                      size="small"
                      onClick={() => {
                        setCommunityLoaded(false);
                        setCommunityUnits([]);
                        setCommunityError("");
                      }}
                      aria-label="Retry loading community units"
                    >
                      Retry
                    </Button>
                  }
                >
                  {communityError}
                </Alert>
              </Box>
            ) : communityState === "success-empty" ? (
              <EmptyState
                dense
                title={t("units.noCommunityUnits")}
                description={t("units.noCommunityUnitsDescription")}
                {...(canCreate && {
                  ctaLabel: t("units.createNewUnit"),
                  onCtaClick: (event) => {
                    if (!work) createUnit(event);
                  },
                })}
              />
            ) : (
              communityUnits.map((unit) => (
                <CommunityUnitCard
                  key={unit.id}
                  unit={unit}
                  onFork={canCreate ? handleForkUnit : undefined}
                  forking={forking}
                />
              ))
            )}
          </Box>
        )}

        {/* Tab: My Units (existing content) */}
        {activeTab === 0 && (
          <Box
            data-tour="units-list"
            sx={{
              display: "flex",
              flexDirection: "column",
              flexGrow: 1,
              margin: "1rem auto",
            }}
          >
            {!unitsLoaded && (
              // Loading skeleton placeholders to prevent layout shift
              <>
                {[1, 2, 3].map((i) => (
                  <Card
                    key={i}
                    elevation={2}
                    sx={{
                      display: "flex",
                      margin: "1rem auto",
                      width: "100%",
                      maxWidth: "80rem",
                      borderRadius: `${SEMANTIC_THEME.radius.card}px`,
                      borderLeft: "4px solid",
                      borderLeftColor: "action.disabled",
                    }}
                  >
                    <Box
                      sx={{
                        display: "flex",
                        flexDirection: "column",
                        flexGrow: "1",
                        p: 2,
                      }}
                    >
                      <Skeleton
                        variant="text"
                        width="60%"
                        height={32}
                        sx={{ mb: 1 }}
                      />
                      <Skeleton variant="text" width="90%" height={20} />
                      <Skeleton variant="text" width="40%" height={20} />
                      <Box sx={{ display: "flex", gap: 1, mt: 2 }}>
                        <Skeleton variant="rounded" width={140} height={36} />
                        <Skeleton variant="rounded" width={100} height={36} />
                        <Skeleton variant="rounded" width={80} height={36} />
                      </Box>
                    </Box>
                  </Card>
                ))}
              </>
            )}
            {unitsLoaded && publishedUnits.length == 0 && (
              //embed url to create a new section
              <Card
                elevation={3}
                sx={{
                  display: "flex",
                  margin: "3rem auto",
                  width: "fit-content",
                  maxWidth: "500px",
                  minHeight: "300px",
                  borderRadius: `${SEMANTIC_THEME.radius.panel}px`,
                }}
              >
                <Box
                  sx={{
                    display: "flex",
                    flexDirection: "column",
                    justifyContent: "center",
                    alignItems: "center",
                    flexGrow: "1",
                    p: 4,
                  }}
                >
                  <CardContent
                    sx={{
                      flex: "1 1 auto",
                      display: "flex",
                      flexDirection: "column",
                      justifyContent: "center",
                      alignItems: "center",
                      textAlign: "center",
                    }}
                  >
                    <Typography component="div" variant="h5" sx={{ mb: 3 }}>
                      {t("units.noPublishedUnits")}
                    </Typography>
                    {canCreate && (
                      <Button
                        data-tour="create-unit-button"
                        variant="outlined"
                        color="primary"
                        onClick={createUnit}
                        disabled={work}
                        sx={{
                          textTransform: "none",
                          fontWeight: 600,
                          px: 3,
                          py: 1,
                          borderRadius: `${SEMANTIC_THEME.radius.control}px`,
                        }}
                      >
                        {t("units.createNewUnit")}
                      </Button>
                    )}
                  </CardContent>
                </Box>
              </Card>
            )}
            {publishedUnits.length > 0 && (
              <>
                <Typography
                  variant="h4"
                  component="div"
                  sx={{
                    flexGrow: 1,
                    width: "100%",
                    margin: "1rem auto",
                  }}
                >
                  {t("units.publishedUnits")}
                </Typography>
                {publishedUnits.map(function (unit) {
                  const lockStatus = getLockStatus(unit.id);
                  const unitLocked = isLocked(unit.id);

                  return (
                    <ContentLockCard
                      key={unit.id}
                      id={`unit-${unit.id}`}
                      title={unit.name || t("units.untitledUnit")}
                      isLocked={unitLocked}
                      thumbnailPath={unit.featuredImage || unit.thumbnail}
                      requiredXP={lockStatus?.requiredXP}
                      currentXP={totalXP}
                      requiredCompletion={lockStatus?.requiredCompletion}
                      currentCompletion={lockStatus?.currentCompletion}
                      requiredBadge={lockStatus?.requiredBadge}
                      requiredPriorUnitId={lockStatus?.requiredPriorUnitId}
                    >
                      <UnitCard
                        unit={unit}
                        badges={badgesByUnit[unit.id]}
                        disabled={work}
                        showPractice
                        onPractice={() => handleOpenPractice(unit)}
                        labels={{
                          untitledUnit: t("units.untitledUnit"),
                          viewWorkbook: t("units.viewWorkbook"),
                          practice: t("units.practice", "Practice"),
                          editUnit: t("units.editUnit"),
                        }}
                      />
                    </ContentLockCard>
                  );
                })}
              </>
            )}

            {draftUnits.length > 0 && (
              <>
                <Typography
                  variant="h4"
                  component="div"
                  sx={{
                    flexGrow: 1,
                    width: "100%",
                    margin: "1rem auto",
                  }}
                >
                  {t("units.myDrafts")}
                </Typography>
                {draftUnits.map(function (unit) {
                  return (
                    <UnitCard
                      key={unit.id}
                      unit={unit}
                      badges={badgesByUnit[unit.id]}
                      disabled={work}
                      labels={{
                        untitledUnit: t("units.untitledUnit"),
                        viewWorkbook: t("units.viewWorkbook"),
                        practice: t("units.practice", "Practice"),
                        editUnit: t("units.editUnit"),
                      }}
                    />
                  );
                })}
              </>
            )}

            {renderAccessGroup(t("units.administering"), administeringUnits)}

            {archivedUnits.length > 0 && (
              <>
                <Typography
                  variant="h4"
                  component="div"
                  sx={{
                    flexGrow: 1,
                    width: "100%",
                    margin: "1rem auto",
                  }}
                >
                  {t("units.archivedUnits")}
                </Typography>
                {archivedUnits.map(function (unit) {
                  return (
                    <UnitCard
                      key={unit.id}
                      unit={unit}
                      badges={badgesByUnit[unit.id]}
                      disabled={work}
                      labels={{
                        untitledUnit: t("units.untitledUnit"),
                        viewWorkbook: t("units.viewWorkbook"),
                        practice: t("units.practice", "Practice"),
                        editUnit: t("units.editUnit"),
                      }}
                    />
                  );
                })}
              </>
            )}
          </Box>
        )}
      </Box>

      {/* Practice Drill Config Popup */}
      {practiceUnit && (
        <PracticeDrillConfigPopup
          open={practiceConfigOpen}
          onClose={() => {
            setPracticeConfigOpen(false);
            setPracticeUnit(null);
          }}
          onStart={handleStartDrill}
          unitId={practiceUnit.id}
          unitName={practiceUnit.name || ""}
          vocabularyCount={0}
          questionCount={0}
          textBlockCount={0}
          documentCount={0}
        />
      )}

      {/* Practice Drill Dialog */}
      {drillConfig && practiceUnit && (
        <PracticeDrillDialog
          open={practiceDrillOpen}
          onClose={handleCloseDrill}
          unitId={practiceUnit.id}
          unitName={practiceUnit.name || ""}
          config={drillConfig}
        />
      )}
    </>
  );
}

function WrappedPage({ initialUnits = [] }) {
  return (
    <GamificationProviderWrapper>
      <Units initialUnits={initialUnits} />
    </GamificationProviderWrapper>
  );
}

export default WrappedPage;
