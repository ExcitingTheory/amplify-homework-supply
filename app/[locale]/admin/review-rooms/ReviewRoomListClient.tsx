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
import {
  AdminDate,
  AdminStatCard,
  type AdminStatColor,
} from "../_components/AdminListParts";
import {
  type AdminLookups,
  loadAdminLookups,
  sectionLabel,
  studentLabel,
} from "../_components/adminData";
import { getAmplifyClient } from "@/utils/amplifyClient";
import {
  ROOM_STATUS_LABELS,
  type ReviewRoomRecord,
  type RoomStatus,
  loadReviewRooms,
} from "./reviewRoomRecords";

type StatusFilter = "all" | RoomStatus | "noMessages";

const STATUS_COLORS: Record<RoomStatus, "info" | "warning" | "success"> = {
  OPEN: "info",
  IN_REVIEW: "warning",
  REVIEW_COMPLETE: "success",
};

const STATUS_OPTIONS: { value: StatusFilter; label: string }[] = [
  { value: "all", label: "All rooms" },
  ...(Object.keys(ROOM_STATUS_LABELS) as RoomStatus[]).map((value) => ({
    value,
    label: ROOM_STATUS_LABELS[value],
  })),
  { value: "noMessages", label: "No messages yet" },
];

const ALL_SECTIONS = "__all__";

