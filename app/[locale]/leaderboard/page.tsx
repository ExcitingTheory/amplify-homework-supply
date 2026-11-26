import { redirect } from "next/navigation";

/**
 * The platform-wide leaderboard is gone: it showed every student's XP,
 * streaks and completion times to every signed-in user. Leaderboards now live
 * only on each section's page, for that section's instructors.
 */
export default function LeaderboardPage() {
  redirect("/");
}
