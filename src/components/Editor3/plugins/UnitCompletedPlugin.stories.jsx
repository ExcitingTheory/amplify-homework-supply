/**
 * @fileoverview Storybook stories for UnitCompletedPlugin
 * Demonstrates the unit completion modal
 */

import React from "react";
import { LexicalComposer } from "@lexical/react/LexicalComposer";
import { RichTextPlugin } from "@lexical/react/LexicalRichTextPlugin";
import { ContentEditable } from "@lexical/react/LexicalContentEditable";
import { LexicalErrorBoundary } from "@lexical/react/LexicalErrorBoundary";
import { HeadingNode, QuoteNode } from "@lexical/rich-text";
import { ListNode, ListItemNode } from "@lexical/list";
import { CodeNode, CodeHighlightNode } from "@lexical/code";
import { AutoLinkNode, LinkNode } from "@lexical/link";
import { Button } from "@mui/material";
import { ThemeProvider, useTheme } from "@mui/material/styles";

import UnitCompletedPlugin from "./UnitCompletedPlugin";
import LanguageEditorTheme from "../config/LanguageEditorTheme";
import { expect, userEvent, within } from "storybook/test";
import {
  seedMockUnit,
  clearMockData,
} from "../../../../.storybook/__mocks__/aws-amplify-data";
import UnitContext from "../../../context/unitContext";

export default {
  title: "✏️ Lesson Editor/Workflow/Unit Completed",
  component: UnitCompletedPlugin,
  loaders: [
    async () => {
      clearMockData();
      seedMockUnit({
        id: "unit-completed-story-unit",
        name: "Advanced Japanese Vocabulary",
        data: JSON.stringify({
          root: {
            children: [],
            direction: "ltr",
            format: "",
            indent: 0,
            type: "root",
            version: 1,
          },
        }),
        _version: 1,
        owner: "mock-user-sub",
      });
    },
  ],
  parameters: {
    layout: "fullscreen",
    unitId: "unit-completed-story-unit",
    initializeMockData: false,
  },
};

const onError = (error) => {
  console.error(error);
};

// Inner component that accesses UnitContext
function DemoContent() {
  const { setShowUnitComplete } = React.useContext(UnitContext);

  return (
    <LexicalComposer
      initialConfig={{
        namespace: "UnitCompletedPluginDemo",
        theme: LanguageEditorTheme,
        onError,
        editable: false,
        nodes: [
          HeadingNode,
          QuoteNode,
          ListNode,
          ListItemNode,
          CodeNode,
          CodeHighlightNode,
          AutoLinkNode,
          LinkNode,
        ],
      }}
    >
      <div style={{ padding: "20px", maxWidth: "800px", margin: "0 auto" }}>
        <h2>Unit Completed Plugin</h2>
        <p style={{ color: "#666", marginBottom: "20px" }}>
          This plugin displays a modal when a student completes all exercises in
          a unit. It shows the unit name and their top grades.
        </p>

        <div
          style={{
            border: "1px solid #ccc",
            borderRadius: "4px",
            padding: "40px",
            textAlign: "center",
            backgroundColor: "#f5f5f5",
          }}
        >
          <Button
            variant="contained"
            size="large"
            onClick={() => setShowUnitComplete(true)}
          >
            Trigger Unit Completion Modal
          </Button>

          <div style={{ marginTop: "30px", color: "#666", fontSize: "14px" }}>
            <p>The modal includes:</p>
            <ul
              style={{
                textAlign: "left",
                display: "inline-block",
                marginTop: "10px",
              }}
            >
              <li>Unit name</li>
              <li>Top 5 recent grades with timestamps</li>
              <li>Accuracy percentages</li>
              <li>Congratulatory message</li>
            </ul>
          </div>
        </div>

        <div
          style={{
            border: "1px solid #ccc",
            borderRadius: "4px",
            minHeight: "200px",
            padding: "20px",
            marginTop: "20px",
            backgroundColor: "#fff",
          }}
        >
          <RichTextPlugin
            contentEditable={
              <ContentEditable
                style={{ outline: "none", minHeight: "150px" }}
              />
            }
            placeholder={
              <div
                style={{
                  position: "absolute",
                  top: "20px",
                  left: "20px",
                  color: "#999",
                }}
              >
                Editor content (read-only)...
              </div>
            }
            ErrorBoundary={LexicalErrorBoundary}
          />
        </div>

        <UnitCompletedPlugin />
      </div>
    </LexicalComposer>
  );
}

const ControlledTemplate = () => {
  return <DemoContent />;
};

export const Interactive = {
  render: () => <ControlledTemplate />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByText("Unit Completed Plugin");
    await canvas.findByRole("button", { name: /Trigger Unit Completion/i });
  },
};

function RetainedCompletion() {
  const context = React.useContext(UnitContext);
  const outerTheme = useTheme();
  // Use production portal behavior instead of Storybook's inline-modal default.
  const theme = React.useMemo(() => ({
    ...outerTheme,
    components: {
      ...outerTheme.components,
      MuiModal: {
        ...outerTheme.components?.MuiModal,
        defaultProps: {
          ...outerTheme.components?.MuiModal?.defaultProps,
          disablePortal: false,
        },
      },
    },
  }), [outerTheme]);
  const [open, setOpen] = React.useState(true);
  const completedGrade = {
    id: "completed-attempt",
    complete: true,
    accuracy: 100,
    createdAt: "2026-10-28T15:00:00Z",
  };
  return (
    <UnitContext.Provider
      value={{
        ...context,
        unit: { ...context.unit, retryEnabled: false },
        retryEnabled: false,
        name: "Advanced Japanese Vocabulary",
        grade: completedGrade,
        recentGrades: [completedGrade],
        showUnitComplete: open,
        setShowUnitComplete: setOpen,
      }}
    >
      <ThemeProvider theme={theme}>
        <UnitCompletedPlugin />
      </ThemeProvider>
    </UnitContext.Provider>
  );
}

export const CompletedWithoutRetry = {
  render: () => <RetainedCompletion />,
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    const heading = await body.findByRole("heading", {
      name: /Advanced Japanese Vocabulary/,
    });
    await userEvent.keyboard("{Escape}");
    await expect(heading).toBeVisible();
    await userEvent.click(body.getByRole("button", { name: /Review Answers/i }));
    await expect(heading).not.toBeVisible();
  },
};