export default function ReviewRoomListClient({
  initialRooms,
  initialLookups,
}: {
  initialRooms: ReviewRoomRecord[];
  initialLookups: AdminLookups;
}) {
  const [rooms, setRooms] = React.useState(initialRooms);
  const [lookups, setLookups] = React.useState(initialLookups);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [status, setStatus] = React.useState<StatusFilter>("all");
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
        loadReviewRooms(client),
        loadAdminLookups(client),
      ]);
      setRooms(items);
      setLookups(names);
    } catch (err) {
      console.error("[AdminReviewRooms] Refresh failed:", err);
      setError("Could not load review rooms. Try again.");
    } finally {
      setLoading(false);
    }
  }

  const counts = React.useMemo(() => {
    const c = { OPEN: 0, IN_REVIEW: 0, REVIEW_COMPLETE: 0, noMessages: 0 };
    for (const r of rooms) {
      if (r.status) c[r.status] += 1;
      if (r.messageCount === 0) c.noMessages += 1;
    }
    return c;
  }, [rooms]);

  const sectionOptions = React.useMemo(() => {
    const ids = Array.from(
      new Set(rooms.map((r) => r.sectionID).filter(Boolean)),
    ) as string[];
    return [
      { value: ALL_SECTIONS, label: "All sections" },
      ...ids
        .map((id) => ({ value: id, label: sectionLabel(lookups, id) }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    ];
  }, [rooms, lookups]);

  const filtered = React.useMemo(() => {
    const needle = query.trim().toLowerCase();
    return rooms.filter((r) => {
      if (status === "noMessages" && r.messageCount > 0) return false;
      if (status !== "all" && status !== "noMessages" && r.status !== status)
        return false;
      if (section !== ALL_SECTIONS && r.sectionID !== section) return false;
      if (!needle) return true;
      return [
        studentLabel(lookups, r.ownerId),
        ...(r.invitedUserIds || []).map((id) => studentLabel(lookups, id)),
        r.unitID ? lookups.units[r.unitID] || r.unitID : "",
        sectionLabel(lookups, r.sectionID),
        r.code || "",
      ].some((field) => (field || "").toLowerCase().includes(needle));
    });
  }, [rooms, lookups, status, section, query]);

  React.useEffect(() => setPage(0), [status, section, query]);

  const pageRows = filtered.slice(
    page * rowsPerPage,
    page * rowsPerPage + rowsPerPage,
  );

  const tiles: {
    key: StatusFilter;
    label: string;
    value: number;
    color?: AdminStatColor;
  }[] = [
    { key: "all", label: "Total rooms", value: rooms.length },
    { key: "OPEN", label: "Open", value: counts.OPEN, color: "info" },
    {
      key: "IN_REVIEW",
      label: "In review",
      value: counts.IN_REVIEW,
      color: "warning",
    },
    {
      key: "REVIEW_COMPLETE",
      label: "Review complete",
      value: counts.REVIEW_COMPLETE,
      color: "success",
    },
    { key: "noMessages", label: "No messages yet", value: counts.noMessages },
  ];

  return (
    <AdminRouteGuard>
      <Box
        sx={{ p: { xs: 1.5, sm: 3 }, maxWidth: 1400, mx: "auto", minWidth: 0 }}
      >
        <Typography variant="h4" component="h1" gutterBottom>
          Review Rooms
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
          Every peer review room: whose work is being reviewed, who was invited,
          and how far the review has gone.
        </Typography>

        <Grid container spacing={2} sx={{ mb: 3 }}>
          {tiles.map((tile) => (
            <Grid key={tile.key} size={{ xs: 6, sm: 4, md: 2.4 }}>
              <AdminStatCard
                label={tile.label}
                value={tile.value}
                color={tile.color}
                onClick={() => setStatus(tile.key)}
                active={status === tile.key}
              />
            </Grid>
          ))}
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
            placeholder="Search student, reviewer, unit, code…"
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
          <Typography variant="body2" color="text.secondary">
            {filtered.length} room{filtered.length !== 1 ? "s" : ""}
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
              {rooms.length === 0
                ? "No review rooms yet."
                : "No rooms match these filters."}
            </Typography>
          </Paper>
        ) : (
          <Paper variant="outlined">
            <TableContainer sx={{ maxHeight: 640 }}>
              <Table size="small" stickyHeader>
                <TableHead>
                  <TableRow>
                    <TableCell>Student reviewed</TableCell>
                    <TableCell>Reviewers</TableCell>
                    <TableCell>Unit</TableCell>
                    <TableCell>Section</TableCell>
                    <TableCell>Status</TableCell>
                    <TableCell align="right">Messages</TableCell>
                    <TableCell>AI summary</TableCell>
                    <TableCell>Last activity</TableCell>
                    <TableCell>Room</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {pageRows.map((room) => {
                    const reviewers = (room.invitedUserIds || []).filter(
                      Boolean,
                    ) as string[];
                    return (
                      <TableRow key={room.id} hover>
                        <TableCell>
                          {studentLabel(lookups, room.ownerId) || "–"}
                        </TableCell>
                        <TableCell sx={{ maxWidth: 260 }}>
                          {reviewers.length === 0 ? (
                            <Typography variant="body2" color="text.secondary">
                              None invited
                            </Typography>
                          ) : (
                            <Box
                              sx={{
                                display: "flex",
                                gap: 0.5,
                                flexWrap: "wrap",
                              }}
                            >
                              {reviewers.slice(0, 3).map((id) => (
                                <Chip
                                  key={id}
                                  size="small"
                                  label={studentLabel(lookups, id)}
                                />
                              ))}
                              {reviewers.length > 3 && (
                                <Chip
                                  size="small"
                                  variant="outlined"
                                  label={`+${reviewers.length - 3}`}
                                />
                              )}
                            </Box>
                          )}
                        </TableCell>
                        <TableCell>
                          {room.unitID ? (
                            <Link
                              href={`/unit/${room.unitID}`}
                              underline="hover"
                            >
                              {lookups.units[room.unitID] || room.unitID}
                            </Link>
                          ) : (
                            "–"
                          )}
                        </TableCell>
                        <TableCell>
                          {room.sectionID ? (
                            <Link
                              href={`/section/${room.sectionID}`}
                              underline="hover"
                            >
                              {sectionLabel(lookups, room.sectionID)}
                            </Link>
                          ) : (
                            "–"
                          )}
                        </TableCell>
                        <TableCell>
                          {room.status ? (
                            <Chip
                              size="small"
                              color={STATUS_COLORS[room.status]}
                              label={ROOM_STATUS_LABELS[room.status]}
                            />
                          ) : (
                            "–"
                          )}
                        </TableCell>
                        <TableCell align="right">{room.messageCount}</TableCell>
                        <TableCell>{room.hasAiSummary ? "Yes" : "–"}</TableCell>
                        <TableCell sx={{ whiteSpace: "nowrap" }}>
                          <AdminDate
                            value={
                              room.closedAt || room.updatedAt || room.createdAt
                            }
                          />
                        </TableCell>
                        <TableCell>
                          <Link href={`/review/${room.id}`} underline="hover">
                            {room.code ? `Open (${room.code})` : "Open"}
                          </Link>
                        </TableCell>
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
