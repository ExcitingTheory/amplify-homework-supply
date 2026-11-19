import React from "react";

export function BadgeClaimPanel() {
  return (
    <section style={{ padding: 24, maxWidth: 560 }}>
      <h2>Documentation badges</h2>
      <p>
        Open the Onboarding addon panel and use{" "}
        <strong>Connect rewards account</strong>. Enter your Homework Supply
        instance, then sign in and approve in the brief popup. It closes
        automatically.
      </p>
      <p>
        Keep using simulated learner and instructor users in stories. Your real
        account connection stays in the addon panel as you move between stories,
        and automatically syncs completed tasks for documentation badges only.
        No XP is awarded.
      </p>
      <p>
        The connection lasts until you disconnect, reload Storybook, or your
        short-lived sign-in token expires. Reconnect to send any pending
        progress. Passwords and refresh tokens are never shared with Storybook.
      </p>
    </section>
  );
}
