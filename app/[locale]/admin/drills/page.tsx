import { getServerClient } from "@/utils/amplifyServerClient";
import { DRILL_SELECTION_SET, type DrillRecord } from "@/utils/practiceDrillRecords";
import {
  EMPTY_LOOKUPS,
  listAllRecords,
  loadAdminLookups,
  toPlain,
} from "../_components/adminData";
import { requireAdmin } from "../_components/requireAdmin";
import DrillListClient from "./DrillListClient";

/**
 * Admin: every practice drill on the platform. Pre-fetches the drills and
 * the unit/section/student names server-side; the client handles filtering,
 * search and refresh.
 */
export default async function AdminDrillsPage() {
  await requireAdmin("/admin/drills");

  let drills: DrillRecord[] = [];
  let lookups = EMPTY_LOOKUPS;
  try {
    const client = getServerClient() as any;
    [drills, lookups] = await Promise.all([
      listAllRecords<DrillRecord>(client, "PracticeSession", DRILL_SELECTION_SET),
      loadAdminLookups(client),
    ]);
  } catch (err) {
    console.error("[AdminDrills RSC] Pre-fetch error:", err);
  }

  return <DrillListClient initialDrills={toPlain(drills)} initialLookups={toPlain(lookups)} />;
}
