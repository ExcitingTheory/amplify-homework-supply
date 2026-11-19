import React from "react";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { BadgeClaimPanel } from "./BadgeClaimPanel";

const meta: Meta<typeof BadgeClaimPanel> = {
  title: "🏠 Getting Started/Onboarding/Badge Claim Panel",
  component: BadgeClaimPanel,
  parameters: {
    layout: "centered",
    docs: {
      description: {
        component: `
# Badge Claim Panel

Connect a real Homework Supply rewards account separately from mocked story users.
The connection lives in the Onboarding addon panel, so changing stories does not
interrupt automatic syncing.

## Flow

1. Complete onboarding tasks (instructor, learner, translator paths)
2. Enter an HTTPS homework.supply instance in the Onboarding panel
3. Click "Connect rewards account", sign in there, and approve the Storybook origin
4. The popup closes; a short-lived sign-in token stays in Storybook memory only
5. Completed tasks automatically claim documentation badges (no XP)
6. Reconnect after reloading Storybook or when the token expires
        `,
      },
    },
  },
};
export default meta;

type Story = StoryObj<typeof BadgeClaimPanel>;

export const Default: Story = {};
