import { getServerClient } from "@/utils/amplifyServerClient";
import { EMPTY_LOOKUPS, loadAdminLookups, toPlain } from "../_components/adminData";
import { requireAdmin } from "../_components/requireAdmin";
import ReviewRoomListClient from "./ReviewRoomListClient";
import { loadReviewRooms, type ReviewRoomRecord } from "./reviewRoomRecords";

/**
 * Admin: every peer review room. Pre-fetched server-side (message bodies are
 * counted, not sent); the client filters, searches and refreshes.
 */
export default async function AdminReviewRoomsPage() {
  await requireAdmin("/admin/review-rooms");

  let rooms: ReviewRoomRecord[] = [];
  let lookups = EMPTY_LOOKUPS;
  try {
    const client = getServerClient() as any;
    [rooms, lookups] = await Promise.all([loadReviewRooms(client), loadAdminLookups(client)]);
  } catch (err) {
    console.error("[AdminReviewRooms RSC] Pre-fetch error:", err);
  }

  return <ReviewRoomListClient initialRooms={toPlain(rooms)} initialLookups={toPlain(lookups)} />;
}
