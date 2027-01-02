"use client";

import * as React from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Chip from "@mui/material/Chip";
import Grid from "@mui/material/Grid";
import IconButton from "@mui/material/IconButton";
import LinearProgress from "@mui/material/LinearProgress";
import Link from "@mui/material/Link";
import Paper from "@mui/material/Paper";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableContainer from "@mui/material/TableContainer";
import TableHead from "@mui/material/TableHead";
import TablePagination from "@mui/material/TablePagination";
import TableRow from "@mui/material/TableRow";
import TextField from "@mui/material/TextField";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import RefreshIcon from "@mui/icons-material/Refresh";
import SearchIcon from "@mui/icons-material/Search";
import AdminRouteGuard from "../_components/AdminRouteGuard";
import AdminSelect from "../_components/AdminSelect";
import { AdminDate, AdminStatCard } from "../_components/AdminListParts";
import {
  type AdminLookups,
  listAllRecords,
  loadAdminLookups,
  sectionLabel,
  studentLabel,
} from "../_components/adminData";
import { getAmplifyClient } from "@/utils/amplifyClient";
import {
  DRILL_SELECTION_SET,
  type DrillRecord,
  formatAccuracy,
  sortByRecentActivity,
  summarizeDrills,
} from "@/utils/practiceDrillRecords";

type StatusFilter = "all" | "complete" | "inProgress" | "noSection" | "group";

const TYPE_LABELS: Record<string, string> = {
  MIXED: "Mixed",
  VOCABULARY: "Vocabulary",
  COMPREHENSION: "Comprehension",
  REVIEW: "Review",
};
const TYPE_OPTIONS = [
  { value: "all", label: "All types" },
  ...Object.entries(TYPE_LABELS).map(([value, label]) => ({ value, label })),
];
const STATUS_OPTIONS: { value: StatusFilter; label: string }[] = [
  { value: "all", label: "All drills" },
  { value: "complete", label: "Completed" },
  { value: "inProgress", label: "In progress" },
  { value: "noSection", label: "No section" },
  { value: "group", label: "Group drills" },
];
const ALL_SECTIONS = "__all__";
const NO_SECTION = "__none__";

