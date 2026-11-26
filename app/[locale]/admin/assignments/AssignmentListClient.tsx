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
import { AdminDate, AdminStatCard, type AdminStatColor } from "../_components/AdminListParts";
import {
  type AdminLookups,
  listAllRecords,
  loadAdminLookups,
  sectionLabel,
  studentLabel,
} from "../_components/adminData";
import { getAmplifyClient } from "@/utils/amplifyClient";
import {
  ASSIGNMENT_SELECTION_SET,
  ASSIGNMENT_STATE_LABELS,
  type AssignmentRecord,
  type AssignmentState,
  assignmentState,
} from "./assignmentRecords";

type StateFilter = "all" | AssignmentState | "individual";

const STATE_COLORS: Record<AssignmentState, "default" | "success" | "info" | "warning" | "error"> = {
  draft: "default",
  archived: "default",
  scheduled: "info",
  open: "success",
  pastDue: "warning",
  noDueDate: "default",
};

const STATE_OPTIONS: { value: StateFilter; label: string }[] = [
  { value: "all", label: "All assignments" },
  ...(Object.keys(ASSIGNMENT_STATE_LABELS) as AssignmentState[]).map((value) => ({
    value,
    label: ASSIGNMENT_STATE_LABELS[value],
  })),
  { value: "individual", label: "Individual (one student)" },
];

const ALL_SECTIONS = "__all__";

function newestFirst(items: AssignmentRecord[]): AssignmentRecord[] {
  const when = (a: AssignmentRecord) => a.dueDate || a.updatedAt || a.createdAt || "";
  return [...items].sort((a, b) => when(b).localeCompare(when(a)));
}

