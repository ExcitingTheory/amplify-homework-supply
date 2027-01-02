import React from "react";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { SquadEditor } from "./SquadEditor";
import type { ArmorEditorConfig } from "./ArmorEditor";
import { expect, within } from "storybook/test";

const meta: Meta<typeof SquadEditor> = {
  title: "🏆 Gamification/Squads & Teams/Squad Editor",
  component: SquadEditor,
  parameters: {
    // Pure presentational component — skip the app context/subscription stack.
    minimalProviders: true,
    layout: "padded",
  },
};

export default meta;
type Story = StoryObj<typeof SquadEditor>;

const EXISTING_CONFIG: ArmorEditorConfig = {
  shape: "heater",
  fieldColor: "#c62828",
  fieldColor2: "#f9a825",
  division: "halved",
  chargeId: "mullet",
  chargeColor: "#f9a825",
  chargePosition: "center",
  chargeScale: 1.25,
  charges: [
    {
      chargeId: "mullet",
      chargeColor: "#f9a825",
      chargePosition: "center",
      chargeScale: 1.25,
      offsetX: 0,
      offsetY: 0,
      rotation: 0,
    },
  ],
};

/** New squad — placeholder name, default crest */
export const NewSquad: Story = {
  args: {
    squadName: "New Squad",
    squadDescription: "",
    crestConfig: null,
    onSave: (data) => console.log("Save:", data),
    autoSaveDelay: 1500,
  },
  play: async ({ canvasElement }) => {
    // Verify card with SVG crest preview rendered
    expect(canvasElement.querySelector("svg")).not.toBeNull();
  },
};

/** Existing squad with custom crest */
export const ExistingSquad: Story = {
  args: {
    squadName: "Code Warriors",
    squadDescription: "We write clean code and help each other grow.",
    crestConfig: EXISTING_CONFIG,
    onSave: (data) => console.log("Save:", data),
    autoSaveDelay: 1500,
  },
  play: async ({ canvasElement }) => {
    expect(canvasElement.querySelector("svg")).not.toBeNull();
  },
};

export const ExistingRichDescription: Story = {
  decorators: [(Story) => <React.StrictMode><Story /></React.StrictMode>],
  args: {
    squadName: "Code Warriors",
    squadDescription: JSON.stringify({
      root: {
        children: [{
          children: [{
            detail: 0,
            format: 0,
            mode: "normal",
            style: "",
            text: "Our saved squad description.",
            type: "text",
            version: 1,
          }],
          direction: "ltr",
          format: "",
          indent: 0,
          type: "paragraph",
          version: 1,
        }],
        direction: "ltr",
        format: "",
        indent: 0,
        type: "root",
        version: 1,
      },
    }),
    onSave: () => {},
    autoSaveDelay: 0,
  },
  play: async ({ canvasElement }) => {
    await expect(
      await within(canvasElement).findByText("Our saved squad description."),
    ).toBeInTheDocument();
  },
};

/** Autosave disabled — manual save only */
export const ManualSaveOnly: Story = {
  args: {
    squadName: "Phoenix Rising",
    squadDescription: "Rising from the ashes of every failed test.",
    crestConfig: null,
    onSave: (data) => console.log("Save:", data),
    autoSaveDelay: 0,
  },
  play: async ({ canvasElement }) => {
    expect(canvasElement.querySelector("svg")).not.toBeNull();
  },
};
