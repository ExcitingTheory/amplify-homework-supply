"use client";

/**
 * SectionDrillsPanel — the practice drills students did in this section, for
 * the section's instructors (Section details → Practice drills tab).
 *
 * Drills record their section when they start (PracticeSession.sectionID,
 * see usePracticeDrill), and are listed with the bySection index.
 */

import * as React from "react";
import { useLocale, useTranslations } from "next-intl";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import Grid from "@mui/material/Grid";
import MenuItem from "@mui/material/MenuItem";
import Paper from "@mui/material/Paper";
import Skeleton from "@mui/material/Skeleton";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableContainer from "@mui/material/TableContainer";
import TableHead from "@mui/material/TableHead";
import TableRow from "@mui/material/TableRow";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import Link from "@mui/material/Link";
import { Link as LocalizedLink } from "@/i18n/navigation";
import { getAmplifyClient } from "@/utils/amplifyClient";
import { formatLastFirst } from "@/utils/formatUserName";
import {
  type DrillRecord,
  DRILL_SELECTION_SET,
  formatAccuracy,
  ownerMatches,
  sortByRecentActivity,
  summarizeDrills,
} from "@/utils/practiceDrillRecords";

interface SectionStudent {
  id: string;
  firstName?: string;
  lastName?: string;
  preferredName?: string;
  name?: string;
}

export interface SectionDrillsPanelProps {
  sectionId: string;
  /** Roster keyed by Cognito username (listSectionStudents). */
  sectionStudents: Record<string, SectionStudent>;
  /** Units keyed by ID. */
  units: Record<string, { id: string; name?: string | null } | undefined>;
}

const ALL = "all";
const MAX_PAGES = 20;

async function listSectionDrills(sectionId: string): Promise<DrillRecord[]> {
  const client = getAmplifyClient() as any;
  const drills: DrillRecord[] = [];
  let nextToken: string | null | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const { data, nextToken: next, errors } =
      await client.models.PracticeSession.listPracticeSessionBySectionID(
        { sectionID: sectionId },
        {
          limit: 200,
          selectionSet: DRILL_SELECTION_SET,
          ...(nextToken ? { nextToken } : {}),
        },
      );
    if (errors?.length && !data?.length) throw new Error(errors[0].message);
    for (const item of data || []) if (item) drills.push(item);
    if (!next) break;
    nextToken = next;
  }
  return drills;
}

