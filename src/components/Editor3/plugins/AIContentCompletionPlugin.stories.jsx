/**
 * @fileoverview Storybook stories for AIContentCompletionPlugin
 * Demonstrates AI-powered content completion
 */

import React from "react";
import { LexicalComposer } from "@lexical/react/LexicalComposer";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { RichTextPlugin } from "@lexical/react/LexicalRichTextPlugin";
import { ContentEditable } from "@lexical/react/LexicalContentEditable";
import { LexicalErrorBoundary } from "@lexical/react/LexicalErrorBoundary";
import { HistoryPlugin } from "@lexical/react/LexicalHistoryPlugin";
import { HeadingNode, QuoteNode } from "@lexical/rich-text";
import { ListNode, ListItemNode } from "@lexical/list";
import { CodeNode, CodeHighlightNode } from "@lexical/code";
import { AutoLinkNode, LinkNode } from "@lexical/link";
import { $getRoot } from "lexical";
import { Box, Paper, Typography, Alert, Button } from "@mui/material";

import AIContentCompletionPlugin from "./AIContentCompletionPlugin";
import { WordBlockNode } from "./WordBlockPlugin";
import { PROMPT_AI_COMPLETION_COMMAND } from "../constants/aiCompletion";
import "../components/SuggestionBlockPreview";
import UnitContext from "../../../context/unitContext";
import DictionaryContext from "../../../context/dictionaryContext";
import {
  AIContentSuggestionNode,
  AILoadingNode,
} from "../components/AIContentSuggestionNode";
import LanguageEditorTheme from "../config/LanguageEditorTheme";
import {
  seedMockUnit,
  clearMockData,
} from "../../../../.storybook/__mocks__/aws-amplify-data";
import { expect, within, userEvent, waitFor } from "storybook/test";

