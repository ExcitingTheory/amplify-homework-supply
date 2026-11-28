import React from "react";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import Avatar from "@mui/material/Avatar";
import { expect, within } from "storybook/test";
import { ProfileAvatarLink } from "./ProfileAvatarLink";
import { AvatarDisplay } from "./Gamification/AvatarDisplay";

const meta = {
  title: "Components/ProfileAvatarLink",
  component: ProfileAvatarLink,
  // Only your own avatar links to a profile; Storybook's signed-in user is
  // mock-user-sub.
  args: { username: "mock-user-sub", displayName: "Alice" },
} satisfies Meta<typeof ProfileAvatarLink>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Initials: Story = {
  render: (args) => <Avatar component={ProfileAvatarLink} {...args}>A</Avatar>,
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole("link"))
      .toHaveAttribute("href", "/profile/mock-user-sub");
  },
};

export const CustomizedAvatar: Story = {
  render: (args) => (
    <AvatarDisplay profileUsername={args.username} label={args.displayName || undefined} seed="custom-avatar-seed" size={64} />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("link")).toHaveAttribute("href", "/profile/mock-user-sub");
  },
};

export const Localized: Story = {
  ...Initials,
  globals: { translationLanguage: "fr" },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole("link"))
      .toHaveAttribute("href", "/fr/profile/mock-user-sub");
  },
};

export const Anonymous: Story = {
  args: { username: null, displayName: null },
  render: (args) => <Avatar component={ProfileAvatarLink} {...args}>?</Avatar>,
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).queryByRole("link")).not.toBeInTheDocument();
  },
};

export const SomeoneElse: Story = {
  args: { username: "student-bob", displayName: "Bob" },
  render: (args) => <Avatar component={ProfileAvatarLink} {...args}>B</Avatar>,
  play: async ({ canvasElement }) => {
    // Profiles are private to their student.
    await expect(within(canvasElement).queryByRole("link")).not.toBeInTheDocument();
  },
};