export default function AssignmentListClient({
  initialAssignments,
  initialLookups,
  initialAsOf,
}: {
  initialAssignments: AssignmentRecord[];
  initialLookups: AdminLookups;
  /** Server time the list was loaded, so states match between server and client renders. */
  initialAsOf: number;
}) {
  const [assignments, setAssignments] = React.useState(() => newestFirst(initialAssignments));
  const [lookups, setLookups] = React.useState(initialLookups);
  const [asOf, setAsOf] = React.useState(initialAsOf);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [stateFilter, setStateFilter] = React.useState<StateFilter>("all");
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
        listAllRecords<AssignmentRecord>(client, "Assignment", ASSIGNMENT_SELECTION_SET),
        loadAdminLookups(client),
      ]);
      setAssignments(newestFirst(items));
      setLookups(names);
      setAsOf(Date.now());
    } catch (err) {
      console.error("[AdminAssignments] Refresh failed:", err);
      setError("Could not load assignments. Try again.");
    } finally {
      setLoading(false);
    }
  }

  const states = React.useMemo(() => {
    const map = new Map<string, AssignmentState>();
    for (const a of assignments) map.set(a.id, assignmentState(a, asOf));
    return map;
  }, [assignments, asOf]);

  const counts = React.useMemo(() => {
    const c: Record<AssignmentState, number> = {
      draft: 0,
      archived: 0,
      scheduled: 0,
      open: 0,
      pastDue: 0,
      noDueDate: 0,
    };
    for (const s of states.values()) c[s] += 1;
    return c;
  }, [states]);

  const sectionOptions = React.useMemo(() => {
    const ids = Array.from(new Set(assignments.map((a) => a.sectionID).filter(Boolean)));
    return [
      { value: ALL_SECTIONS, label: "All sections" },
      ...ids
        .map((id) => ({ value: id, label: sectionLabel(lookups, id) }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    ];
  }, [assignments, lookups]);

  const filtered = React.useMemo(() => {
    const needle = query.trim().toLowerCase();
    return assignments.filter((a) => {
      if (stateFilter === "individual" && !a.studentID) return false;
      if (stateFilter !== "all" && stateFilter !== "individual" && states.get(a.id) !== stateFilter) {
        return false;
      }
      if (section !== ALL_SECTIONS && a.sectionID !== section) return false;
      if (!needle) return true;
      return [
        lookups.units[a.unitID] || a.unitID,
        sectionLabel(lookups, a.sectionID),
        a.studentID ? studentLabel(lookups, a.studentID) : "",
        studentLabel(lookups, a.owner),
      ].some((field) => (field || "").toLowerCase().includes(needle));
    });
  }, [assignments, lookups, states, stateFilter, section, query]);

  React.useEffect(() => setPage(0), [stateFilter, section, query]);

  const pageRows = filtered.slice(page * rowsPerPage, page * rowsPerPage + rowsPerPage);

  const tiles: { key: StateFilter; label: string; value: number; color?: AdminStatColor }[] = [
    { key: "all", label: "Total", value: assignments.length },
    { key: "open", label: "Open", value: counts.open, color: "success" },
    { key: "scheduled", label: "Scheduled", value: counts.scheduled, color: "info" },
    { key: "pastDue", label: "Past due", value: counts.pastDue, color: "warning" },
    { key: "noDueDate", label: "No due date", value: counts.noDueDate },
    { key: "draft", label: "Draft or archived", value: counts.draft + counts.archived },
  ];

  return (
    <AdminRouteGuard>
      <Box sx={{ p: 3, maxWidth: 1400, mx: "auto" }}>
        <Typography variant="h4" component="h1" gutterBottom>
          Assignments
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
          Every unit assigned to a section or to an individual student, with
          its availability window and due date.
        </Typography>

        <Grid container spacing={2} sx={{ mb: 3 }}>
          {tiles.map((tile) => (
            <Grid key={tile.key} size={{ xs: 6, sm: 4, md: 2 }}>
              <AdminStatCard
                label={tile.label}
                value={tile.value}
                color={tile.color}
                onClick={() => setStateFilter(tile.key)}
                active={stateFilter === tile.key}
              />
            </Grid>
          ))}
        </Grid>

        <Box sx={{ display: "flex", gap: 2, mb: 2, alignItems: "center", flexWrap: "wrap" }}>
          <TextField
            size="small"
            placeholder="Search unit, section, student…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            slotProps={{
              input: { startAdornment: <SearchIcon sx={{ mr: 1, color: "text.secondary" }} /> },
            }}
            sx={{ minWidth: 280 }}
          />
          <AdminSelect label="Section" value={section} options={sectionOptions} onChange={setSection} minWidth={240} />
          <AdminSelect label="State" value={stateFilter} options={STATE_OPTIONS} onChange={setStateFilter} minWidth={200} />
          <Typography variant="body2" color="text.secondary">
            {filtered.length} assignment{filtered.length !== 1 ? "s" : ""}
          </Typography>
          <Box sx={{ flex: 1 }} />
          <Tooltip title="Refresh">
            <span>
              <IconButton onClick={refresh} disabled={loading} aria-label="Refresh">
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
              {assignments.length === 0 ? "No assignments yet." : "No assignments match these filters."}
            </Typography>
          </Paper>
        ) : (
          <Paper variant="outlined">
            <TableContainer sx={{ maxHeight: 640 }}>
              <Table size="small" stickyHeader>
                <TableHead>
                  <TableRow>
                    <TableCell>Unit</TableCell>
                    <TableCell>Section</TableCell>
                    <TableCell>Student</TableCell>
                    <TableCell>Opens</TableCell>
                    <TableCell>Due</TableCell>
                    <TableCell>State</TableCell>
                    <TableCell>Late work</TableCell>
                    <TableCell>Assigned by</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {pageRows.map((a) => {
                    const state = states.get(a.id) || "noDueDate";
                    return (
                      <TableRow key={a.id} hover>
                        <TableCell>
                          <Link href={`/unit/${a.unitID}`} underline="hover">
                            {lookups.units[a.unitID] || a.unitID}
                          </Link>
                        </TableCell>
                        <TableCell>
                          <Link href={`/section/${a.sectionID}`} underline="hover">
                            {sectionLabel(lookups, a.sectionID)}
                          </Link>
                        </TableCell>
                        <TableCell>
                          {a.studentID ? (
                            studentLabel(lookups, a.studentID)
                          ) : (
                            <Typography variant="body2" color="text.secondary">
                              Whole section
                            </Typography>
                          )}
                        </TableCell>
                        <TableCell sx={{ whiteSpace: "nowrap" }}>
                          <AdminDate value={a.availableFrom || a.unlockDate} />
                        </TableCell>
                        <TableCell sx={{ whiteSpace: "nowrap" }}>
                          <AdminDate value={a.dueDate} />
                        </TableCell>
                        <TableCell>
                          <Chip
                            size="small"
                            color={STATE_COLORS[state]}
                            variant={STATE_COLORS[state] === "default" ? "outlined" : "filled"}
                            label={ASSIGNMENT_STATE_LABELS[state]}
                          />
                        </TableCell>
                        <TableCell>{a.allowLateCompletion ? "Allowed" : "–"}</TableCell>
                        <TableCell>{studentLabel(lookups, a.owner) || "–"}</TableCell>
                      </TableRow>
                    );
                  })}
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
