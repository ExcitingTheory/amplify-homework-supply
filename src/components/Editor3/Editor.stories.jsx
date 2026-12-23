import React from "react";
import {
  within,
  waitFor,
  screen,
  waitForElementToBeRemoved,
  expect,
} from "storybook/test";
import AppBar from "@mui/material/AppBar";
import Box from "@mui/material/Box";
import "./theme.css";
import Editor from "./index";
import { Workbook } from "./Workbook";
import CodeActionMenuPlugin from "./plugins/CodeActionMenuPlugin";
import {
  clearMockData,
  initializeMockData,
  seedMockUnit,
  seedMockFiles,
  seedMockWords,
  seedMockQuestions,
  seedMockQuestionUnits,
  seedMockSections,
} from "../../../.storybook/__mocks__/aws-amplify-data";
import { AppShellContext } from "../AppShellContext";
import SettingsContext from "../../context/settingsContext";
import kitchenSinkEditorState from "./__fixtures__/kitchenSinkEditorState.json";
const { MOCK_AUDIO_BASE64, MOCK_IMAGE_URL_1, MOCK_IMAGE_URL_2 } =
  await import("../../../.storybook/__mocks__/media");
const {
  MOCK_JAPANESE_GRAMMAR_PDF,
  MOCK_VOCABULARY_LIST_PDF,
  MOCK_LESSON_PLAN_PDF,
} = await import("../../../.storybook/__mocks__/mockDocuments");

// Mock unit ID for stories
const MOCK_UNIT_ID = "story-unit-id";

/**
 * Decorator that provides AppShellContext with a real toolbar portal target,
 * so ToolBarPlugin can render its toolbar via createPortal.
 */
function AppShellDecorator({ children }) {
  const appBarRef = React.useRef(null);
  const toolbarPortalRef = React.useRef(null);
  const toolbarChildrenPortalRef = React.useRef(null);
  const [appBarHeight, setAppBarHeight] = React.useState(48);

  // Mirrors AppShell's own ResizeObserver: ToolBarPlugin portals the
  // title/description editor + formatting row in here, which is taller than
  // the 48px default, so the content offset below must track its real
  // height instead of a static guess.
  React.useEffect(() => {
    if (!appBarRef.current) return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const height =
          entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height;
        if (height > 0) setAppBarHeight(height);
      }
    });
    observer.observe(appBarRef.current);
    return () => observer.disconnect();
  }, []);

  const contextValue = React.useMemo(
    () => ({
      drawerOpen: false,
      setDrawerOpen: () => {},
      isDesktop: true,
      drawerWidth: 280,
      toolbarContent: null,
      setToolbarContent: () => {},
      appBarHeight,
      toolbarPortalRef,
      toolbarChildrenPortalRef,
    }),
    [appBarHeight],
  );
  return (
    <AppShellContext.Provider value={contextValue}>
      {/* `fixed` (not `sticky`) matches real AppShell's AppBar — it must be
          removed from document flow, since Editor3 sizes its own content as
          `calc(100vh - appBarHeight)` assuming the toolbar occupies no flow
          space. `sticky` would double-count the toolbar's height and force
          an extra scrollbar on the outer .storybook-wrapper. The `Box`
          below reserves that same height via `paddingTop` — exactly like
          AppShell's own main-content wrapper — otherwise the portaled
          toolbar (title/description editor + formatting row) renders on
          top of the editor's content instead of above it. */}
      <AppBar
        ref={appBarRef}
        position="fixed"
        color="default"
        sx={{ zIndex: 1100 }}
      >
        {/* Stand-in for MainToolbar's row slot; empty (zero height) until the
            scrolled editor portals its compact title into it. */}
        <Box data-testid="main-toolbar-row" sx={{ display: "flex", alignItems: "center", px: 2 }}>
          <Box ref={toolbarChildrenPortalRef} sx={{ display: "contents" }} />
        </Box>
        <Box ref={toolbarPortalRef} />
      </AppBar>
      <Box sx={{ paddingTop: `${appBarHeight}px` }}>{children}</Box>
    </AppShellContext.Provider>
  );
}
const KITCHEN_SINK_ID = "kitchen-sink-id";

export default {
  title: "✏️ Lesson Editor/Editor",
  component: Editor,
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component: `
Lexical-based rich text editor with custom educational content nodes.

## Features
- **Rich Text Formatting**: Headings, lists, alignment, text styles
- **Educational Nodes**: Vocabulary, quizzes, custom questions, meaning association
- **Media Support**: Images, audio playlists, videos, YouTube embeds
- **Layout**: Multi-column layouts, tables
- **AI Integration**: File manager with text-to-image and text-to-speech generation

## Custom Nodes
- Word Block - Single vocabulary display
- Meaning Association - Interactive matching exercise
- Short Answer (Vocabulary) - Vocabulary practice with audio/text input
- Short Answer (Custom) - Custom prompts with flexible answer types
- Multiple Choice Quiz - Assessment with 2-4 options
- Audio Playlist - Multiple audio files with controls
- YouTube Embed - Embedded YouTube videos
- Layout Container - Multi-column responsive layouts

## Grading
The editor tracks graded blocks (quiz, answer, custom-answer, meaning-association) for automatic scoring. Student responses are stored in the Grade model with accuracy percentages.
        `.trim(),
      },
    },
  },
  tags: ["!autodocs"],
  decorators: [
    (Story) => (
      <AppShellDecorator>
        <Story />
      </AppShellDecorator>
    ),
  ],
};