export default function DrillListClient({
  initialDrills,
  initialLookups,
}: {
  initialDrills: DrillRecord[];
  initialLookups: AdminLookups;
}) {
  const [drills, setDrills] = React.useState(() =>
    sortByRecentActivity(initialDrills),
  );
  const [lookups, setLookups] = React.useState(initialLookups);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [status, setStatus] = React.useState<StatusFilter>("all");
  const [type, setType] = React.useState("all");
  const [section, setSection] = React.useState(ALL_SECTIONS);
  const [query, setQuery] = React.useState("");
  const [page, setPage] = React.useState(0);
  const [rowsPerPage, setRowsPerPage] = React.useState(50);

  async function refresh() {
    setLoading(true);
    setError(null);
    try {
      const client = getAmplifyClient() as any;
      const [items, names] = await Promise.all([
        listAllRecords<DrillRecord>(
          client,
          "PracticeSession",
          DRILL_SELECTION_SET,
        ),
        loadAdminLookups(client),
      ]);
      setDrills(sortByRecentActivity(items));
      setLookups(names);
    } catch (err) {
      console.error("[AdminDrills] Refresh failed:", err);
      setError("Could not load drills. Try again.");
    } finally {
      setLoading(false);
    }
  }

  const stats = React.useMemo(() => summarizeDrills(drills), [drills]);
  const noSectionCount = React.useMemo(
    () => drills.filter((d) => !d.sectionID).length,
    [drills],
  );
  const groupCount = React.useMemo(
    () => drills.filter((d) => d.collaborative).length,
    [drills],
  );

  const sectionOptions = React.useMemo(() => {
    const ids = Array.from(
      new Set(drills.map((d) => d.sectionID).filter(Boolean)),
    ) as string[];
    return [
      { value: ALL_SECTIONS, label: "All sections" },
      { value: NO_SECTION, label: "No section" },
      ...ids
        .map((id) => ({ value: id, label: sectionLabel(lookups, id) }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    ];
  }, [drills, lookups]);

  const filtered = React.useMemo(() => {
    const needle = query.trim().toLowerCase();
    return drills.filter((d) => {
      if (status === "complete" && !d.complete) return false;
      if (status === "inProgress" && d.complete) return false;
      if (status === "noSection" && d.sectionID) return false;
      if (status === "group" && !d.collaborative) return false;
      if (type !== "all" && (d.drillType || "MIXED") !== type) return false;
      if (section === NO_SECTION && d.sectionID) return false;
      if (
        section !== ALL_SECTIONS &&
        section !== NO_SECTION &&
        d.sectionID !== section
      ) {
        return false;
      }
      if (!needle) return true;
      return [
        studentLabel(lookups, d.owner),
        lookups.units[d.unitID] || d.unitID,
        sectionLabel(lookups, d.sectionID),
        d.roomCode || "",
        ...(d.weakAreas || []),
      ].some((field) => (field || "").toLowerCase().includes(needle));
    });
  }, [drills, lookups, status, type, section, query]);

  React.useEffect(() => setPage(0), [status, type, section, query]);

  const pageRows = filtered.slice(
    page * rowsPerPage,
    page * rowsPerPage + rowsPerPage,
  );

  return (
    <AdminRouteGuard>
      <Box
        sx={{ p: { xs: 1.5, sm: 3 }, maxWidth: 1400, mx: "auto", minWidth: 0 }}
      >
        <Typography variant="h4" component="h1" gutterBottom>
          Practice Drills
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
          Every practice drill on the platform, newest first. Drills record the
          section they were started in.
        </Typography>

        <Grid container spacing={2} sx={{ mb: 3 }}>
          <Grid size={{ xs: 6, sm: 4, md: 2 }}>
            <AdminStatCard
              label="Total drills"
              value={stats.total}
              onClick={() => setStatus("all")}
              active={status === "all"}
            />
          </Grid>
          <Grid size={{ xs: 6, sm: 4, md: 2 }}>
            <AdminStatCard
              label="Completed"
              value={stats.completed}
              color="success"
              onClick={() => setStatus("complete")}
              active={status === "complete"}
            />
          </Grid>
          <Grid size={{ xs: 6, sm: 4, md: 2 }}>
            <AdminStatCard
              label="In progress"
              value={stats.inProgress}
              color="info"
              onClick={() => setStatus("inProgress")}
              active={status === "inProgress"}
            />
          </Grid>
          <Grid size={{ xs: 6, sm: 4, md: 2 }}>
            <AdminStatCard
              label="No section"
              value={noSectionCount}
              color="warning"
              onClick={() => setStatus("noSection")}
              active={status === "noSection"}
            />
          </Grid>
          <Grid size={{ xs: 6, sm: 4, md: 2 }}>
            <AdminStatCard
              label="Group drills"
              value={groupCount}
              onClick={() => setStatus("group")}
              active={status === "group"}
            />
          </Grid>
          <Grid size={{ xs: 6, sm: 4, md: 2 }}>
            <AdminStatCard
              label="Average accuracy"
              value={
                stats.averageAccuracy == null
                  ? "–"
                  : formatAccuracy(stats.averageAccuracy)
              }
            />
          </Grid>
        </Grid>

        <Box
          sx={{
            display: "flex",
            gap: 2,
            mb: 2,
            alignItems: "center",
            flexWrap: "wrap",
          }}
        >
          <TextField
            size="small"
            placeholder="Search student, unit, section, room code…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            slotProps={{
              input: {
                startAdornment: (
                  <SearchIcon sx={{ mr: 1, color: "text.secondary" }} />
                ),
              },
            }}
            sx={{
              flex: "1 1 240px",
              width: { xs: "100%", sm: "auto" },
              maxWidth: "100%",
            }}
          />
          <AdminSelect
            label="Section"
            value={section}
            options={sectionOptions}
            onChange={setSection}
            minWidth={0}
          />
          <AdminSelect
            label="Status"
            value={status}
            options={STATUS_OPTIONS}
            onChange={setStatus}
          />
          <AdminSelect
            label="Type"
            value={type}
            options={TYPE_OPTIONS}
            onChange={setType}
            minWidth={160}
          />
          <Typography variant="body2" color="text.secondary">
            {filtered.length} drill{filtered.length !== 1 ? "s" : ""}
          </Typography>
          <Box sx={{ flex: 1 }} />
          <Tooltip title="Refresh">
            <span>
              <IconButton
                onClick={refresh}
                disabled={loading}
                aria-label="Refresh"
                sx={{ width: 44, height: 44 }}
              >
                <RefreshIcon />
              </IconButton>
            </span>
          </Tooltip>
        </Box>

        {loading && <LinearProgress sx={{ mb: 1 }} />}
        {error && (
          <Alert severity="error" sx={{ mb: 2 }}>
            {error}
          </Alert>
        )}

        {filtered.length === 0 ? (
          <Paper variant="outlined" sx={{ p: 3, textAlign: "center" }}>
            <Typography color="text.secondary">
              {drills.length === 0
                ? "No practice drills yet."
                : "No drills match these filters."}
            </Typography>
          </Paper>
        ) : (
          <Paper variant="outlined">
            <TableContainer sx={{ maxHeight: 640 }}>
              <Table size="small" stickyHeader>
                <TableHead>
                  <TableRow>
                    <TableCell>Student</TableCell>
                    <TableCell>Section</TableCell>
                    <TableCell>Unit</TableCell>
                    <TableCell>Type</TableCell>
                    <TableCell align="right">Accuracy</TableCell>
                    <TableCell align="right">Progress</TableCell>
                    <TableCell>Status</TableCell>
                    <TableCell>Last activity</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {pageRows.map((drill) => (
                    <TableRow key={drill.id} hover>
                      <TableCell>
                        {studentLabel(lookups, drill.owner) || "–"}
                      </TableCell>
                      <TableCell>
                        {drill.sectionID ? (
                          <Link
                            href={`/section/${drill.sectionID}`}
                            underline="hover"
                          >
                            {sectionLabel(lookups, drill.sectionID)}
                          </Link>
                        ) : (
                          <Typography variant="body2" color="text.secondary">
                            No section
                          </Typography>
                        )}
                      </TableCell>
                      <TableCell>
                        <Link href={`/unit/${drill.unitID}`} underline="hover">
                          {lookups.units[drill.unitID] || drill.unitID}
                        </Link>
                      </TableCell>
                      <TableCell>
                        <Box
                          sx={{
                            display: "flex",
                            gap: 0.5,
                            alignItems: "center",
                          }}
                        >
                          {TYPE_LABELS[drill.drillType || "MIXED"] ||
                            drill.drillType}
                          {drill.collaborative && (
                            <Chip
                              size="small"
                              variant="outlined"
                              label={
                                drill.roomCode
                                  ? `Group ${drill.roomCode}`
                                  : "Group"
                              }
                            />
                          )}
                        </Box>
                      </TableCell>
                      <TableCell align="right">
                        {drill.complete ? formatAccuracy(drill.accuracy) : "–"}
                      </TableCell>
                      <TableCell align="right">
                        {drill.blocksCompleted ?? 0} / {drill.blockCount ?? 0}
                      </TableCell>
                      <TableCell>
                        <Chip
                          size="small"
                          color={drill.complete ? "success" : "default"}
                          variant={drill.complete ? "filled" : "outlined"}
                          label={drill.complete ? "Completed" : "In progress"}
                        />
                      </TableCell>
                      <TableCell sx={{ whiteSpace: "nowrap" }}>
                        <AdminDate value={drill.updatedAt || drill.createdAt} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
            <TablePagination
              component="div"
              count={filtered.length}
              page={page}
              onPageChange={(_, next) => setPage(next)}
              rowsPerPage={rowsPerPage}
              onRowsPerPageChange={(e) => {
                setRowsPerPage(parseInt(e.target.value, 10));
                setPage(0);
              }}
              rowsPerPageOptions={[25, 50, 100]}
            />
          </Paper>
        )}
      </Box>
    </AdminRouteGuard>
  );
}
