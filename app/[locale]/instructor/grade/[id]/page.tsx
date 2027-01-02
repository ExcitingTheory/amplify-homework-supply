import { getServerClient } from "@/utils/amplifyServerClient";
import { runWithAmplifyServerContext } from "@/utils/amplifyServerUtils";
import { fetchAuthSession } from "aws-amplify/auth/server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { GradeActions } from "./GradeActions";
import { Alert, Box } from "@mui/material";
import { loadPublishedUnitContent } from "@/utils/publishedUnitContent";

function parseJson(value: any) {
  if (!value) return null;
  if (typeof value === "object") return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

/**
 * Cached unit content fetch. Unit content (name, rubric, data) is shared
 * across all grades and rarely changes. Cache keyed by (unitId, unitVersion).
 * Revalidate via revalidateTag(`unit-${unitId}`) when unit is saved.
 */
async function getCachedUnitContent(unitId: string, unitVersion: string) {
  const client = getServerClient();
  const { data: unitData, errors } = await (client as any).models.Unit.get({
    id: unitId,
  });
  if (errors?.length) throw new Error(errors[0].message);
  if (!unitData) throw new Error("Unit not found");
  const content = unitData.publishedContentVersion
    ? await loadPublishedUnitContent(unitId)
    : unitData.data;
  if (!content) throw new Error("Workbook content is unavailable");
  return {
    id: unitData.id,
    name: unitData.name || "",
    data: content,
  };
}

interface Props {
  params: Promise<{ id: string }>;
  searchParams: Promise<{
    unitId?: string;
    studentName?: string;
    sectionId?: string;
  }>;
}

export default async function InstructorGradePage({
  params,
  searchParams,
}: Props) {
  const { id: gradeId } = await params;
  const { unitId: queryUnitId, studentName: queryStudentName } =
    await searchParams;

  try {
    const session = await runWithAmplifyServerContext({
      nextServerContext: { cookies },
      operation: (contextSpec) => fetchAuthSession(contextSpec),
    });
    if (!session?.tokens?.idToken) {
      redirect(`/?returnUrl=/instructor/grade/${gradeId}`);
    }
  } catch {
    redirect(`/?returnUrl=/instructor/grade/${gradeId}`);
  }

  try {
    const client = getServerClient();

    // Fetch the target grade
    const { data: grade, errors: gradeErrors } = await (
      client as any
    ).models.Grade.get({ id: gradeId });
    if (gradeErrors?.length) throw new Error(gradeErrors[0].message);
    if (!grade) throw new Error("Grade not found");

    const targetUnitId = grade.unitID || queryUnitId;
    if (!targetUnitId) throw new Error("No unit ID found on grade");

    // Get unit version for cache key, then fetch cached content
    const { data: unitMeta } = await (client as any).models.Unit.get(
      { id: targetUnitId },
      { selectionSet: ["id", "_version"] },
    );
    const unitVersion = String(unitMeta?._version || 0);
    const unit = await getCachedUnitContent(targetUnitId, unitVersion);

    if (!grade.owner) throw new Error("No owner found on grade");

    // AppSync returns the username portion of owner, but filters the stored
    // value, which can be "sub::username". Verify exact owners after the query.
    const allGrades: (typeof grade)[] = [];
    let nextToken: string | null | undefined;
    do {
      const page = await (client as any).models.Grade.list({
        filter: {
          unitID: { eq: targetUnitId },
          owner: { contains: grade.owner },
        },
        // The limit applies before filtering, so small pages mean many requests
        limit: 1000,
        nextToken,
      });
      if (page.errors?.length) throw new Error(page.errors[0].message);
      allGrades.push(
        ...page.data.filter(
          (attempt: typeof grade) => attempt?.owner === grade.owner,
        ),
      );
      nextToken = page.nextToken;
    } while (nextToken);
    if (!allGrades.some((attempt) => attempt.id === grade.id)) {
      throw new Error(
        "The requested grade was not found in the student's attempts",
      );
    }

    // Sort by createdAt descending (newest first)
    const sortedGrades = (allGrades || [])
      .filter((g: any) => g != null && g.id != null)
      .sort(
        (a: any, b: any) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
      )
      .map((g: any, index: number, arr: any[]) => ({
        id: g.id,
        attempt: arr.length - index,
        accuracy: g.accuracy || 0,
        percentComplete: g.percentComplete ?? null,
        complete: g.complete || false,
        data: parseJson(g.data),
        feedback: parseJson(g.feedback),
        moderationStatus: g.moderationStatus || null,
        moderationFlags: parseJson(g.moderationFlags) || null,
        moderationCheckedAt: g.moderationCheckedAt || null,
        createdAt: g.createdAt,
        updatedAt: g.updatedAt,
      }));

    // Set moderation from latest grade
    const latest = sortedGrades[0];
    const moderation = latest
      ? {
          status: latest.moderationStatus,
          flags: latest.moderationFlags,
          checkedAt: latest.moderationCheckedAt,
        }
      : null;

    const studentName = queryStudentName || grade.owner || "Student";

    return (
      <GradeActions
        unit={unit}
        grades={sortedGrades}
        studentName={studentName}
        moderation={moderation}
      />
    );
  } catch (err: any) {
    return (
      <Box sx={{ mt: "5rem", p: 2, maxWidth: "1400px", mx: "auto" }}>
        <Alert severity="error">
          {err.message || "Failed to load grade data"}
        </Alert>
      </Box>
    );
  }
}
