"use strict";
import React, { use } from "react";
import { useTranslations } from "next-intl";
import { getAmplifyClient } from "../../../utils/amplifyClient";
import { listSectionStudents } from "../../../../app/actions/section";
import TextField from "@mui/material/TextField";
import DeleteIcon from "@mui/icons-material/Delete";
import HelpOutlineIcon from "@mui/icons-material/HelpOutline";
import {
  Autocomplete,
  Chip,
  Divider,
  FormControl,
  FormControlLabel,
  FormHelperText,
  InputLabel,
  MenuItem,
  Select,
  Switch,
  Tooltip,
  Box,
  IconButton,
  ListItem,
  List,
  ListItemText,
  Button,
  Stack,
  Alert,
  Typography,
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import UndoIcon from "@mui/icons-material/Undo";
import dayjs from "dayjs";
import { DatePicker } from "@mui/x-date-pickers/DatePicker";
import { LocalizationProvider } from "@mui/x-date-pickers/LocalizationProvider";
import { PickerDay } from "@mui/x-date-pickers/PickerDay";
import { AdapterDayjs } from "@mui/x-date-pickers/AdapterDayjs";
import SectionContext from "../../../context/sectionContext";
import UnitContext from "../../../context/unitContext";
import TimerEditor from "./TimerEditor";
import { getNextClassDate } from "../../../utils/classSchedule";
import {
  buildAssignmentDates,
  isNotOpenYet,
  opensAfterDue,
  toLocalInputValue,
} from "../../../utils/assignmentTiming";
import { useEditorToast } from "../context/EditorToastContext";

function MeetingCalendar({ sections, dueDate, onSelectDate, t }) {
  const meetingDays = React.useMemo(
    () =>
      new Set(
        sections.flatMap((section) =>
          (section.classSchedule || [])
            .map((entry) => entry?.dayOfWeek)
            .filter((day) => Number.isInteger(day)),
        ),
      ),
    [sections],
  );

  const meetingDay = (props) => {
    const isMeetingDay = meetingDays.has(props.day.day());
    return (
      <Box sx={{ position: "relative" }}>
        <PickerDay
          {...props}
          sx={
            isMeetingDay
              ? { fontWeight: 700, color: "primary.main" }
              : undefined
          }
        />
        {isMeetingDay && !props.selected && (
          <Box
            sx={{
              position: "absolute",
              bottom: 4,
              left: "50%",
              width: 4,
              height: 4,
              borderRadius: "50%",
              bgcolor: "primary.main",
              transform: "translateX(-50%)",
              pointerEvents: "none",
            }}
          />
        )}
      </Box>
    );
  };

  return (
    <Box sx={{ mx: 2, mb: 2, maxWidth: 360 }}>
      <LocalizationProvider dateAdapter={AdapterDayjs}>
        <DatePicker
          label={t("assignmentConfiguration.meetingCalendar", "Due date")}
          value={dueDate ? dayjs(dueDate) : null}
          onChange={(value) => {
            if (value?.isValid()) onSelectDate(value.toISOString());
          }}
          slots={{ day: meetingDay }}
          slotProps={{
            textField: { fullWidth: true, size: "small" },
          }}
        />
      </LocalizationProvider>
      <Typography
        variant="caption"
        color="text.secondary"
        sx={{ display: "block", mt: 1 }}
      >
        {t(
          "assignmentConfiguration.meetingDayHint",
          "Dots mark section meeting days.",
        )}
      </Typography>
    </Box>
  );
}

export default function AssignmentConfiguration({ beforePublish }) {
  const t = useTranslations("editor.authoring");
  const { showToast } = useEditorToast();

  // Only the user's own sections can be assigned to; every signed-in user
  // can read every section.
  const { teachingSections: sections, sectionMap, assignments } =
    React.useContext(SectionContext);

  const { unit, unitRef, handleStatusChange } = React.useContext(UnitContext);

  const [selectedSections, setSelectedSections] = React.useState([]);
  // Learners of each picked section, keyed by section id. Membership lives in
  // the section's Cognito group, so it is read through the roster query.
  const [rosterBySection, setRosterBySection] = React.useState({});
  const [sectionDueDates, setSectionDueDates] = React.useState({});
  const [dueDate, setDueDate] = React.useState(() => {
    const date = new Date();
    date.setDate(date.getDate() + 1);
    date.setHours(23, 59, 0, 0);
    return date.toISOString();
  });
  const [retryOverride, setRetryOverride] = React.useState(
    unit?.retryEnabled ?? null,
  );
  const [workbookChatEnabled, setWorkbookChatEnabled] = React.useState(true);
  const [aiChatEnabled, setAiChatEnabled] = React.useState(true);
  const [creating, setCreating] = React.useState(false);
  const [publishFirst, setPublishFirst] = React.useState(false);
  const [newSectionName, setNewSectionName] = React.useState("");
  const [creatingSection, setCreatingSection] = React.useState(false);
  const [locallyCreatedSections, setLocallyCreatedSections] = React.useState(
    [],
  );
  const [createdSection, setCreatedSection] = React.useState(null);
  const [deleteError, setDeleteError] = React.useState("");
  // Assignments created here, as the create mutation returned them. The live
  // list can deliver a new assignment before all its fields (due date
  // included), which showed "No due date set" right after assigning.
  const [createdAssignments, setCreatedAssignments] = React.useState({});
  const [selectedStudentId, setSelectedStudentId] = React.useState(null);
  // Local datetime-local value; empty means the work opens when assigned.
  const [opensAt, setOpensAt] = React.useState("");
  const lastWrittenVersionRef = React.useRef(0);

  React.useEffect(() => {
    // Skip sync until context catches up to the version we wrote
    if (unit?._version < lastWrittenVersionRef.current) return;
    lastWrittenVersionRef.current = 0;
    setRetryOverride(unit?.retryEnabled ?? null);
  }, [unit?.retryEnabled, unit?._version]);

  const handleRetryOverrideChange = async (event) => {
    const previousOverride = retryOverride;
    const override =
      event.target.value === "inherit"
        ? null
        : event.target.value === "enabled";
    setRetryOverride(override);
    try {
      const client = getAmplifyClient();
      const { data, errors } = await client.models.Unit.update({
        id: unit.id,
        retryEnabled: override,
        _version: unit._version ?? 1,
      });
      if (errors?.length || !data) {
        console.error(
          "[AssignmentConfiguration] retryEnabled update failed:",
          errors,
        );
        setRetryOverride(previousOverride);
        showToast({
          message: t(
            "assignmentConfiguration.retrySettingFailed",
            "Could not update the unit replay setting.",
          ),
          severity: "error",
        });
        return;
      }
      lastWrittenVersionRef.current = data._version;
    } catch (err) {
      console.error(
        "[AssignmentConfiguration] retryEnabled update threw:",
        err,
      );
      setRetryOverride(previousOverride);
      showToast({
        message: t(
          "assignmentConfiguration.retrySettingFailed",
          "Could not update the unit replay setting.",
        ),
        severity: "error",
      });
    }
  };

  const handleDueDateChange = async (event) => {
    const parsed = Date.parse(event.target.value);
    if (isNaN(parsed)) return;

    const date = new Date(parsed);
    const isoDate = date.toISOString();
    console.log("ISO date:", isoDate);
    console.log("dueDate", dueDate);

    if (isoDate == dueDate) {
      return;
    }

    setDueDate(isoDate);
    setSectionDueDates((current) =>
      Object.fromEntries(
        selectedSections.map((section) => [section.id, isoDate]),
      ),
    );
  };

  // Filter out sections that already have assignments
  const allSections = React.useMemo(() => {
    const sectionById = new Map();
    [...(sections || []), ...locallyCreatedSections].forEach((section) => {
      if (section?.id) sectionById.set(section.id, section);
    });
    return Array.from(sectionById.values());
  }, [sections, locallyCreatedSections]);

  const sectionLookup = React.useMemo(() => {
    const lookup = { ...(sectionMap || {}) };
    locallyCreatedSections.forEach((section) => {
      lookup[section.id] = section;
    });
    return lookup;
  }, [sectionMap, locallyCreatedSections]);

  const assignedSectionIds = React.useMemo(() => {
    return new Set(assignments?.map((a) => a.sectionID) || []);
  }, [assignments]);

  const wholeSectionOption = React.useMemo(
    () => ({ id: "all", name: t("assignmentConfiguration.wholeSection") }),
    [t],
  );

  React.useEffect(() => {
    const missing = selectedSections.filter(
      (section) => section?.id && section?.code && !(section.id in rosterBySection),
    );
    if (missing.length === 0) return;
    let cancelled = false;
    (async () => {
      const entries = await Promise.all(
        missing.map(async (section) => {
          const result = await listSectionStudents(section.code).catch(() => null);
          return [section.id, result?.success ? result.students || [] : []];
        }),
      );
      if (!cancelled) {
        setRosterBySection((previous) => ({ ...previous, ...Object.fromEntries(entries) }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedSections, rosterBySection]);

  const studentOptions = React.useMemo(() => {
    const students = selectedSections.flatMap((section) => [
      ...(Array.isArray(section?.students) ? section.students : []),
      ...(rosterBySection[section?.id] || []),
    ]);
    return Array.from(
      new Map(
        students
          .filter(Boolean)
          .map((student) => [
            student.id || student.studentId || student.username,
            student,
          ]),
      ).values(),
    );
  }, [selectedSections, rosterBySection]);

  const handleCreateSection = async () => {
    const name = newSectionName.trim();
    if (!name) return;

    setCreatingSection(true);
    try {
      const client = getAmplifyClient();
      // createSectionGroup also makes the section's join code and Cognito
      // groups; a bare Section record has neither, so nobody could join it.
      // It fills in the default location too.
      const { data: result, errors: createErrors } =
        await client.mutations.createSectionGroup({ name, description: "" });
      if (createErrors?.length)
        throw new Error(createErrors[0]?.message || "Failed to create section");
      const created = typeof result === "string" ? JSON.parse(result) : result;
      const { data, errors } = await client.models.Section.get({
        id: created?.sectionId,
      });
      if (errors?.length)
        throw new Error(errors[0]?.message || "Failed to create section");
      if (data) {
        setLocallyCreatedSections((current) => [...current, data]);
        setSelectedSections((current) => [...current, data]);
        setCreatedSection(data);
      }
      setNewSectionName("");
    } catch (error) {
      console.error("[AssignmentConfiguration] Error creating section:", error);
    } finally {
      setCreatingSection(false);
    }
  };

  const undoAssignments = React.useCallback(
    async (assignmentIds) => {
      if (assignmentIds.length === 0) return;
      try {
        const client = getAmplifyClient();
        for (const assignmentId of assignmentIds) {
          const assignment = assignments?.find((a) => a.id === assignmentId);
          if (assignment) {
            // DeleteAssignmentInput only takes the id; an extra _version
            // makes the request fail validation.
            await client.models.Assignment.delete({ id: assignment.id });
          }
        }
      } catch (err) {
        console.error(
          "[AssignmentConfiguration] Error undoing assignments:",
          err,
        );
      }
    },
    [assignments],
  );

  const createAssignments = React.useCallback(
    async (sectionIds, dueDateISO) => {
      if (!sectionIds?.length || !dueDateISO || !unit?.id) return;

      setCreating(true);
      try {
        const client = getAmplifyClient();

        if (publishFirst && unit.status !== "PUBLISHED") {
          // Setting the status alone leaves students an empty workbook:
          // publishing is what copies the lesson to where they read it from.
          if (typeof beforePublish !== "function") {
            throw new Error("Collaboration is not ready to publish");
          }
          await beforePublish();
          // Reports its own failures to the user.
          if ((await handleStatusChange("PUBLISHED")) === false) return;
        }

        const learners = [...(unit.learners || [])];
        let learnersChanged = false;
        const createdIds = [];

        for (const sectionId of sectionIds) {
          // A direct assignment may coexist with a whole-section assignment.
          if (
            assignments?.some(
              (a) =>
                a.sectionID === sectionId &&
                (a.studentID || null) === (selectedStudentId || null),
            )
          )
            continue;

          const section = sectionLookup[sectionId];
          const assignment = {
            unitID: unit.id,
            sectionID: sectionId,
            studentID: selectedStudentId || undefined,
            learner: section?.learner,
            ...buildAssignmentDates({
              dueDate: sectionDueDates[sectionId] || dueDateISO,
              opensAt,
            }),
            workbookChatEnabled,
            aiChatEnabled,
          };

          const { data } = await client.models.Assignment.create(assignment);
          if (data?.id) {
            createdIds.push(data.id);
            // The create response can come back with dueDate null although
            // the record has it, and the list below (fed by the same
            // subscription event) then said "No due date set" right after
            // assigning. Keep the due date that was just sent.
            setCreatedAssignments((previous) => ({
              ...previous,
              [data.id]: { ...data, dueDate: data.dueDate ?? assignment.dueDate },
            }));
          }

          // add to the dynamic group list if it doesn't exist
          if (
            sectionLookup[sectionId]?.learner &&
            !learners.includes(sectionLookup[sectionId].learner)
          ) {
            learners.push(sectionLookup[sectionId].learner);
            learnersChanged = true;
          }
        }

        if (learnersChanged) {
          await client.models.Unit.update({
            id: unit.id,
            learners: learners,
            _version: unitRef?.current?._version ?? unit._version,
          });
        }

        showToast({
          message: t(
            "assignmentConfiguration.assignmentSuccess",
            "Assignment created successfully",
          ),
          severity: "success",
          autoHideDuration: 6000,
          action: (dismiss) => (
            <Button
              color="inherit"
              size="small"
              startIcon={<UndoIcon />}
              onClick={() => {
                dismiss();
                void undoAssignments(createdIds);
              }}
            >
              {t("assignmentConfiguration.undo", "Undo")}
            </Button>
          ),
        });

        // Reset fields after successful save
        setSelectedSections([]);
        setDueDate("");
        setOpensAt("");
        setSectionDueDates({});
        setPublishFirst(false);
      } catch (err) {
        console.error(
          "[AssignmentConfiguration] Error creating assignments:",
          err,
        );
      } finally {
        setCreating(false);
      }
    },
    [
      unit?.id,
      unit?.learners,
      unit?._version,
      unit?.status,
      unitRef,
      handleStatusChange,
      beforePublish,
      publishFirst,
      sectionLookup,
      sectionDueDates,
      assignments,
      selectedStudentId,
      opensAt,
      workbookChatEnabled,
      aiChatEnabled,
      showToast,
      t,
      undoAssignments,
    ],
  );

  const deleteAssignment = async (assignment) => {
    setDeleteError("");
    const client = getAmplifyClient();
    // DeleteAssignmentInput only takes the id. Passing _version made every
    // delete fail validation, and the error was dropped, so the button did
    // nothing.
    const { errors } = await client.models.Assignment.delete({ id: assignment.id });
    if (errors?.length) {
      console.error("[AssignmentConfiguration] Delete failed:", errors);
      setDeleteError(errors[0]?.message || "Could not remove the assignment.");
    }
  };

  // Quick due-date options
  const getQuickDueDate = (type) => {
    const now = new Date();
    let date = new Date(now);

    if (type === "tomorrow") {
      date.setDate(date.getDate() + 1);
      date.setHours(23, 59, 0, 0);
    } else if (type === "nextClass") {
      date = getNextClassDate(selectedSections, allSections, now);
    } else if (type === "friday") {
      // Get next Friday
      const day = date.getDay();
      const daysUntilFriday = (5 - day + 7) % 7 || 7;
      date.setDate(date.getDate() + daysUntilFriday);
      date.setHours(23, 59, 0, 0);
    }

    return date.toISOString();
  };

  const handleQuickDueDate = (type) => {
    const nextDueDate = getQuickDueDate(type);
    setDueDate(nextDueDate);
    setSectionDueDates((current) =>
      Object.fromEntries(
        selectedSections.map((section) => [section.id, nextDueDate]),
      ),
    );
  };

  const opensTooLate = (
    selectedSections.length > 0
      ? selectedSections.map((section) => sectionDueDates[section.id] || dueDate)
      : [dueDate]
  ).some((due) => opensAfterDue(opensAt, due));

  const handleSectionSelectionChange = (_event, nextSections) => {
    setSelectedSections(nextSections);
    setSectionDueDates((current) =>
      Object.fromEntries(
        nextSections.map((section) => [
          section.id,
          current[section.id] || dueDate,
        ]),
      ),
    );
  };

  return (
    <>
      <Box
        sx={{
          display: "flex",
          flexDirection: "row",
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        <Box
          sx={{
            padding: "1rem",
            width: "100%",
          }}
        >
          <Box
            component="h3"
            sx={{
              textWrap: "wrap",
              display: "flex",
              alignItems: "center",
              gap: "0.25rem",
            }}
          >
            {t("assignmentConfiguration.addTimerQuestion")}
            <Tooltip
              title={t("assignmentConfiguration.timerDescription")}
              arrow
            >
              <HelpOutlineIcon
                fontSize="small"
                color="action"
                sx={{ cursor: "pointer" }}
              />
            </Tooltip>
          </Box>

          <TimerEditor />
        </Box>
      </Box>

      <Divider sx={{ my: 2 }} />

      <FormControl fullWidth sx={{ px: 2, py: 1 }}>
        <InputLabel id="unit-retry-override-label">
          {t("assignmentConfiguration.retryOverride", "Unit replay setting")}
        </InputLabel>
        <Select
          labelId="unit-retry-override-label"
          label={t(
            "assignmentConfiguration.retryOverride",
            "Unit replay setting",
          )}
          value={
            retryOverride === null
              ? "inherit"
              : retryOverride
                ? "enabled"
                : "disabled"
          }
          onChange={handleRetryOverrideChange}
        >
          <MenuItem value="inherit">
            {t(
              "assignmentConfiguration.inheritSectionRetry",
              "Use section default",
            )}
          </MenuItem>
          <MenuItem value="enabled">
            {t("assignmentConfiguration.retryEnabled", "Allow retries")}
          </MenuItem>
          <MenuItem value="disabled">
            {t(
              "assignmentConfiguration.retryDisabled",
              "Do not allow retries",
            )}
          </MenuItem>
        </Select>
        <FormHelperText>
          {t(
            "assignmentConfiguration.retryOverrideDescription",
            "When inherited, this unit follows the section replay setting.",
          )}
        </FormHelperText>
      </FormControl>

      <Box sx={{ px: 2, py: 1 }}>
        <FormControlLabel
          control={
            <Switch
              checked={workbookChatEnabled}
              onChange={(event) => setWorkbookChatEnabled(event.target.checked)}
              color="primary"
            />
          }
          label={
            <Box sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
              {t(
                "assignmentConfiguration.workbookChatEnabled",
                "Allow workbook chat rooms",
              )}
              <Tooltip
                title={t(
                  "assignmentConfiguration.workbookChatEnabledDescription",
                  "When enabled, learners can open the collaborative discussion room from the workbook.",
                )}
                arrow
              >
                <HelpOutlineIcon
                  fontSize="small"
                  color="action"
                  sx={{ cursor: "pointer" }}
                />
              </Tooltip>
            </Box>
          }
        />
      </Box>

      <Box sx={{ px: 2, py: 1 }}>
        <FormControlLabel
          control={
            <Switch
              checked={aiChatEnabled}
              onChange={(event) => setAiChatEnabled(event.target.checked)}
              color="primary"
            />
          }
          label={
            <Box sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
              {t(
                "assignmentConfiguration.aiChatEnabled",
                "Allow AI chat context",
              )}
              <Tooltip
                title={t(
                  "assignmentConfiguration.aiChatEnabledDescription",
                  "When enabled, this workbook can register assignment context with the AI assistant.",
                )}
                arrow
              >
                <HelpOutlineIcon
                  fontSize="small"
                  color="action"
                  sx={{ cursor: "pointer" }}
                />
              </Tooltip>
            </Box>
          }
        />
      </Box>

      <Divider sx={{ my: 2 }} />

      {/* Publish-first toggle — shown while the unit is still a draft */}
      {unit?.status !== "PUBLISHED" && (
        <Box sx={{ px: 2, py: 1 }}>
          <FormControlLabel
            control={
              <Switch
                checked={publishFirst}
                onChange={(e) => setPublishFirst(e.target.checked)}
                color="primary"
              />
            }
            label={t(
              "assignmentConfiguration.publishFirst",
              "Publish unit before assigning",
            )}
          />
        </Box>
      )}

      <Divider sx={{ my: 2 }} />

      <Box
        sx={
          {
            // maxWidth: '30rem',
          }
        }
        data-tour="assignment-settings"
      >
        <Box
          component="h3"
          sx={{
            margin: "1rem 1rem 0rem 1rem",
            textWrap: "wrap",
            display: "flex",
            alignItems: "center",
            gap: "0.25rem",
          }}
        >
          {t("assignmentConfiguration.assignDueDateQuestion")}
          <Tooltip
            title={`${t("assignmentConfiguration.dueDateDescriptionLine1")} ${t("assignmentConfiguration.dueDateDescriptionLine2")}`}
            arrow
          >
            <HelpOutlineIcon
              fontSize="small"
              color="action"
              sx={{ cursor: "pointer" }}
            />
          </Tooltip>
        </Box>

        {/* Quick due-date chips */}
        <Box sx={{ margin: "1rem", display: "flex", gap: 1, flexWrap: "wrap" }}>
          <Chip
            label={t("assignmentConfiguration.dueDateTomorrow", "Tomorrow")}
            onClick={() => handleQuickDueDate("tomorrow")}
            variant={
              dueDate === getQuickDueDate("tomorrow") ? "filled" : "outlined"
            }
            color={
              dueDate === getQuickDueDate("tomorrow") ? "primary" : "default"
            }
          />
          <Chip
            label={t("assignmentConfiguration.dueDateNextClass", "Next class")}
            onClick={() => handleQuickDueDate("nextClass")}
            variant={
              dueDate === getQuickDueDate("nextClass") ? "filled" : "outlined"
            }
            color={
              dueDate === getQuickDueDate("nextClass") ? "primary" : "default"
            }
          />
          <Chip
            label={t("assignmentConfiguration.dueDateFriday", "Friday")}
            onClick={() => handleQuickDueDate("friday")}
            variant={
              dueDate === getQuickDueDate("friday") ? "filled" : "outlined"
            }
            color={
              dueDate === getQuickDueDate("friday") ? "primary" : "default"
            }
          />
        </Box>

        <MeetingCalendar
          sections={selectedSections}
          dueDate={dueDate}
          onSelectDate={(nextDate) => {
            setDueDate(nextDate);
            setSectionDueDates((current) =>
              Object.fromEntries(
                selectedSections.map((section) => [section.id, nextDate]),
              ),
            );
          }}
          t={t}
        />

        <TextField
          sx={{ margin: "1rem" }}
          id="datetime-local"
          data-tour="due-date-picker"
          label={t("assignmentConfiguration.dueDateLabel")}
          type="datetime-local"
          value={toLocalInputValue(dueDate)}
          slotProps={{ inputLabel: { shrink: true } }}
          onChange={handleDueDateChange}
        />

        <TextField
          sx={{ margin: "1rem" }}
          id="opens-at"
          label={t("assignmentConfiguration.opensLabel")}
          type="datetime-local"
          value={opensAt}
          onChange={(event) => setOpensAt(event.target.value)}
          disabled={creating}
          error={opensTooLate}
          helperText={t(
            opensTooLate
              ? "assignmentConfiguration.opensAfterDue"
              : "assignmentConfiguration.opensHelp",
          )}
          slotProps={{ inputLabel: { shrink: true } }}
        />

        <br />

        <FormControl sx={{ margin: "1rem", minWidth: 250 }}>
          <Autocomplete
            multiple
            id="section-select-helper"
            data-tour="unit-selector"
            options={allSections}
            value={selectedSections}
            onChange={handleSectionSelectionChange}
            getOptionLabel={(option) => option.name || ""}
            isOptionEqualToValue={(option, value) => option.id === value.id}
            getOptionDisabled={(option) => assignedSectionIds.has(option.id)}
            renderTags={(value, getTagProps) =>
              value.map((option, index) => (
                <Chip
                  label={option.name}
                  size="small"
                  {...getTagProps({ index })}
                  key={option.id}
                />
              ))
            }
            renderOption={(props, option) => (
              <li {...props} key={option.id}>
                <Box>
                  <Box
                    sx={{
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {option.name}
                  </Box>
                  <Box
                    sx={{
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                      fontSize: "0.8rem",
                      color: "text.secondary",
                    }}
                  >
                    {option.description}
                  </Box>
                </Box>
              </li>
            )}
            renderInput={(params) => (
              <TextField
                {...params}
                label={t("assignmentConfiguration.sectionLabel")}
                onClick={(e) => e.stopPropagation()}
              />
            )}
          />
          <FormHelperText>
            {t("assignmentConfiguration.selectSectionHelper")}
          </FormHelperText>
        </FormControl>

        <FormControl sx={{ margin: "1rem", minWidth: 250 }}>
          <Autocomplete
            options={[wholeSectionOption, ...studentOptions]}
            value={
              selectedStudentId
                ? studentOptions.find(
                    (student) =>
                      (student.id || student.studentId || student.username) ===
                      selectedStudentId,
                  ) || null
                : wholeSectionOption
            }
            onChange={(_, nextValue) =>
              setSelectedStudentId(
                nextValue?.id === "all"
                  ? null
                  : nextValue?.id ||
                      nextValue?.studentId ||
                      nextValue?.username ||
                      null,
              )
            }
            getOptionLabel={(option) =>
              option?.name ||
              option?.displayName ||
              option?.username ||
              option?.id ||
              ""
            }
            isOptionEqualToValue={(option, value) =>
              (option?.id || option?.studentId || option?.username) ===
              (value?.id || value?.studentId || value?.username)
            }
            renderInput={(params) => (
              <TextField
                {...params}
                label={t(
                  "assignmentConfiguration.studentLabel",
                  "Target student",
                )}
              />
            )}
            disabled={creating || selectedSections.length === 0}
          />
        </FormControl>

        <Box
          sx={{ mx: 2, mb: 1, display: "flex", gap: 1, alignItems: "center" }}
        >
          <TextField
            size="small"
            label={t(
              "assignmentConfiguration.newSectionName",
              "New section name",
            )}
            value={newSectionName}
            onChange={(event) => setNewSectionName(event.target.value)}
            disabled={creatingSection}
          />
          <Button
            variant="outlined"
            startIcon={<AddIcon />}
            onClick={handleCreateSection}
            disabled={creatingSection || !newSectionName.trim()}
          >
            {creatingSection
              ? t("assignmentConfiguration.creatingSection", "Creating...")
              : t("assignmentConfiguration.createSection", "Create section")}
          </Button>
        </Box>

        {createdSection?.code && (
          <Alert severity="success" sx={{ mx: 2, mb: 2 }}>
            {t("assignmentConfiguration.sectionCreated", "Section created.")}{" "}
            {t("assignmentConfiguration.joinCode", "Join code:")}{" "}
            <strong>{createdSection.code}</strong>
            <Button
              size="small"
              href={`/section/${createdSection.id}`}
              sx={{ ml: 1 }}
            >
              {t("assignmentConfiguration.viewSection", "View section")}
            </Button>
          </Alert>
        )}

        {/* Assignment preview + Assign button */}
        {selectedSections.length > 0 && dueDate && (
          <Box
            sx={{
              margin: "1rem",
              p: 2,
              border: "1px solid",
              borderColor: "divider",
              borderRadius: 1,
            }}
          >
            <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 1 }}>
              {t(
                "assignmentConfiguration.assignmentPreview",
                "Ready to assign to:",
              )}
            </Typography>
            <List sx={{ mb: 2 }}>
              {selectedSections.map((section) => (
                <ListItem
                  key={section.id}
                  sx={{
                    display: "flex",
                    alignItems: "center",
                    gap: 1,
                    p: 1,
                    bgcolor: "action.hover",
                    borderRadius: 1,
                    mb: 0.5,
                  }}
                >
                  <Box sx={{ flex: 1 }}>
                    <Typography variant="body2">{section.name}</Typography>
                    <TextField
                      size="small"
                      type="datetime-local"
                      label={t("assignmentConfiguration.dueDate", "Due")}
                      value={toLocalInputValue(sectionDueDates[section.id])}
                      onChange={(event) => {
                        const parsed = Date.parse(event.target.value);
                        if (isNaN(parsed)) return;
                        setSectionDueDates((current) => ({
                          ...current,
                          [section.id]: new Date(parsed).toISOString(),
                        }));
                      }}
                      slotProps={{ inputLabel: { shrink: true } }}
                    />
                  </Box>
                </ListItem>
              ))}
            </List>
            <Button
              variant="contained"
              color="primary"
              startIcon={<AddIcon />}
              onClick={() =>
                createAssignments(
                  selectedSections.map((s) => s.id),
                  dueDate,
                )
              }
              disabled={creating || opensTooLate}
              fullWidth
            >
              {creating
                ? t("assignmentConfiguration.assigning", "Assigning...")
                : publishFirst && unit?.status !== "PUBLISHED"
                  ? t(
                      "assignmentConfiguration.publishAndAssignButton",
                      `Publish & assign to ${selectedSections.length} section${selectedSections.length !== 1 ? "s" : ""}`,
                    )
                  : t(
                      "assignmentConfiguration.assignButton",
                      `Assign to ${selectedSections.length} section${selectedSections.length !== 1 ? "s" : ""}`,
                    )}
            </Button>
          </Box>
        )}

        {/**
         * A list of sections that are already assigned to this unit
         */}
        <Box sx={{ margin: "1rem" }} onClick={(e) => e.stopPropagation()}>
          <Box component="h4" sx={{ margin: "1rem" }}>
            {t("assignmentConfiguration.assignedToSectionsHeading")}
          </Box>
          {deleteError && (
            <Alert severity="error" sx={{ mx: 2, mb: 2 }} onClose={() => setDeleteError("")}>
              {deleteError}
            </Alert>
          )}
          {assignments?.length > 0 && (
            <List>
              {assignments.map((listedAssignment, index) => {
                const created = createdAssignments[listedAssignment?.id];
                const _assignment = created
                  ? { ...listedAssignment, dueDate: listedAssignment?.dueDate ?? created.dueDate }
                  : listedAssignment;
                const due = _assignment?.dueDate
                  ? new Date(_assignment?.dueDate).toLocaleString()
                  : t("assignmentConfiguration.noDueDateSet");
                const description = isNotOpenYet(_assignment)
                  ? `${due} · ${t("assignmentConfiguration.opensOn", {
                      date: new Date(
                        _assignment.availableFrom || _assignment.unlockDate,
                      ).toLocaleString(),
                    })}`
                  : due;

                const name =
                  sectionMap[_assignment?.sectionID]?.name ||
                  t("assignmentConfiguration.noSectionSet");
                return (
                  <ListItem
                    key={index}
                    sx={{
                      display: "flex",
                      alignItems: "center",
                      gap: 1,
                      mb: 2,
                      border: "1px solid #ccc",
                      borderRadius: "5px",
                    }}
                  >
                    <ListItemText
                      primary={name}
                      secondary={description}
                      sx={{ flex: 1, minWidth: 0 }}
                      primaryTypographyProps={{ noWrap: true }}
                    />
                    <IconButton
                      onClick={() => deleteAssignment(_assignment)}
                      color="inherit"
                      aria-label={t("assignmentConfiguration.removeAssignment", {
                        section: name,
                      })}
                    >
                      <DeleteIcon />
                    </IconButton>
                  </ListItem>
                );
              })}
            </List>
          )}
        </Box>
      </Box>

    </>
  );
}
