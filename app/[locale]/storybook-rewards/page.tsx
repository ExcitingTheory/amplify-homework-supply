import { Suspense } from "react";
import RewardsAuthorization from "./RewardsAuthorization";

export default function StorybookRewardsPage() {
  return (
    <Suspense>
      <RewardsAuthorization />
    </Suspense>
  );
}