export default function SectionDrillsPanel({
  sectionId,
  sectionStudents,
  units,
}: SectionDrillsPanelProps) {
  const t = useTranslations("pages");
  const locale = useLocale();
  const [drills, setDrills] = React.useState<DrillRecord[] | null>(null);
  const [loadFailed, setLoadFailed] = React.useState(false);
  const [reloadKey, setReloadKey] = React.useState(0);
  const [studentFilter, setStudentFilter] = React.useState<string>(ALL);
  const [unitFilter, setUnitFilter] = React.useState<string>(ALL);
  const [statusFilter, setStatusFilter] = React.useState<string>(ALL);

  React.useEffect(() => {
    let cancelled = false;
    setLoadFailed(false);
    setDrills(null);
    listSectionDrills(sectionId)
      .then((items) => {
        if (!cancelled) setDrills(sortByRecentActivity(items));
      })
      .catch((err) => {
        console.error("[SectionDrillsPanel] Failed to load drills:", err);
        if (!cancelled) setLoadFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [sectionId, reloadKey]);

  const students = React.useMemo(
    () => Object.values(sectionStudents || {}),
    [sectionStudents],
  );
  const studentFor = React.useCallback(
    (owner: string | null | undefined) =>
      students.find((s) => ownerMatches(owner, s.id)),
    [students],
  );

  const dateFormat = React.useMemo(
    () =>
      new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }),
    [locale],
  );

  const typeLabel = (type: string | null | undefined) => {
    switch (type) {
      case "VOCABULARY":
        return t("sectionDetail.drillsTypeVocabulary");
      case "COMPREHENSION":
        return t("sectionDetail.drillsTypeComprehension");
      case "REVIEW":
        return t("sectionDetail.drillsTypeReview");
      default:
        return t("sectionDetail.drillsTypeMixed");
    }
  };

  const filtered = React.useMemo(() => {
    return (drills || []).filter((d) => {
      if (studentFilter !== ALL && !ownerMatches(d.owner, studentFilter)) return false;
      if (unitFilter !== ALL && d.unitID !== unitFilter) return false;
      if (statusFilter === "complete" && !d.complete) return false;
      if (statusFilter === "inProgress" && d.complete) return false;
      return true;
    });
  }, [drills, studentFilter, unitFilter, statusFilter]);

  const stats = React.useMemo(() => summarizeDrills(filtered), [filtered]);

  const unitOptions = React.useMemo(() => {
    const ids = Array.from(new Set((drills || []).map((d) => d.unitID).filter(Boolean)));
    return ids
      .map((id) => ({ id, name: units?.[id]?.name || t("sectionDetail.drillsUnknownUnit") }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [drills, units, t]);

  const studentOptions = React.useMemo(
    () =>
      students
        .map((s) => ({ id: s.id, name: formatLastFirst(s) }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [students],
  );

  return (
    <Box>
      <Typography variant="h6" component="h2" sx={{ fontWeight: 700 }}>
        {t("sectionDetail.drills")}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        {t("sectionDetail.drillsIntro")}
      </Typography>

      {loadFailed ? (
        <Alert
          severity="error"
          action={
            <Button color="inherit" size="small" onClick={() => setReloadKey((k) => k + 1)}>
              {t("sectionDetail.drillsRetry")}
            </Button>
          }
        >
          {t("sectionDetail.drillsLoadFailed")}
        </Alert>
      ) : drills === null ? (
        <Box>
          <Grid container spacing={2} sx={{ mb: 2 }}>
            {[0, 1, 2, 3].map((i) => (
              <Grid key={i} size={{ xs: 6, md: 3 }}>
                <Skeleton variant="rounded" height={72} />
              </Grid>
            ))}
          </Grid>
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} height={44} />
          ))}
        </Box>
      ) : drills.length === 0 ? (
        <Paper variant="outlined" sx={{ p: 3, textAlign: "center" }}>
          <Typography color="text.secondary">{t("sectionDetail.drillsEmpty")}</Typography>
        </Paper>
      ) : (
        <>
          <Grid container spacing={2} sx={{ mb: 2 }}>
            {[
              { label: t("sectionDetail.drillsStatTotal"), value: String(stats.total) },
              { label: t("sectionDetail.drillsStatCompleted"), value: String(stats.completed) },
              {
                label: t("sectionDetail.drillsStatAverage"),
                value: stats.averageAccuracy == null ? "–" : formatAccuracy(stats.averageAccuracy),
              },
              { label: t("sectionDetail.drillsStatStudents"), value: String(stats.students) },
            ].map((tile) => (
              <Grid key={tile.label} size={{ xs: 6, md: 3 }}>
                <Paper variant="outlined" sx={{ p: 1.5 }}>
                  <Typography variant="h5" sx={{ fontWeight: 600 }}>
                    {tile.value}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {tile.label}
                  </Typography>
                </Paper>
              </Grid>
            ))}
          </Grid>

          <Box sx={{ display: "flex", gap: 2, flexWrap: "wrap", mb: 2 }}>
            <TextField
              select
              size="small"
              label={t("sectionDetail.drillsFilterStudent")}
              value={studentFilter}
              onChange={(e) => setStudentFilter(e.target.value)}
              sx={{ minWidth: 200 }}
            >
              <MenuItem value={ALL}>{t("sectionDetail.drillsAll")}</MenuItem>
              {studentOptions.map((s) => (
                <MenuItem key={s.id} value={s.id}>
                  {s.name}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              select
              size="small"
              label={t("sectionDetail.drillsFilterUnit")}
              value={unitFilter}
              onChange={(e) => setUnitFilter(e.target.value)}
              sx={{ minWidth: 200 }}
            >
              <MenuItem value={ALL}>{t("sectionDetail.drillsAll")}</MenuItem>
              {unitOptions.map((u) => (
                <MenuItem key={u.id} value={u.id}>
                  {u.name}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              select
              size="small"
              label={t("sectionDetail.drillsFilterStatus")}
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              sx={{ minWidth: 160 }}
            >
              <MenuItem value={ALL}>{t("sectionDetail.drillsAll")}</MenuItem>
              <MenuItem value="complete">{t("sectionDetail.drillsStatusComplete")}</MenuItem>
              <MenuItem value="inProgress">{t("sectionDetail.drillsStatusInProgress")}</MenuItem>
            </TextField>
          </Box>

          {filtered.length === 0 ? (
            <Paper variant="outlined" sx={{ p: 3, textAlign: "center" }}>
              <Typography color="text.secondary">{t("sectionDetail.drillsNoMatch")}</Typography>
            </Paper>
          ) : (
            <TableContainer component={Paper} variant="outlined">
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>{t("sectionDetail.drillsColStudent")}</TableCell>
                    <TableCell>{t("sectionDetail.drillsColUnit")}</TableCell>
                    <TableCell>{t("sectionDetail.drillsColType")}</TableCell>
                    <TableCell align="right">{t("sectionDetail.drillsColAccuracy")}</TableCell>
                    <TableCell align="right">{t("sectionDetail.drillsColProgress")}</TableCell>
                    <TableCell>{t("sectionDetail.drillsColStatus")}</TableCell>
                    <TableCell>{t("sectionDetail.drillsColNeedsWork")}</TableCell>
                    <TableCell>{t("sectionDetail.drillsColUpdated")}</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {filtered.map((drill) => {
                    const student = studentFor(drill.owner);
                    const weak = (drill.weakAreas || []).filter(Boolean) as string[];
                    const when = drill.updatedAt || drill.createdAt;
                    return (
                      <TableRow key={drill.id} hover>
                        <TableCell>
                          {student ? (
                            <Link
                              component={LocalizedLink}
                              href={`/section/${sectionId}/student/${student.id}`}
                              underline="hover"
                            >
                              {formatLastFirst(student)}
                            </Link>
                          ) : (
                            <Typography variant="body2" color="text.secondary">
                              {t("sectionDetail.drillsUnknownStudent")}
                            </Typography>
                          )}
                        </TableCell>
                        <TableCell>
                          {units?.[drill.unitID]?.name || t("sectionDetail.drillsUnknownUnit")}
                        </TableCell>
                        <TableCell>
                          <Box sx={{ display: "flex", gap: 0.5, alignItems: "center" }}>
                            {typeLabel(drill.drillType)}
                            {drill.collaborative && (
                              <Chip size="small" variant="outlined" label={t("sectionDetail.drillsGroup")} />
                            )}
                          </Box>
                        </TableCell>
                        <TableCell align="right">
                          {drill.complete ? formatAccuracy(drill.accuracy) : "–"}
                        </TableCell>
                        <TableCell align="right">
                          {t("sectionDetail.drillsProgressValue", {
                            done: drill.blocksCompleted ?? 0,
                            total: drill.blockCount ?? 0,
                          })}
                        </TableCell>
                        <TableCell>
                          <Chip
                            size="small"
                            color={drill.complete ? "success" : "default"}
                            variant={drill.complete ? "filled" : "outlined"}
                            label={
                              drill.complete
                                ? t("sectionDetail.drillsStatusComplete")
                                : t("sectionDetail.drillsStatusInProgress")
                            }
                          />
                        </TableCell>
                        <TableCell sx={{ maxWidth: 260 }}>
                          <Box sx={{ display: "flex", gap: 0.5, flexWrap: "wrap" }}>
                            {weak.slice(0, 3).map((area) => (
                              <Chip key={area} size="small" label={area} />
                            ))}
                            {weak.length > 3 && (
                              <Chip size="small" variant="outlined" label={`+${weak.length - 3}`} />
                            )}
                          </Box>
                        </TableCell>
                        <TableCell sx={{ whiteSpace: "nowrap" }}>
                          {when ? dateFormat.format(new Date(when)) : "–"}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </>
      )}
    </Box>
  );
}