const sampleEditorState = {
  root: {
    children: [
      {
        children: [
          {
            detail: 0,
            format: 0,
            mode: "normal",
            style: "",
            text: "Welcome to the Language Editor",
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
            text: "This is a sample paragraph. You can edit, format, and add various types of content here.",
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

export const EmptyEditorTextFormatting = {
  loaders: [
    async () => {
      clearMockData();

      seedMockUnit({
        id: "empty-editor-text-formatting-id",
        name: "Empty Editor: Text Formatting",
        description: "A blank editor to start creating content",
        data: null,
        _version: 1,
        owner: "mock-user-sub",
      });
    },
  ],
  render: () => <Editor />,
  parameters: {
    unitId: "empty-editor-text-formatting-id",
    initializeMockData: false,
  },
  play: async ({ canvas, userEvent }) => {
    // Verify the editor rendered with a contenteditable area
    const textboxes = await canvas.findAllByRole("textbox");
    const editorContent =
      textboxes.find((el) => el.getAttribute("contenteditable") === "true") ||
      textboxes[0];
    expect(editorContent).toBeTruthy();
    const main = editorContent.closest("main");
    // The canvas paper carries the surface color; the editable inside it is transparent.
    const paper = editorContent.closest(".collaboration-cursors-container");
    const paperBackground = getComputedStyle(paper).backgroundColor;
    expect(paperBackground).not.toMatch(/rgba\(.*, 0\)$/);
    expect(paperBackground).not.toBe(getComputedStyle(main).backgroundColor);
    expect(getComputedStyle(editorContent).backgroundColor).toBe("rgba(0, 0, 0, 0)");
    // An empty document still fills the canvas, inside its outer padding.
    const frame = editorContent.closest(".editor-container").parentElement;
    const frameStyle = getComputedStyle(frame);
    expect(frame.getBoundingClientRect().height).toBeGreaterThanOrEqual(main.clientHeight);
    expect(editorContent.getBoundingClientRect().height).toBeGreaterThanOrEqual(
      frame.clientHeight - parseFloat(frameStyle.paddingTop) - parseFloat(frameStyle.paddingBottom),
    );
    const blurEditor = async () => {
      await userEvent.click(screen.getByRole("button", {
        name: /^Formatting options for font family/,
      }));
      await userEvent.keyboard("{Escape}");
      await waitFor(() => expect(editorContent).not.toHaveFocus());
    };
    await waitFor(() => expect(editorContent).toHaveFocus());
    expect(getComputedStyle(paper).boxShadow).toContain("inset");
    expect(getComputedStyle(editorContent).boxShadow).toBe("none");
    await blurEditor();
    const hint = within(paper).getByText(
      /Start typing or use the toolbar above to add content/,
    );
    expect(hint).toBeVisible();
    const hintBounds = hint.getBoundingClientRect();
    const editorBounds = editorContent.getBoundingClientRect();
    expect(Math.abs(
      hintBounds.x + hintBounds.width / 2 - editorBounds.x - editorBounds.width / 2,
    )).toBeLessThanOrEqual(1);
    expect(Math.abs(
      hintBounds.y + hintBounds.height / 2 - editorBounds.y - editorBounds.height / 2,
    )).toBeLessThanOrEqual(1);
    expect(getComputedStyle(hint).pointerEvents).toBe("none");
    const unfocusedShadow = getComputedStyle(paper).boxShadow;
    await userEvent.click(editorContent);
    expect(editorContent).toHaveFocus();
    expect(hint).not.toBeVisible();
    expect(getComputedStyle(paper).boxShadow).not.toBe(unfocusedShadow);
    expect(getComputedStyle(paper).boxShadow).toContain("inset");
    expect(getComputedStyle(editorContent).boxShadow).toBe("none");
    const paperBounds = paper.getBoundingClientRect();
    expect(paperBounds.left).toBeLessThan(editorBounds.left);
    expect(paperBounds.right).toBeGreaterThan(editorBounds.right);
    await blurEditor();
    expect(getComputedStyle(paper).boxShadow).toBe(unfocusedShadow);
    expect(hint).toBeVisible();
    await userEvent.click(editorContent);
    await userEvent.keyboard("Cells are the basic units of life.");
    await blurEditor();
    await waitFor(() => expect(within(paper).queryByText(
      /Start typing or use the toolbar above to add content/,
    )).toBeNull());
  },
};

export const EmptyEditorCustomBlocks = {
  // Skip in vitest: AI suggestion streaming steals focus from datetime-local and
  // Autocomplete portal interactions, causing the component to unmount in headless Chromium.
  tags: ["!test"],
  loaders: [
    async () => {
      clearMockData();

      seedMockUnit({
        id: "empty-editor-custom-blocksid",
        name: "Empty Editor: Custom Blocks",
        description: "A blank editor to start creating content",
        data: JSON.stringify(sampleEditorState),
        _version: 1,
        owner: "mock-user-sub",
      });

      // Seed sections for assignment dropdown
      seedMockSections([
        {
          id: "section-1",
          name: "Section 1",
          description: "Test section for assignments",
          owner: "mock-user-sub", // Must match mock user's sub
          code: "SEC1",
          status: "PUBLISHED",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          _version: 1,
        },
        {
          id: "section-2",
          name: "Section 2",
          description: "Another test section",
          owner: "mock-user-sub", // Must match mock user's sub
          code: "SEC2",
          status: "PUBLISHED",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          _version: 1,
        },
      ]);
    },
  ],
  render: () => <Editor />,
  parameters: {
    unitId: "empty-editor-custom-blocksid",
    initializeMockData: false,
    clearMockData: false, // Don't clear mock data since we're seeding it in the loader
    test: {
      timeout: 120000,
    },
  },
  play: async ({ canvasElement, userEvent }) => {
    const canvas = within(canvasElement);
    // Wait for editor to load - get all textboxes and find the contenteditable editor
    const textboxes = await canvas.findAllByRole("textbox");
    const editorContent =
      textboxes.find((el) => el.getAttribute("contenteditable") === "true") ||
      textboxes[0];
    await userEvent.click(editorContent);

    // Make a link by typing out the URL (auto-link detection)
    await userEvent.keyboard(
      "{Enter}Check out https://example.com for more info.{Enter}{Enter}",
    );

    // NOTE: Link editing and YouTube embed interactions are skipped in automated tests
    // because the FloatingLinkEditorPlugin uses createPortal(document.body) which is
    // unreliable in headless Chromium. These features are tested manually via Storybook UI.

    // Insert Due Date
    // Multiple Insert Item Menu buttons may be rendered, so we select the first one
    const insertMenus = screen.getAllByRole("button", { name: /^Insert$/i });
    const insertMenu = insertMenus[0];
    await userEvent.click(insertMenu);
    const dueDateOption = await screen.findByRole("menuitem", {
      name: /Due Date/i,
    });
    await userEvent.click(dueDateOption);
    // Wait for sidebar to open with the assignment configuration form
    const dueDateInput = await waitFor(
      () =>
        canvas.getByLabelText(/Due Date/i, {
          selector: 'input[type="datetime-local"]',
        }),
      { timeout: 5000 },
    );
    await userEvent.type(dueDateInput, "2026-01-01T10:00");
    // MUI Autocomplete: select section for assignment
    const selectSections = await waitFor(
      () => canvas.getAllByRole("combobox", { name: /Section/i }),
      { timeout: 5000 },
    );
    const selectSection = selectSections[0];
    await userEvent.click(selectSection);
    // Wait for sections to load and select first option
    const firstSectionOption = await waitFor(
      () => screen.getByRole("option", { name: /Section 1/i }),
      { timeout: 5000 },
    );
    await userEvent.click(firstSectionOption);
    // Confirm due date
    const confirmDueDateBtn = await screen.findByRole("button", {
      name: /Add Due Date/i,
    });
    await userEvent.click(confirmDueDateBtn);

    // Insert Timer
    await userEvent.click(insertMenu);
    const timerOption = await screen.findByRole("menuitem", { name: /Timer/i });
    await userEvent.click(timerOption);
    // Set timer duration if dialog appears
    await userEvent.keyboard("{Enter}");

    // Insert Meaning Association
    await userEvent.click(insertMenu);
    const meaningAssocOption = await screen.findByRole("menuitem", {
      name: /Meaning Association/i,
    });
    await userEvent.click(meaningAssocOption);
    await userEvent.keyboard("{Enter}");

    // Insert Short Answer: Vocabulary
    await userEvent.click(insertMenu);
    const vocabAnswerOption = await screen.findByRole("menuitem", {
      name: /Short Answer.*Vocabulary/i,
    });
    await userEvent.click(vocabAnswerOption);
    await userEvent.keyboard("{Enter}");

    // Insert Short Answer: Custom
    await userEvent.click(insertMenu);
    const customAnswerOption = await screen.findByRole("menuitem", {
      name: /Short Answer.*Custom/i,
    });
    await userEvent.click(customAnswerOption);
    await userEvent.keyboard("{Enter}");

    // Insert Audio Playlist
    await userEvent.click(insertMenu);
    const audioPlaylistOption = await screen.findByRole("menuitem", {
      name: /Audio Playlist/i,
    });
    await userEvent.click(audioPlaylistOption);
    await userEvent.keyboard("{Enter}");

    // Insert Multiple Choice Quiz
    await userEvent.click(insertMenu);
    const multipleChoiceOption = await screen.findByRole("menuitem", {
      name: /Multiple Choice Quiz/i,
    });
    await userEvent.click(multipleChoiceOption);

    // Quiz block is inserted — scope interactions to the quiz block via data-tour attribute
    const quizBlock = await waitFor(
      () => {
        const el = canvasElement.querySelector('[data-tour="quiz-block"]');
        expect(el).not.toBeNull();
        return el;
      },
      { timeout: 5000 },
    );
    const quizScope = within(quizBlock);
    // Enter edit mode
    const editBtn = quizScope.getByRole("button", { name: /^Edit$/i });
    await userEvent.click(editBtn);
    // Add two answers by clicking the "Add Answer" placeholder
    const addAnswerField = await waitFor(
      () => quizScope.getByPlaceholderText(/Add Answer/i),
      { timeout: 5000 },
    );
    await userEvent.click(addAnswerField);
    // Wait for first answer switch (MUI Switch uses role="switch") to render
    await waitFor(
      () => {
        expect(quizScope.getAllByRole("switch").length).toBeGreaterThanOrEqual(
          1,
        );
      },
      { timeout: 5000 },
    );
    // Re-query the "Add Answer" field after DOM update and add a second answer
    const addAnswerField2 = quizScope.getByPlaceholderText(/Add Answer/i);
    await userEvent.click(addAnswerField2);
    await waitFor(
      () => {
        expect(quizScope.getAllByRole("switch").length).toBeGreaterThanOrEqual(
          2,
        );
      },
      { timeout: 5000 },
    );
    // Toggle the first answer's correct switch
    const switches = quizScope.getAllByRole("switch");
    await userEvent.click(switches[0]);
    // Save the quiz
    const doneBtn = quizScope.getByRole("button", { name: /^Done$/i });
    await userEvent.click(doneBtn);

    // Insert Layout (opens a modal — select layout and click Insert)
    await userEvent.click(insertMenu);
    const layoutOption = await screen.findByRole("menuitem", {
      name: /Columns Layout/i,
    });
    await userEvent.click(layoutOption);
    // Layout modal opens — click the Insert button to confirm default layout
    const layoutInsertBtn = await screen.findByRole("button", {
      name: /^Insert$/i,
    });
    await userEvent.click(layoutInsertBtn);

    // Insert Horizontal Rule
    await userEvent.click(insertMenu);
    const horizontalRuleOption = await screen.findByRole("menuitem", {
      name: /Horizontal Rule/i,
    });
    await userEvent.click(horizontalRuleOption);

    // Insert Table (opens a modal — fill dimensions and click Insert)
    await userEvent.click(insertMenu);
    const tableOption = await screen.findByRole("menuitem", { name: /Table/i });
    await userEvent.click(tableOption);
    // Table modal opens — fill in rows and columns
    const rowsInput = await screen.findByLabelText(/Rows/i);
    await userEvent.clear(rowsInput);
    await userEvent.type(rowsInput, "3");
    const columnsInput = await screen.findByLabelText(/Columns/i);
    await userEvent.clear(columnsInput);
    await userEvent.type(columnsInput, "3");
    const tableInsertBtn = await screen.findByRole("button", {
      name: /^Insert$/i,
    });
    await userEvent.click(tableInsertBtn);

    // Open the Files tab in the left sidebar
    const filesTab = canvas.getAllByRole("tab", { name: /Files/i });
    await userEvent.click(filesTab[0]);

    // Open the Configuration tab to verify sidebar panels work
    const configTab = canvas.getAllByRole("tab", { name: /Configuration/i });
    await userEvent.click(configTab[0]);
  },
};

export const EditorWithContent = {
  loaders: [
    async () => {
      clearMockData();

      seedMockUnit({
        id: "editor-with-content-id",
        name: "Sample Unit with Content",
        description: "This unit has some sample content",
        data: JSON.stringify(sampleEditorState),
        _version: 1,
        owner: "mock-user-sub",
      });
    },
  ],
  render: () => <Editor />,
  parameters: {
    unitId: "editor-with-content-id",
    initializeMockData: false,
  },
};

export const DarkToolbarSurface = {
  ...EditorWithContent,
  globals: { colorScheme: "dark" },
  play: async ({ canvasElement }) => {
    await waitFor(() => {
      const toolbar = canvasElement.querySelector('[data-tour="editor-toolbar"]');
      expect(toolbar).toBeTruthy();
      const style = getComputedStyle(toolbar);
      expect(style.backgroundImage).toBe("none");
      expect(style.backgroundColor).toBe("rgba(0, 0, 0, 0)");
      expect(canvasElement.querySelector('[data-tour="unit-title"]')).toBeVisible();
    });
  },
};

const mockFiles = [
  {
    id: "file-1",
    name: "sample-audio.mp3",
    path: MOCK_AUDIO_BASE64,
    mimeType: "audio/mpeg",
    size: 2458000,
    identityId: "us-east-1:abc-123",
    level: "PROTECTED",
    createdAt: new Date().toISOString(),
  },
  {
    id: "file-2",
    name: "vocabulary-image.jpeg",
    path: MOCK_IMAGE_URL_2,
    mimeType: "image/jpeg",
    size: 125000,
    identityId: "us-east-1:abc-123",
    level: "PROTECTED",
  },
  {
    id: "file-3",
    name: "lesson-recording.mp3",
    path: MOCK_AUDIO_BASE64,
    mimeType: "audio/mpeg",
    size: 4856000,
    identityId: "us-east-1:abc-123",
    level: "PROTECTED",
    createdAt: new Date().toISOString(),
  },
  {
    id: "file-4",
    name: "diagram.jpeg",
    path: MOCK_IMAGE_URL_1,
    mimeType: "image/jpeg",
    size: 340000,
    identityId: "us-east-1:abc-123",
    level: "PROTECTED",
    createdAt: new Date().toISOString(),
  },
  {
    id: "file-5",
    name: "pronunciation-guide.mp3",
    path: MOCK_AUDIO_BASE64,
    mimeType: "audio/mpeg",
    size: 1234000,
    identityId: "us-east-1:abc-123",
    level: "PROTECTED",
    createdAt: new Date().toISOString(),
  },
  {
    id: "file-6",
    name: "japanese-grammar-guide.pdf",
    path: MOCK_JAPANESE_GRAMMAR_PDF,
    mimeType: "application/pdf",
    size: 2458000,
    identityId: "us-east-1:abc-123",
    level: "PROTECTED",
    createdAt: new Date(Date.now() - 86400000).toISOString(), // 1 day ago
  },
  {
    id: "file-7",
    name: "vocabulary-list-chapter-1.pdf",
    path: MOCK_VOCABULARY_LIST_PDF,
    mimeType: "application/pdf",
    size: 458000,
    identityId: "us-east-1:abc-123",
    level: "PROTECTED",
    createdAt: new Date(Date.now() - 3600000).toISOString(), // 1 hour ago
  },
  {
    id: "file-8",
    name: "lesson-plan.pdf",
    path: MOCK_LESSON_PLAN_PDF,
    mimeType: "application/pdf",
    size: 1234000,
    identityId: "us-east-1:abc-123",
    level: "PROTECTED",
    createdAt: new Date(Date.now() - 172800000).toISOString(), // 2 days ago
  },
];

export const KitchenSink = {
  loaders: [
    async () => {
      clearMockData();

      // Seed the kitchen sink lesson unit

      seedMockFiles(mockFiles);

      // Create mock words for the word blocks
      seedMockWords([
        {
          id: "word-1",
          phrase: "勉強",
          definition: "to study; studying",
          pronunciation: "べんきょう",
          partOfSpeech: "noun/verb",
          context: "education",
          level: "beginner",
          audio: [MOCK_AUDIO_BASE64],
          owner: "mock-user-sub",
          identityId: "us-east-1:abc-123",
        },
        {
          id: "word-2",
          phrase: "学校",
          definition: "school",
          pronunciation: "がっこう",
          partOfSpeech: "noun",
          context: "education",
          level: "beginner",
          audio: [MOCK_AUDIO_BASE64],
          owner: "mock-user-sub",
          identityId: "us-east-1:abc-123",
        },
        {
          id: "word-3",
          phrase: "先生",
          definition: "teacher",
          pronunciation: "せんせい",
          partOfSpeech: "noun",
          context: "education",
          level: "beginner",
          owner: "mock-user-sub",
          identityId: "us-east-1:abc-123",
        },
        {
          id: "word-4",
          phrase: "図書館",
          definition: "library",
          pronunciation: "としょかん",
          partOfSpeech: "noun",
          context: "education",
          level: "intermediate",
          owner: "mock-user-sub",
          identityId: "us-east-1:abc-123",
        },
        {
          id: "word-5",
          phrase: "bonjour",
          definition: "hello, good morning",
          pronunciation: "bon-ZHOOR",
          partOfSpeech: "interjection",
          context: "greetings",
          level: "beginner",
          audio: [MOCK_AUDIO_BASE64],
          owner: "mock-user-sub",
          identityId: "us-east-1:abc-123",
        },
        {
          id: "word-6",
          phrase: "au revoir",
          definition: "goodbye",
          pronunciation: "oh ruh-VWAR",
          partOfSpeech: "interjection",
          context: "greetings",
          level: "beginner",
          owner: "mock-user-sub",
          identityId: "us-east-1:abc-123",
        },
      ]);

      // Seed mock questions for quiz and custom answer blocks
      seedMockQuestions([
        {
          id: "quiz-question-1",
          prompt: "What is the capital of France?",
          answer: "Paris",
          hint: "Known as the City of Light",
          audio: [MOCK_AUDIO_BASE64],
          answerAudio: [MOCK_AUDIO_BASE64],
          owner: "mock-user-sub",
        },
        {
          id: "quiz-question-2",
          prompt: "What is the capital of France?",
          answer: "London",
          hint: "This is incorrect - not the capital of France",
          audio: [MOCK_AUDIO_BASE64],
          owner: "mock-user-sub",
        },
        {
          id: "quiz-question-3",
          prompt: "What is the capital of France?",
          answer: "Berlin",
          hint: "This is incorrect - this is Germany's capital",
          audio: [MOCK_AUDIO_BASE64],
          owner: "mock-user-sub",
        },
        {
          id: "quiz-question-4",
          prompt: "What is the capital of France?",
          answer: "Madrid",
          hint: "This is incorrect - this is Spain's capital",
          audio: [MOCK_AUDIO_BASE64],
          owner: "mock-user-sub",
        },
        {
          id: "question-custom-1",
          prompt: "Describe your learning experience with Japanese vocabulary",
          answer:
            "Sample answer about learning Japanese words and their meanings",
          hint: "Think about how studying vocabulary has helped you",
          audio: [MOCK_AUDIO_BASE64],
          answerAudio: [MOCK_AUDIO_BASE64],
          owner: "mock-user-sub",
        },
      ]);

      // Create QuestionUnit relationships
      seedMockQuestionUnits([
        { questionId: "quiz-question-1", unitId: KITCHEN_SINK_ID },
        { questionId: "quiz-question-2", unitId: KITCHEN_SINK_ID },
        { questionId: "quiz-question-3", unitId: KITCHEN_SINK_ID },
        { questionId: "quiz-question-4", unitId: KITCHEN_SINK_ID },
        { questionId: "question-custom-1", unitId: KITCHEN_SINK_ID },
      ]);

      // Seed the mock DataStore with kitchen sink data
      seedMockUnit({
        id: KITCHEN_SINK_ID,
        name: "Kitchen Sink - All Editor Blocks",
        description:
          "Comprehensive example showing all available editor block types",
        data: JSON.stringify(kitchenSinkEditorState),
        _version: 1,
        wordIDs: ["word-1", "word-2", "word-3", "word-4", "word-5", "word-6"],
        fileIDs: ["audio-1", "audio-2", "audio-3"],
        questionIDs: [
          "quiz-question-1",
          "quiz-question-2",
          "quiz-question-3",
          "quiz-question-4",
          "question-custom-1",
        ],
        owner: "mock-user-sub",
      });
    },
  ],
  render: () => <Editor />,
  parameters: {
    unitId: KITCHEN_SINK_ID,
    initializeMockData: false, // Story provides its own complete mock data
  },
  tags: ["!test"], // Skip vitest - MUI X DataGrid v8 GridFooter crashes in browser test env
};

export const LessonReadingFlow = {
  ...KitchenSink,
  tags: [],
  loaders: [
    async () => {
      await KitchenSink.loaders[0]();
      seedMockWords([{
        id: "word-1",
        phrase: "Chloroplasts",
        definition: "Organelles in plant cells where photosynthesis occurs.",
        owner: "mock-user-sub",
      }]);
      seedMockUnit({
        id: KITCHEN_SINK_ID,
        name: "Lesson reading flow",
        data: JSON.stringify({
          ...kitchenSinkEditorState,
          root: {
            ...kitchenSinkEditorState.root,
            children: [0, 1, 26, 1, 28, 30, 32, 34, 12, 13].map(
              (index) => kitchenSinkEditorState.root.children[index],
            ),
          },
        }),
        _version: 1,
        wordIDs: ["word-1", "word-2", "word-3", "word-4"],
        questionIDs: ["quiz-question-1", "question-custom-1"],
        owner: "mock-user-sub",
      });
    },
  ],
  play: async ({ canvasElement }) => {
    await waitFor(() => {
      const content = canvasElement.querySelector("[data-lesson-content]");
      expect(content).toBeTruthy();
      const paragraph = content.querySelector(":scope > p");
      const cards = content.querySelectorAll("[data-block-type]");
      expect(cards.length).toBe(5);
      const rootStyle = getComputedStyle(content);
      const paragraphStyle = getComputedStyle(paragraph);
      const textStart = paragraph.getBoundingClientRect().left +
        parseFloat(paragraphStyle.paddingLeft);
      expect(content.getBoundingClientRect().width).toBeLessThanOrEqual(1024);
      expect(rootStyle.textAlign).toBe("start");
      for (const card of cards) {
        const style = getComputedStyle(card);
        const bounds = card.getBoundingClientRect();
        const cardTextStart = bounds.left + parseFloat(style.borderLeftWidth) +
          parseFloat(style.paddingLeft);
        expect(Math.abs(textStart - cardTextStart)).toBeLessThanOrEqual(1);
        expect(style.fontSize).toBe(paragraphStyle.fontSize);
        expect(style.lineHeight).toBe(paragraphStyle.lineHeight);
        expect(style.marginLeft).toBe("0px");
        const expectedCardWidth = (
          content.clientWidth - parseFloat(rootStyle.paddingLeft) -
            parseFloat(rootStyle.paddingRight)
        );
        expect(
          Math.abs(bounds.width - expectedCardWidth),
          `${card.getAttribute("data-block-type")}: card width ${bounds.width}, computed width ${style.width}, box sizing ${style.boxSizing}, padding ${style.paddingLeft}/${style.paddingRight}; parent ${card.parentElement?.tagName}.${card.parentElement?.className} width ${card.parentElement?.getBoundingClientRect().width}; expected ${expectedCardWidth}; content client width ${content.clientWidth}, bounds width ${content.getBoundingClientRect().width}, padding ${rootStyle.paddingLeft}/${rootStyle.paddingRight}`,
        ).toBeLessThanOrEqual(2);
      }
      const paragraphs = content.querySelectorAll(":scope > p");
      expect(getComputedStyle(paragraphs[paragraphs.length - 2]).textAlign).toBe("center");
      expect(getComputedStyle(paragraphs[paragraphs.length - 1]).textAlign).toBe("right");
    }, { timeout: 10000 });
  },
};

export const LessonReadingFlowDark = {
  ...LessonReadingFlow,
  globals: { colorScheme: "dark" },
};

async function checkGutterControls({ canvasElement, userEvent }) {
  const content = canvasElement.querySelector("[data-lesson-content]");
  const main = content.closest("main");
  await userEvent.click(content.querySelector(":scope > p"));
  const insert = await waitFor(() => {
    const button = main.querySelector(".editor-block-insert");
    expect(button).toBeTruthy();
    return button;
  });
  const link = within(main).getByRole("link", { name: /^1\.?$/ });
  await userEvent.hover(content.querySelector(":scope > p"));
  const handle = await waitFor(() => {
    const element = main.querySelector(".draggable-block-menu:not([hidden])");
    expect(element?.getBoundingClientRect().width).toBeGreaterThan(0);
    return element;
  });
  expect([insert, link, handle].every(Boolean)).toBe(true);
  // The gutter re-renders as the caret and hover settle, replacing these
  // nodes; measure whatever is on screen now rather than the nodes found
  // above.
  const current = () => [
    main.querySelector(".editor-block-insert"),
    within(main).getByRole("link", { name: /^1\.?$/ }),
    main.querySelector(".draggable-block-menu:not([hidden])"),
  ];
  await waitFor(() => {
    for (const control of current()) {
      const bounds = control.getBoundingClientRect();
      const style = getComputedStyle(control);
      expect(
        bounds.width,
        `${control.className}: bounds ${bounds.width}x${bounds.height}, computed ${style.width}x${style.height}, display ${style.display}, connected ${control.isConnected}, root ${control.getRootNode().constructor.name}`,
      ).toBeCloseTo(28, 0);
      expect(bounds.height).toBeCloseTo(28, 0);
    }
  });
  const icon = current()[0].querySelector("svg").getBoundingClientRect();
  expect(icon.width).toBeGreaterThanOrEqual(22);
  expect(icon.width).toBeLessThanOrEqual(28);
  const currentLink = current()[1];
  const linkStyle = getComputedStyle(currentLink);
  expect(getComputedStyle(currentLink, "::after").content).toBe('"."');
  expect([linkStyle.display, linkStyle.alignItems, linkStyle.justifyContent])
    .toEqual(["flex", "center", "center"]);
  await waitFor(() => {
    const [currentInsert, , currentHandle] = current();
    expect(getComputedStyle(currentHandle).boxShadow).toBe("none");
    expect(getComputedStyle(currentInsert).boxShadow).toBe("none");
  });
  for (const type of ["answer", "meaning-association"]) {
    await waitFor(() => {
      const grid = content.querySelector(`[data-block-type="${type}"] .MuiDataGrid-root`);
      const action = grid?.querySelector('[data-field="actions"] button');
      expect(action).toBeTruthy();
      expect(getComputedStyle(action).color).toBe(getComputedStyle(grid).color);
    });
  }
  expect(link.getAttribute("href")).toBe(`#${link.id}`);
  const pageTop = window.scrollY;
  await userEvent.click(link);
  await waitFor(() => {
    const menuBottom = canvasElement.ownerDocument.querySelector(".MuiAppBar-root")
      .getBoundingClientRect().bottom;
    expect(content.firstElementChild.getBoundingClientRect().top)
      .toBeGreaterThanOrEqual(menuBottom - 1);
    expect(window.scrollY).toBe(pageTop);
  });
  expect(link).toHaveAttribute("aria-current", "location");
  expect(getComputedStyle(link).boxShadow).toContain("inset");
  const selectedText = () => canvasElement.ownerDocument.getSelection().toString().trim();
  await waitFor(() => expect(selectedText()).toBe(content.firstElementChild.textContent.trim()));
  await userEvent.click(content.querySelector(":scope > p"));
  const menuButton = await waitFor(() => {
    const button = main.querySelector(".editor-block-insert");
    expect(button).toBeTruthy();
    return button;
  });
  await userEvent.click(menuButton);
  await screen.findByRole("menu");
  expect(menuButton).toHaveAttribute("aria-expanded", "true");
  expect(getComputedStyle(menuButton).boxShadow).toContain("inset");
  await userEvent.keyboard("{Escape}");
  await waitFor(() => expect(menuButton).toHaveAttribute("aria-expanded", "false"));
  expect(getComputedStyle(menuButton).boxShadow).toBe("none");

  // Insert follows hover like the handle, and clicking the handle selects that block.
  const hovered = [...content.querySelectorAll(":scope > p")].at(-1);
  hovered.scrollIntoView({ block: "center" });
  // The gutter hit-tests by pointer position, which userEvent.hover does not supply.
  const hoveredRect = hovered.getBoundingClientRect();
  hovered.dispatchEvent(new MouseEvent("mousemove", {
    bubbles: true, clientX: hoveredRect.left + 20, clientY: hoveredRect.top + 8,
  }));
  await waitFor(() => {
    const hoveredInsert = main.querySelector(".editor-block-insert");
    const blockTop = hovered.getBoundingClientRect().top;
    expect(hoveredInsert.getBoundingClientRect().top).toBeCloseTo(handle.getBoundingClientRect().top, 0);
    expect(Math.abs(hoveredInsert.getBoundingClientRect().top - blockTop)).toBeLessThan(20);
  });
  await userEvent.click(handle);
  await waitFor(() => expect(selectedText()).toBe(hovered.textContent.trim()));
}

export const EditorGutterInteractions = {
  ...LessonReadingFlow,
  decorators: [
    (Story) => {
      const settings = React.useContext(SettingsContext);
      return (
        <SettingsContext.Provider value={{
          ...settings,
          isLoading: false,
          settings: {
            ...settings?.settings,
            metadata: JSON.stringify({ aiAutocompleteEnabled: false }),
          },
        }}>
          <Story />
        </SettingsContext.Provider>
      );
    },
  ],
  play: async (context) => {
    const { canvasElement, userEvent } = context;
    await LessonReadingFlow.play(context);
    await checkGutterControls(context);
    const content = canvasElement.querySelector("[data-lesson-content]");
    const main = content.closest("main");
    const blocks = () => content.querySelectorAll(":scope > :not([data-lexical-cursor])");
    const canvas = content.closest(".editor-container");
    const paper = content.closest(".collaboration-cursors-container");
    expect(getComputedStyle(paper).backgroundColor).not.toBe(getComputedStyle(main).backgroundColor);
    expect(getComputedStyle(paper).boxShadow).not.toBe("none");
    expect(getComputedStyle(canvas).backgroundColor).toBe("rgba(0, 0, 0, 0)");
    expect(getComputedStyle(content).backgroundColor).toBe("rgba(0, 0, 0, 0)");
    const bounds = canvas.getBoundingClientRect();
    const mainBounds = main.getBoundingClientRect();
    expect(bounds.left).toBeGreaterThan(mainBounds.left);
    expect(bounds.right).toBeLessThan(mainBounds.right);
    expect(Math.abs((bounds.left - mainBounds.left) - (mainBounds.right - bounds.right)))
      .toBeLessThanOrEqual(2);
    const paperBounds = paper.getBoundingClientRect();
    const paragraphBounds = content.querySelector(":scope > p").getBoundingClientRect();
    const textInset = paragraphBounds.left - paperBounds.left;
    expect(textInset).toBeGreaterThanOrEqual(16);
    expect(textInset).toBeLessThanOrEqual(24);
    expect(paperBounds.right - paragraphBounds.right).toBeLessThanOrEqual(24);
    const workspace = canvasElement.querySelector('[data-testid="editor-workspace"]');
    const menuBottom = canvasElement.ownerDocument.querySelector(".MuiAppBar-root")
      .getBoundingClientRect().bottom;
    expect(Math.abs(workspace.getBoundingClientRect().top - menuBottom)).toBeLessThanOrEqual(1);
    expect(Math.abs(workspace.getBoundingClientRect().bottom - window.innerHeight)).toBeLessThanOrEqual(1);
    expect(Math.abs(mainBounds.bottom - workspace.getBoundingClientRect().bottom)).toBeLessThanOrEqual(1);
    expect(document.documentElement.scrollHeight).toBeLessThanOrEqual(window.innerHeight + 1);
    await waitFor(() => {
      const numbers = [...main.querySelectorAll(".editor-block-number")];
      expect(numbers.map((number) => number.textContent))
        .toEqual([...blocks()].map((_, index) => String(index + 1)));
    });
    const paragraph = content.querySelector(":scope > p");
    await userEvent.click(paragraph);
    const originalText = paragraph.textContent;
    const originalCount = blocks().length;
    await waitFor(() => {
      const handle = main.querySelector(".draggable-block-menu");
      const insert = main.querySelector(".editor-block-insert");
      expect(insert).toBeTruthy();
      const rootRect = content.getBoundingClientRect();
      const number = main.querySelector(".editor-block-number");
      expect(Math.abs(insert.getBoundingClientRect().right - rootRect.left))
        .toBeLessThanOrEqual(1);
      expect(handle.getBoundingClientRect().right).toBeLessThanOrEqual(number.getBoundingClientRect().left);
      expect(number.getBoundingClientRect().right).toBeLessThanOrEqual(insert.getBoundingClientRect().left);
    });
    await userEvent.click(main.querySelector(".editor-block-insert"));
    await userEvent.keyboard("{Escape}");
    expect(blocks().length).toBe(originalCount);
    await userEvent.click(main.querySelector(".editor-block-insert"));
    const menu = await screen.findByRole("menu");
    await userEvent.click(within(menu).getByText(/horizontal rule/i));
    await waitFor(() => {
      expect(paragraph.nextElementSibling.tagName).toBe("HR");
      expect(paragraph.textContent).toBe(originalText);
      expect(blocks().length).toBe(originalCount + 1);
      expect(main.querySelectorAll(".editor-block-number")).toHaveLength(originalCount + 1);
    });
  },
};

export const PromptAndCommentGutters = {
  ...LessonReadingFlow,
  play: async (context) => {
    const { canvasElement, userEvent } = context;
    await LessonReadingFlow.play(context);
    const content = canvasElement.querySelector("[data-lesson-content]");
    const pane = content.closest(".editor-container").parentElement;
    const appBar = canvasElement.ownerDocument.querySelector(".MuiAppBar-root");
    const paragraphs = [...content.querySelectorAll(":scope > p")];

    for (const [index, paragraph] of paragraphs.slice(0, 2).entries()) {
      paragraph.scrollIntoView({ block: "center" });
      await userEvent.click(paragraph);
      let actions;
      await waitFor(() => {
        actions = [...canvasElement.querySelectorAll(".editor-comment-gutter-actions")].find(
          (element) => Math.abs(element.getBoundingClientRect().top - paragraph.getBoundingClientRect().top) < 20,
        );
        expect(actions?.querySelectorAll("button")).toHaveLength(2);
      });
      const aiButton = actions.querySelectorAll("button")[1];
      await userEvent.click(aiButton);
      const menu = await screen.findByRole("menu");
      const buttonBounds = aiButton.getBoundingClientRect();
      const menuBounds = menu.closest(".MuiPaper-root").getBoundingClientRect();
      expect(Math.abs(menuBounds.top - buttonBounds.bottom)).toBeLessThanOrEqual(1);
      expect(Math.abs(menuBounds.right - buttonBounds.right)).toBeLessThanOrEqual(1);
      await userEvent.click(within(menu).getAllByRole("menuitem")[0]);
      const input = canvasElement.querySelector(".editor-container form input");
      expect(input).toHaveFocus();
      const inputBounds = input.closest("form").getBoundingClientRect();
      const paragraphBounds = paragraph.getBoundingClientRect();
      expect(Math.abs(inputBounds.top - paragraphBounds.top)).toBeLessThanOrEqual(1);
      expect(Math.abs(inputBounds.left - paragraphBounds.left)).toBeLessThanOrEqual(1);
      expect(Math.abs(inputBounds.width - paragraphBounds.width)).toBeLessThanOrEqual(1);
      await userEvent.type(input, "Explain this block");
      expect(input).toHaveValue("Explain this block");
      if (index === 1) {
        await userEvent.click(within(input.closest("form")).getAllByRole("button")[1]);
        await waitFor(() => {
          expect(paragraph).toHaveTextContent("This is a sample paragraph about Japanese language.");
        }, { timeout: 5000 });
        await userEvent.click(paragraph);
      }
      await userEvent.keyboard("{Escape}");
      if (index === 0) expect(aiButton).toHaveFocus();
    }

    const checkDrawer = async () => {
      const paragraph = paragraphs[0];
      await userEvent.click(paragraph);
      let commentButton;
      await waitFor(() => {
        commentButton = canvasElement.querySelector(".editor-comment-gutter-actions button");
        expect(commentButton).toBeTruthy();
      });
      await userEvent.click(commentButton);
      const drawer = canvasElement.ownerDocument.querySelector(".MuiDrawer-paper");
      await waitFor(() => {
        expect(Math.abs(drawer.getBoundingClientRect().top - appBar.getBoundingClientRect().bottom))
          .toBeLessThanOrEqual(1);
        expect(Math.abs(drawer.getBoundingClientRect().bottom - window.innerHeight))
          .toBeLessThanOrEqual(1);
      });
      await userEvent.keyboard("{Escape}");
    };
    pane.scrollTop = 0;
    await waitFor(() => expect(
      canvasElement.ownerDocument.querySelector("[data-testid=unit-header-collapse]"),
    ).toHaveClass("MuiCollapse-entered"));
    const expandedHeight = appBar.getBoundingClientRect().height;
    await checkDrawer();
    pane.scrollTop = 200;
    await waitFor(() => expect(appBar.getBoundingClientRect().height).toBeLessThan(expandedHeight - 10));
    await checkDrawer();
  },
};

export const EditorGutterDark = {
  ...LessonReadingFlowDark,
  play: async (context) => {
    const { canvasElement } = context;
    await LessonReadingFlow.play(context);
    await checkGutterControls(context);
    const content = canvasElement.querySelector("[data-lesson-content]");
    const paper = content.closest(".collaboration-cursors-container");
    expect(getComputedStyle(paper).backgroundColor)
      .not.toBe(getComputedStyle(content.closest("main")).backgroundColor);
    expect(getComputedStyle(content).backgroundColor).toBe("rgba(0, 0, 0, 0)");
    await waitFor(() => expect(
      canvasElement.querySelectorAll(".editor-block-number").length,
    ).toBe(content.children.length));
  },
};

export const LessonReadingFlowNarrow = {
  ...LessonReadingFlow,
  render: () => (
    <Box sx={{ width: 360, maxWidth: "100%" }}>
      <Editor />
    </Box>
  ),
};

export const HeaderCollapsesOnScroll = {
  ...LessonReadingFlow,
  play: async (context) => {
    await LessonReadingFlow.play(context);
    const content = context.canvasElement.querySelector("[data-lesson-content]");
    const pane = content.closest(".editor-container").parentElement;
    const doc = context.canvasElement.ownerDocument;
    const row = doc.querySelector("[data-testid=main-toolbar-row]");
    expect(pane.scrollHeight - pane.clientHeight).toBeGreaterThan(60);
    // The reading-flow play may leave the pane scrolled; start from the top.
    pane.scrollTop = 0;
    await waitFor(() => {
      expect(doc.querySelector("[data-testid=compact-unit-title]")).toBeNull();
      expect(doc.querySelector("[data-testid=unit-header-collapse]")).toHaveClass("MuiCollapse-entered");
    }, { timeout: 3000 });
    const expandedPaneTop = pane.getBoundingClientRect().top;

    pane.scrollTop = 200;
    let compact;
    await waitFor(() => {
      compact = row.querySelector("[data-testid=compact-unit-title]");
      expect(compact).toBeTruthy();
      expect(pane.getBoundingClientRect().top).toBeLessThan(expandedPaneTop - 10);
    }, { timeout: 3000 });
    const [titleLine, descriptionLine] = [...compact.children];
    expect(titleLine).toHaveTextContent("Lesson reading flow");
    // Stacked, not side by side.
    const titleBox = titleLine.getBoundingClientRect();
    const descriptionBox = descriptionLine.getBoundingClientRect();
    expect(descriptionBox.top).toBeGreaterThanOrEqual(titleBox.bottom - 1);
    expect(Math.abs(descriptionBox.left - titleBox.left)).toBeLessThanOrEqual(1);

    pane.scrollTop = 0;
    await waitFor(() => {
      expect(doc.querySelector("[data-testid=compact-unit-title]")).toBeNull();
      expect(Math.abs(pane.getBoundingClientRect().top - expandedPaneTop)).toBeLessThanOrEqual(1);
    }, { timeout: 3000 });
  },
};

export const ResponsiveWorkspace = {
  ...EditorWithContent,
  render: () => (
    <Box sx={{ width: 720, maxWidth: "100%" }}>
      <Editor />
    </Box>
  ),
  play: async ({ canvasElement, userEvent }) => {
    const canvas = within(canvasElement);
    await waitFor(() => expect(
      canvasElement.querySelector("[data-lesson-content] > h1"),
    ).toBeTruthy());
    const main = canvas.getByTestId("editor-workspace-main");
    const initialWidth = main.getBoundingClientRect().width;
    await userEvent.click(canvas.getByRole("tab", { name: "Files", exact: true }));
    const files = await canvas.findByRole("complementary", { name: "Files", exact: true });
    await waitFor(() => expect(files).toHaveAttribute("data-open", "true"));
    await waitFor(() => expect(main.getBoundingClientRect().width).toBe(initialWidth));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(canvasElement.ownerDocument.querySelector(".MuiBackdrop-root")).toBeNull();
    const panelRight = files.getBoundingClientRect().right;
    const mainBounds = main.getBoundingClientRect();
    expect(panelRight).toBeLessThan(mainBounds.right);
    // The uncovered part of the document is still the topmost element, so drops can land there.
    const uncovered = canvasElement.ownerDocument.elementFromPoint(
      (panelRight + mainBounds.right) / 2,
      mainBounds.top + mainBounds.height / 2,
    );
    expect(main.contains(uncovered)).toBe(true);
    await userEvent.click(within(files).getAllByRole("tab")[0]);
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(files).toHaveAttribute("data-open", "false"));
    expect(canvas.getByRole("tab", { name: "Files", exact: true })).toBeVisible();
    expect(main.scrollWidth).toBeLessThanOrEqual(main.clientWidth);
    const content = canvasElement.querySelector("[data-lesson-content]");
    await userEvent.click(content.querySelector("p"));
    await userEvent.keyboard(" Still editable.");
    await waitFor(() => expect(content.textContent).toContain("Still editable."));
    const paper = content.closest(".collaboration-cursors-container");
    expect(getComputedStyle(paper).boxShadow).toContain("inset");
    expect(getComputedStyle(content).boxShadow).toBe("none");
  },
};

export const LessonReadingFlowWorkbook = {
  ...LessonReadingFlow,
  render: () => <Workbook />,
  play: async ({ canvasElement }) => {
    await waitFor(() => {
      const content = canvasElement.querySelector("[data-lesson-content]");
      const paragraph = content?.querySelector(":scope > p");
      const wordCard = content?.querySelector('[data-block-type="word-block"]');
      expect(paragraph).toBeTruthy();
      expect(wordCard).toBeTruthy();
      const paragraphStyle = getComputedStyle(paragraph);
      const cardStyle = getComputedStyle(wordCard);
      const textStart = paragraph.getBoundingClientRect().left +
        parseFloat(paragraphStyle.paddingLeft);
      const cardTextStart = wordCard.getBoundingClientRect().left +
        parseFloat(cardStyle.borderLeftWidth) + parseFloat(cardStyle.paddingLeft);
      expect(Math.abs(textStart - cardTextStart)).toBeLessThanOrEqual(1);
      expect(cardStyle.marginLeft).toBe("0px");
      expect(cardStyle.fontSize).toBe(paragraphStyle.fontSize);
    });
  },
};

/**
 * Test all keyboard shortcuts (17 total)
 *
 * Tests the following shortcuts:
 * - Text Formatting (5): Bold, Italic, Underline, Strikethrough, Clear
 * - Block Types (6): H1, H2, H3, Paragraph, Quote, Code Block
 * - Lists (2): Bullet, Numbered
 * - Alignment (4): Left, Center, Right, Justify
 */
export const KeyboardShortcutsTest = {
  loaders: [
    async () => {
      clearMockData();

      seedMockUnit({
        id: "keyboard-shortcuts-test-id",
        name: "Keyboard Shortcuts Test",
        description: "Testing all keyboard shortcuts",
        data: null,
        _version: 1,
        owner: "mock-user-sub",
      });
    },
  ],
  render: () => <Editor />,
  parameters: {
    unitId: "keyboard-shortcuts-test-id",
    initializeMockData: false,
  },
  play: async ({ canvas, canvasElement }) => {
    // Note: Interactive tests disabled - @storybook/test not installed
    // TODO: Install @storybook/test and re-enable keyboard shortcut tests
    return;

    // Wait for editor to load - get all textboxes and find the contenteditable editor
    const textboxes = await canvas.findAllByRole("textbox");
    const editorContent =
      textboxes.find((el) => el.getAttribute("contenteditable") === "true") ||
      textboxes[0];
    await userEvent.click(editorContent);

    // ========== TEXT FORMATTING SHORTCUTS ==========

    // Test Bold (Cmd+B / Ctrl+B)
    await userEvent.keyboard("Bold text");
    await userEvent.keyboard(
      "{Shift>}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{/Shift}",
    );
    await userEvent.keyboard("{Meta>}b{/Meta}");
    await userEvent.keyboard("{ArrowRight}");
    await userEvent.keyboard("{Enter}");

    // Test Italic (Cmd+I / Ctrl+I)
    await userEvent.keyboard("Italic text");
    await userEvent.keyboard(
      "{Shift>}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{/Shift}",
    );
    await userEvent.keyboard("{Meta>}i{/Meta}");
    await userEvent.keyboard("{ArrowRight}");
    await userEvent.keyboard("{Enter}");

    // Test Underline (Cmd+U / Ctrl+U)
    await userEvent.keyboard("Underline text");
    await userEvent.keyboard(
      "{Shift>}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{/Shift}",
    );
    await userEvent.keyboard("{Meta>}u{/Meta}");
    await userEvent.keyboard("{ArrowRight}");
    await userEvent.keyboard("{Enter}");

    // Test Strikethrough (Cmd+Shift+S / Ctrl+Shift+S)
    await userEvent.keyboard("Strikethrough text");
    await userEvent.keyboard(
      "{Shift>}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{/Shift}",
    );
    await userEvent.keyboard("{Meta>}{Shift>}s{/Shift}{/Meta}");
    await userEvent.keyboard("{ArrowRight}");
    await userEvent.keyboard("{Enter}");

    // Test Clear Formatting (Cmd+Shift+0 / Ctrl+Shift+0)
    await userEvent.keyboard("Text to clear");
    await userEvent.keyboard(
      "{Shift>}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{/Shift}",
    );
    await userEvent.keyboard("{Meta>}b{/Meta}"); // Make it bold first
    await userEvent.keyboard("{Meta>}{Shift>}0{/Shift}{/Meta}"); // Clear formatting
    await userEvent.keyboard("{ArrowRight}");
    await userEvent.keyboard("{Enter}");

    // ========== BLOCK TYPE SHORTCUTS ==========

    // Test Heading 1 (Cmd+Shift+1 / Ctrl+Shift+1)
    await userEvent.keyboard("{Enter}Heading 1");
    await userEvent.keyboard("{Meta>}{Shift>}1{/Shift}{/Meta}");
    await userEvent.keyboard("{Enter}");

    // Test Heading 2 (Cmd+Shift+2 / Ctrl+Shift+2)
    await userEvent.keyboard("Heading 2");
    await userEvent.keyboard("{Meta>}{Shift>}2{/Shift}{/Meta}");
    await userEvent.keyboard("{Enter}");

    // Test Heading 3 (Cmd+Shift+3 / Ctrl+Shift+3)
    await userEvent.keyboard("Heading 3");
    await userEvent.keyboard("{Meta>}{Shift>}3{/Shift}{/Meta}");
    await userEvent.keyboard("{Enter}");

    // Test Quote (Cmd+' / Ctrl+')
    await userEvent.keyboard("This is a quote");
    await userEvent.keyboard("{Meta>}'{/Meta}");
    await userEvent.keyboard("{Enter}");

    // Test Code Block (Cmd+Shift+C / Ctrl+Shift+C)
    await userEvent.keyboard("const code = true;");
    await userEvent.keyboard("{Meta>}{Shift>}c{/Shift}{/Meta}");
    await userEvent.keyboard("{Enter}{Enter}");

    // ========== LIST SHORTCUTS ==========

    // Test Bullet List (Cmd+Shift+8 / Ctrl+Shift+8)
    await userEvent.keyboard("Bullet item");
    await userEvent.keyboard("{Meta>}{Shift>}8{/Shift}{/Meta}");
    await userEvent.keyboard("{Enter}Second bullet{Enter}{Enter}");

    // Test Numbered List (Cmd+Shift+7 / Ctrl+Shift+7)
    await userEvent.keyboard("Numbered item");
    await userEvent.keyboard("{Meta>}{Shift>}7{/Shift}{/Meta}");
    await userEvent.keyboard("{Enter}Second number{Enter}{Enter}");

    // ========== ALIGNMENT SHORTCUTS ==========

    // Test Left Align (Cmd+Shift+L / Ctrl+Shift+L)
    await userEvent.keyboard("Left aligned text");
    await userEvent.keyboard("{Meta>}{Shift>}l{/Shift}{/Meta}");
    await userEvent.keyboard("{Enter}");

    // Test Center Align (Cmd+Shift+E / Ctrl+Shift+E)
    await userEvent.keyboard("Center aligned text");
    await userEvent.keyboard("{Meta>}{Shift>}e{/Shift}{/Meta}");
    await userEvent.keyboard("{Enter}");

    // Test Right Align (Cmd+Shift+R / Ctrl+Shift+R)
    await userEvent.keyboard("Right aligned text");
    await userEvent.keyboard("{Meta>}{Shift>}r{/Shift}{/Meta}");
    await userEvent.keyboard("{Enter}");

    // Test Justify Align (Cmd+Shift+J / Ctrl+Shift+J)
    await userEvent.keyboard(
      "Justified text that should stretch across the full width of the editor",
    );
    await userEvent.keyboard("{Meta>}{Shift>}j{/Shift}{/Meta}");

    // Final verification: scroll to top to see all results
    editorContent.scrollTop = 0;
  },
};

/**
 * Keyboard Shortcuts Demo - Automated Playthrough
 *
 * Comprehensive demonstration of all available keyboard shortcuts.
 * This story uses the keyboard-shortcuts-script to automatically showcase:
 * - Text formatting (Bold, Italic, Underline, Strikethrough)
 * - Block types (Headings, Lists, Quotes, Code)
 * - Alignment (Left, Center, Right, Justify)
 * - Links (Insert/Edit)
 * - Undo/Redo
 * - Indentation (Tab/Shift+Tab)
 * - Markdown shortcuts (#, -, >, etc.)
 * - Selection shortcuts
 * - Clear formatting
 *
 * See docs/KEYBOARD_SHORTCUTS.md for complete reference.
 */
export const KeyboardShortcutsDemo = {
  args: {},
  loaders: [
    async () => {
      clearMockData();

      seedMockUnit({
        id: "keyboard-shortcuts-demo-id",
        name: "Keyboard Shortcuts Demo",
        description: "Demonstrating all keyboard shortcuts",
        data: null,
        _version: 1,
        owner: "mock-user-sub",
      });
    },
  ],
  render: () => <Editor />,
  parameters: {
    unitId: "keyboard-shortcuts-demo-id",
    initializeMockData: false,
    test: {
      timeout: 120000,
    },
    docs: {
      description: {
        story: `
**Automated Keyboard Shortcuts Demonstration**

This story runs through all available keyboard shortcuts automatically. Watch as the editor:

1. **Text Formatting** - Bold, Italic, Underline, Strikethrough
2. **Block Types** - Headings (H1-H3), Lists (Bullet/Numbered), Quotes, Code Blocks
3. **Alignment** - Left, Center, Right, Justify
4. **Links** - Insert and edit links
5. **Undo/Redo** - Revert and restore changes
6. **Indentation** - Tab and Shift+Tab for nesting
7. **Markdown** - Auto-conversion shortcuts
8. **Selection** - Select all and extend selection
9. **Clear Formatting** - Remove all formatting

**Try it yourself:**
- Click "Play" on this story to see the automation
- Then try the shortcuts in the Editor manually
- Reference **[Help → Keyboard Shortcuts](?path=/docs/help-keyboard-shortcuts--docs)** for the complete list
- View the original doc: [KEYBOARD_SHORTCUTS.md](../../../docs/KEYBOARD_SHORTCUTS.md)

**Platform Note:** Shortcuts shown use Mac notation (⌘ = Cmd). On Windows/Linux, use Ctrl instead.
        `.trim(),
      },
    },
  },
  tags: ["!test"], // 120s automation script — too slow/heavy for vitest browser tests
  play: async ({ canvasElement }) => {
    // Import the keyboard shortcuts script
    const { createKeyboardShortcutsPlay } =
      await import("../../../.storybook/code/keyboard-shortcuts-script.ts");

    // Create and execute the play function
    const playFn = createKeyboardShortcutsPlay(["all"]);
    await playFn({ canvasElement });
  },
};

/**
 * Keyboard Shortcuts - Text Formatting Only
 *
 * Focused demo of text formatting shortcuts only.
 */
export const KeyboardShortcutsTextFormatting = {
  args: {},
  loaders: [
    async () => {
      clearMockData();
      seedMockUnit({
        id: "keyboard-shortcuts-text-formatting-id",
        name: "Text Formatting",
        data: null,
        _version: 1,
        owner: "mock-user-sub",
      });
    },
  ],
  render: () => <Editor />,
  parameters: {
    unitId: "keyboard-shortcuts-text-formatting-id",
    initializeMockData: false,
  },
  play: async ({ canvasElement }) => {
    const { createKeyboardShortcutsPlay } =
      await import("../../../.storybook/code/keyboard-shortcuts-script.ts");
    const playFn = createKeyboardShortcutsPlay([
      "textFormatting",
      "clearFormatting",
    ]);
    await playFn({ canvasElement });
  },
};

/**
 * Keyboard Shortcuts - Block Types Only
 *
 * Focused demo of block type shortcuts (headings, lists, quotes, code).
 */
export const KeyboardShortcutsBlockTypes = {
  args: {},
  loaders: [
    async () => {
      clearMockData();
      seedMockUnit({
        id: "keyboard-shortcuts-block-types-id",
        name: "Block Types",
        data: null,
        _version: 1,
        owner: "mock-user-sub",
      });
    },
  ],
  render: () => <Editor />,
  parameters: {
    unitId: "keyboard-shortcuts-block-types-id",
    initializeMockData: false,
  },
  play: async ({ canvasElement }) => {
    const { createKeyboardShortcutsPlay } =
      await import("../../../.storybook/code/keyboard-shortcuts-script.ts");
    const playFn = createKeyboardShortcutsPlay(["blockTypes", "markdown"]);
    await playFn({ canvasElement });
  },
};

/**
 * Keyboard Shortcuts - Alignment Only
 *
 * Focused demo of text alignment shortcuts.
 */
export const KeyboardShortcutsAlignment = {
  args: {},
  loaders: [
    async () => {
      clearMockData();
      seedMockUnit({
        id: "keyboard-shortcuts-alignment-id",
        name: "Alignment Test",
        data: null,
        _version: 1,
        owner: "mock-user-sub",
      });
    },
  ],
  render: () => <Editor />,
  parameters: {
    unitId: "keyboard-shortcuts-alignment-id",
    initializeMockData: false,
  },
  play: async ({ canvasElement }) => {
    const { createKeyboardShortcutsPlay } =
      await import("../../../.storybook/code/keyboard-shortcuts-script.ts");
    const playFn = createKeyboardShortcutsPlay(["alignment"]);
    await playFn({ canvasElement });
  },
};