export default {
  title: "✏️ Lesson Editor/AI Suggestions/Content Completion",
  component: AIContentCompletionPlugin,
  loaders: [
    async () => {
      clearMockData();
      seedMockUnit({
        id: "ai-completion-story-unit",
        name: "AI Content Completion Demo",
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
    unitId: "ai-completion-story-unit",
    initializeMockData: false,
  },
};

const onError = (error) => {
  console.error(error);
};

function PromptEmptyBlock() {
  const [editor] = useLexicalComposerContext();
  return (
    <Button onClick={() => {
      const nodeKey = editor.getEditorState().read(() =>
        $getRoot().getLastChildOrThrow().getKey(),
      );
      editor.dispatchCommand(PROMPT_AI_COMPLETION_COMMAND, {
        nodeKey,
        prompt: "Explain the nucleus",
      });
    }}>
      Generate from empty block
    </Button>
  );
}

const Template = ({ editorState, instructions, title, promptEmptyBlock = false }) => {
  const initialConfig = {
    namespace: "AIContentCompletionDemo",
    theme: LanguageEditorTheme,
    onError,
    editable: true,
    editorState: editorState ? JSON.stringify(editorState) : undefined,
    nodes: [
      HeadingNode,
      QuoteNode,
      ListNode,
      ListItemNode,
      CodeNode,
      CodeHighlightNode,
      AutoLinkNode,
      LinkNode,
      AIContentSuggestionNode,
      AILoadingNode,
      WordBlockNode,
    ],
  };

  return (
    <LexicalComposer initialConfig={initialConfig}>
      <Box sx={{ p: 4, maxWidth: "900px", margin: "0 auto" }}>
        <Typography variant="h4" gutterBottom>
          {title || "AI Content Completion Demo"}
        </Typography>

        <Alert severity="info" sx={{ mb: 3 }}>
          <Typography variant="body2" component="div">
            <strong>✨ How it works:</strong>
            <br />
            {instructions ||
              "Type a few words. After a brief pause, AI will suggest how to continue."}
            <br />
            <br />
            <strong>Keyboard shortcuts:</strong> Tab or → Accept | Esc Dismiss |
            Continue typing to reject
          </Typography>
        </Alert>

        <Paper
          elevation={3}
          sx={{
            border: "1px solid #ccc",
            borderRadius: "8px",
            minHeight: "500px",
            p: 3,
            position: "relative",
          }}
        >
          {promptEmptyBlock && <PromptEmptyBlock />}
          <RichTextPlugin
            contentEditable={
              <ContentEditable
                style={{
                  outline: "none",
                  minHeight: "450px",
                  fontSize: "16px",
                  lineHeight: "1.8",
                }}
              />
            }
            placeholder={
              <div
                style={{
                  position: "absolute",
                  top: "24px",
                  left: "24px",
                  color: "#999",
                  pointerEvents: "none",
                }}
              >
                Start typing an explanation or description, then pause for AI
                suggestions...
              </div>
            }
            ErrorBoundary={LexicalErrorBoundary}
          />
          <HistoryPlugin />
          <AIContentCompletionPlugin />
        </Paper>

        <Paper sx={{ p: 2, mt: 3, bgcolor: "grey.100" }}>
          <Typography variant="body2" color="text.secondary">
            <strong>💡 Tips:</strong>
            <br />
            • Write at least 3 words before suggestions appear
            <br />
            • Punctuation is not required
            <br />
            • Wait ~1 second after typing for the AI to respond
            <br />
            • Suggestions are context-aware based on your unit's content
            <br />
          </Typography>
        </Paper>
      </Box>
    </LexicalComposer>
  );
};

// Empty editor - start from scratch
export const EmptyEditor = {
  render: () => (
    <Template
      editorState={null}
      title="Start Writing with AI Assistance"
      instructions="Type a complete sentence about Japanese language learning and end with a period. The AI will suggest what comes next!"
    />
  ),
  play: async ({ canvasElement }) => {
    const editor = canvasElement.querySelector("[contenteditable]");
    expect(editor).not.toBeNull();
    expect(editor.getAttribute("contenteditable")).toBe("true");
  },
};

export const AcceptWithTab = {
  render: () => (
    <Template
      title="Accept Ghost Text with Tab"
      instructions="Pause after a few words, review the suggestion, then press Tab."
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const originalFetch = window.fetch;
    const suggestion = "to produce glucose and oxygen.";
    window.fetch = (input, init) => {
      if (String(input).endsWith("/api/content-completion")) {
        // The reply starts by repeating the word the text ends with.
        return Promise.resolve(new Response(`sunlight ${suggestion}`));
      }
      return originalFetch.call(window, input, init);
    };
    try {
      const editor = canvas.getByRole("textbox");
      await userEvent.click(editor);
      await userEvent.type(editor, "Plants use sunlight", { delay: 20 });
      await waitFor(() => {
        expect(editor.querySelector('[contenteditable="false"]')?.textContent)
          .toContain(suggestion);
      });
      const preview = editor.querySelector('span[contenteditable="false"][spellcheck="false"]');
      expect(preview).toHaveStyle({ opacity: "0.55", "font-style": "italic" });
      await userEvent.keyboard("{Tab}");
      await waitFor(() => {
        expect(editor.querySelector('[data-lexical-text="true"]')?.textContent)
          .toContain(`Plants use sunlight ${suggestion}`);
        expect(editor.querySelector('[contenteditable="false"]')).toBeNull();
      });
    } finally {
      window.fetch = originalFetch;
    }
  },
};

export const PromptFromEmptyBlock = {
  render: () => (
    <Template
      title="Prompt from an empty block"
      instructions="Generate a suggestion for an empty lesson block and accept it with Tab."
      promptEmptyBlock
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const originalFetch = window.fetch;
    const suggestion = "The nucleus contains the cell's DNA.";
    window.fetch = (input, init) => {
      if (String(input).endsWith("/api/content-completion")) {
        return Promise.resolve(new Response(suggestion));
      }
      return originalFetch.call(window, input, init);
    };
    try {
      await userEvent.click(canvas.getByRole("button", { name: "Generate from empty block" }));
      const editor = canvas.getByRole("textbox");
      await waitFor(() => {
        expect(editor.querySelector('[contenteditable="false"]')?.textContent)
          .toContain(suggestion);
      });
      await userEvent.click(editor);
      await userEvent.keyboard("{Tab}");
      await waitFor(() => {
        expect(editor.querySelector('[contenteditable="false"]')).toBeNull();
        expect(editor.textContent).toContain(suggestion);
      });
    } finally {
      window.fetch = originalFetch;
    }
  },
};

export const CustomBlockGhostPreview = {
  render: () => {
    const word = {
      id: "ghost-preview-word",
      phrase: "Chloroplast",
      definition: "A cell organelle",
    };
    return (
      <DictionaryContext.Provider value={{ wordMapId: { [word.id]: word } }}>
        <UnitContext.Provider value={{
          unit: { id: "ai-completion-story-unit" },
          dictionary: { [word.id]: word },
          questionBank: {},
          files: {},
        }}>
          <Template
            title="Custom Blocks in Ghost Text"
            instructions="Pause after typing to preview a vocabulary block before accepting it."
          />
        </UnitContext.Provider>
      </DictionaryContext.Provider>
    );
  },
  play: async ({ canvasElement }) => {
    const originalFetch = window.fetch;
    window.fetch = (input, init) => {
      if (String(input).endsWith("/api/content-completion")) {
        return Promise.resolve(new Response("\n\n:::word[w1]"));
      }
      return originalFetch.call(window, input, init);
    };
    try {
      const editor = within(canvasElement).getByRole("textbox");
      await userEvent.click(editor);
      await userEvent.type(editor, "Plants use sunlight", { delay: 20 });
      await waitFor(() => {
        const preview = editor.querySelector('[data-block-type="word"]');
        expect(preview).not.toBeNull();
        expect(preview.querySelector("[inert] .MuiCard-root")).not.toBeNull();
        expect(preview?.textContent).toContain("Chloroplast");
        expect(preview?.textContent).not.toContain(":::word");
      }, { timeout: 20000 });
    } finally {
      window.fetch = originalFetch;
    }
  },
};

export const YamlBlockGhostPreview = {
  ...CustomBlockGhostPreview,
  play: async ({ canvasElement }) => {
    const originalFetch = window.fetch;
    window.fetch = (input, init) => {
      if (String(input).endsWith("/api/content-completion")) {
        return Promise.resolve(new Response("```yaml\ntype: word\nrefs: [w1]\n```\n\n:::meaning[w1]"));
      }
      return originalFetch.call(window, input, init);
    };
    try {
      const editor = within(canvasElement).getByRole("textbox");
      await userEvent.click(editor);
      await userEvent.type(editor, "Plants use sunlight", { delay: 20 });
      await waitFor(() => {
        const preview = editor.querySelector('[data-block-type="word"]');
        expect(preview?.querySelector("[inert] .MuiCard-root")).not.toBeNull();
        expect(preview?.textContent).toContain("Chloroplast");
        expect(editor.querySelector('[data-block-type="meaning"]')).toBeNull();
        expect(editor.textContent).not.toContain("type: word");
      }, { timeout: 20000 });
      await userEvent.keyboard("{Tab}");
      await waitFor(() => {
        expect(editor.querySelector(".ai-suggestion-markdown")).toBeNull();
        expect(editor.querySelector("[inert]")).toBeNull();
        expect(editor.querySelector(".MuiCard-root")).not.toBeNull();
      });
      expect(editor.textContent).toContain("Chloroplast");
    } finally {
      window.fetch = originalFetch;
    }
  },
};

export const ShortAutomaticCompletion = {
  render: () => <Template title="Short Automatic Completion" />,
  play: async ({ canvasElement }) => {
    const originalFetch = window.fetch;
    window.fetch = (input, init) => {
      if (String(input).endsWith("/api/content-completion")) {
        return Promise.resolve(new Response("sunlight to produce glucose. Oxygen is released. This extra sentence should not appear.\n\nNeither should another paragraph."));
      }
      return originalFetch.call(window, input, init);
    };
    try {
      const editor = within(canvasElement).getByRole("textbox");
      await userEvent.click(editor);
      await userEvent.type(editor, "Plants use sunlight", { delay: 20 });
      await waitFor(() => {
        expect(editor.querySelector('[contenteditable="false"]')?.textContent)
          .toContain("to produce glucose. Oxygen is released.");
      });
      expect(editor.textContent).not.toContain("extra sentence");
      expect(editor.textContent).not.toContain("another paragraph");
      await userEvent.keyboard("{Tab}");
      await waitFor(() => expect(editor.querySelector('[contenteditable="false"]')).toBeNull());
      expect(editor.textContent).toContain("Plants use sunlight to produce glucose. Oxygen is released.");
      expect(editor.textContent).not.toContain("extra sentence");
    } finally {
      window.fetch = originalFetch;
    }
  },
};

// Partial explanation - AI completes it
const partialExplanationState = {
  root: {
    children: [
      {
        children: [
          {
            detail: 0,
            format: 0,
            mode: "normal",
            style: "",
            text: "Introduction to Hiragana",
            type: "text",
            version: 1,
          },
        ],
        direction: "ltr",
        format: "",
        indent: 0,
        type: "heading",
        version: 1,
        tag: "h2",
      },
      {
        children: [
          {
            detail: 0,
            format: 0,
            mode: "normal",
            style: "",
            text: "Hiragana is one of the three writing systems used in Japanese.",
            type: "text",
            version: 1,
          },
        ],
        direction: "ltr",
        format: "",
        indent: 0,
        type: "paragraph",
        version: 1,
      },
    ],
    direction: "ltr",
    format: "",
    indent: 0,
    type: "root",
    version: 1,
  },
};

export const PartialExplanation = {
  render: () => (
    <Template
      editorState={partialExplanationState}
      title="AI Completes Your Explanation"
      instructions="Click at the end of the paragraph and type another sentence (end with period). AI will suggest the next logical sentence based on the topic."
    />
  ),
  play: async ({ canvasElement }) => {
    const editor = canvasElement.querySelector("[contenteditable]");
    expect(editor).not.toBeNull();
    expect(editor.textContent).toContain("Hiragana");
  },
};

// Mid-lesson content
const midLessonState = {
  root: {
    children: [
      {
        children: [
          {
            detail: 0,
            format: 0,
            mode: "normal",
            style: "",
            text: "Japanese Particles",
            type: "text",
            version: 1,
          },
        ],
        direction: "ltr",
        format: "",
        indent: 0,
        type: "heading",
        version: 1,
        tag: "h1",
      },
      {
        children: [
          {
            detail: 0,
            format: 0,
            mode: "normal",
            style: "",
            text: 'Particles are small words that indicate grammatical relationships between words in Japanese sentences. The particle は (wa) marks the topic of the sentence. For example, in "私は学生です" (watashi wa gakusei desu), は indicates that "I" is the topic.',
            type: "text",
            version: 1,
          },
        ],
        direction: "ltr",
        format: "",
        indent: 0,
        type: "paragraph",
        version: 1,
      },
      {
        children: [
          {
            detail: 0,
            format: 0,
            mode: "normal",
            style: "",
            text: "The Particle を (o/wo)",
            type: "text",
            version: 1,
          },
        ],
        direction: "ltr",
        format: "",
        indent: 0,
        type: "heading",
        version: 1,
        tag: "h3",
      },
      {
        children: [
          {
            detail: 0,
            format: 0,
            mode: "normal",
            style: "",
            text: "The particle を marks the direct object of a verb.",
            type: "text",
            version: 1,
          },
        ],
        direction: "ltr",
        format: "",
        indent: 0,
        type: "paragraph",
        version: 1,
      },
    ],
    direction: "ltr",
    format: "",
    indent: 0,
    type: "root",
    version: 1,
  },
};

export const MidLesson = {
  render: () => (
    <Template
      editorState={midLessonState}
      title="Context-Aware Completions"
      instructions="Position cursor at the end of the last paragraph. Type another sentence about を particle. Notice how AI understands the grammatical context and suggests relevant continuations."
    />
  ),
  play: async ({ canvasElement }) => {
    const editor = canvasElement.querySelector("[contenteditable]");
    expect(editor).not.toBeNull();
    expect(editor.textContent).toContain("Particles");
  },
};

// Testing streaming behavior

// Testing streaming behavior
export const StreamingDemo = {
  render: () => {
    return (
      <Box sx={{ p: 4, maxWidth: "900px", margin: "0 auto" }}>
        <Typography variant="h4" gutterBottom>
          Streaming AI Suggestions Demo
        </Typography>

        <Alert severity="success" sx={{ mb: 3 }}>
          <Typography variant="body2" component="div">
            <strong>🌊 Watch the suggestion stream in:</strong>
            <br />
            As the AI generates text, you'll see it appear word-by-word in gray
            italic text. This provides instant feedback while maintaining high
            quality suggestions.
          </Typography>
        </Alert>

        <Template
          editorState={null}
          instructions="Type: 'Japanese verbs are classified into three groups.' and watch the AI suggestion stream in character by character!"
        />
      </Box>
    );
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByText(/Streaming AI Suggestions Demo/);
    const editor = canvasElement.querySelector("[contenteditable]");
    expect(editor).not.toBeNull();
  },
};

export const AIUnavailable = {
  loaders: [
    async () => {
      clearMockData();
    },
  ],
  parameters: {
    unitId: "ai-completion-story-unit",
    initializeMockData: false,
  },
  render: () => (
    <Template
      editorState={null}
      title="AI Completion Unavailable"
      instructions="This story simulates a scenario where no unit data is seeded. The AI completion plugin has no context to generate suggestions, so typing will not trigger any AI completions."
    />
  ),
  play: async ({ canvasElement }) => {
    const editor = canvasElement.querySelector("[contenteditable]");
    expect(editor).not.toBeNull();
    expect(editor.getAttribute("contenteditable")).toBe("true");
  },
};
