import { requireAdmin } from "../_components/requireAdmin";
import AnalyticsClient from "./AnalyticsClient";

export default async function AnalyticsPage() {
  // Analytics is open to instructors as well as admins.
  await requireAdmin("/admin/analytics", "staff");

  return <AnalyticsClient />;
}
