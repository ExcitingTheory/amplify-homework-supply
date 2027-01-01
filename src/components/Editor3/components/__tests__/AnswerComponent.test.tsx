/**
 * AnswerComponent Tests
 *
 * Tests the progress tracking, grade data shape, and rendering behavior
 * of the answer verification block. AI verification calls are mocked.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import AnswerComponent from '../AnswerComponent';
import UnitContext from '../../../../context/unitContext';

const mocks = vi.hoisted(() => ({ verify: vi.fn(), recorder: vi.fn(() => vi.fn()) }));

// Mock external dependencies
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, params?: any) => {
    const translations: Record<string, string> = {
      'answerComponent.inputMethods.text': 'Text',
      'answerComponent.inputMethods.audio': 'Audio',
      'answerComponent.inputMethods.writing': 'Writing',
      'answerComponent.noDictionaryAvailable': 'Dictionary not available',
      'answerComponent.audioNotAvailable': 'Audio not available',
      'answerComponent.audioNotAvailableParens': '(no audio)',
      'customAnswerComponent.yourAnswer': 'Your answer',
    };
    return translations[key] || key;
  },
}));

vi.mock('../../../../utils/amplifyClient', () => ({
  getAmplifyClient: () => ({
    queries: {
      verifyDefinition: vi.fn().mockResolvedValue({ data: '{"answer": true, "reason": "Correct"}' }),
      verifyAudioUrl: vi.fn().mockResolvedValue({ data: '{"answer": true}' }),
    },
  }),
}));

vi.mock('../../../../utils/getCachedUrl', () => ({
  default: vi.fn().mockResolvedValue('https://example.com/audio.mp3'),
}));

vi.mock('../../../../hooks/useVerifyContext', () => ({
  useVerifyContext: mocks.verify,
}));

vi.mock('../../../../hooks/useResponseRecorder', () => ({
  useResponseRecorder: mocks.recorder,
}));

vi.mock('next/dynamic', () => ({
  default: () => () => null,
}));

vi.mock('../WorkbookBlockEnhancements', () => ({
  WorkbookBlockEnhancements: ({ children }: any) => <div>{children}</div>,
}));

vi.mock('../AudioAutoSubmitWrapper', () => ({
  default: () => <div data-testid="audio-wrapper" />,
}));

vi.mock('../AudioWaveformPlayer', () => ({
  default: () => <div data-testid="waveform-player" />,
}));

vi.mock('../../RecordingStudio2', () => ({
  RecordingStudio2: () => null,
}));

vi.mock('@lexical/react/LexicalHistoryPlugin', () => ({
  createEmptyHistoryState: () => ({}),
  HistoryPlugin: () => null,
}));

const mockDictionary: Record<string, any> = {
  'word-1': {
    id: 'word-1',
    phrase: 'こんにちは',
    definition: 'Hello',
    audio: [],
    definitionAudio: [],
  },
  'word-2': {
    id: 'word-2',
    phrase: 'ありがとう',
    definition: 'Thank you',
    audio: [],
    definitionAudio: [],
  },
};

function renderAnswerComponent({
  wordIDs = ['word-1', 'word-2'],
  nodeKey = 'answer-1',
  gradeData = {},
  saveGrade = vi.fn(),
  requestDefinition = true,
  allowedInput = ['text'],
  promptMethod = ['text'],
  readOnly = false,
  dictionary = mockDictionary,
}: Partial<{
  wordIDs: string[];
  nodeKey: string;
  gradeData: Record<string, any> | string;
  saveGrade: ReturnType<typeof vi.fn>;
  requestDefinition: boolean;
  allowedInput: string[];
  promptMethod: string[];
  readOnly: boolean;
  dictionary: typeof mockDictionary;
}> = {}) {
  const grade = {
    id: 'grade-1',
    data: gradeData,
  };

  const contextValue = {
    dictionary,
    grade,
    saveGrade,
    workbook: null,
    readOnly,
  };

  return render(
    <UnitContext.Provider value={contextValue as any}>
      <AnswerComponent
        className="test-answer"
        format="default"
        nodeKey={nodeKey}
        wordIDs={wordIDs}
        requestDefinition={requestDefinition}
        customPrompt=""
        allowedInput={allowedInput}
        promptMethod={promptMethod}
      />
    </UnitContext.Provider>
  );
}

describe('AnswerComponent', () => {
  let saveGrade: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    saveGrade = vi.fn();
    mocks.verify.mockClear();
    mocks.recorder.mockClear();
  });

  describe('Display-only review', () => {
    it('shows prompts and saved feedback without mounting the interactive view', () => {
      renderAnswerComponent({
        saveGrade,
        readOnly: true,
        requestDefinition: true,
        gradeData: {
          'answer-1': { feedback: { 0: { answer: true, reason: 'Correct greeting' } } },
        },
      });
      expect(screen.getByText('こんにちは')).toBeDefined();
      expect(screen.getByText('Correct greeting')).toBeDefined();
      expect(screen.queryByText('Hello')).toBeNull();
      expect(screen.queryByRole('textbox')).toBeNull();
      expect(screen.queryByRole('button')).toBeNull();
      expect(mocks.verify).not.toHaveBeenCalled();
      expect(mocks.recorder).not.toHaveBeenCalled();
      expect(saveGrade).not.toHaveBeenCalled();
    });

    it('shows the definition, not the expected word, in translation mode', () => {
      renderAnswerComponent({ saveGrade, readOnly: true, requestDefinition: false });
      expect(screen.getByText('Hello')).toBeDefined();
      expect(screen.queryByText('こんにちは')).toBeNull();
    });

    it('loads the appropriate audio prompt without displaying its transcript', async () => {
      renderAnswerComponent({
        saveGrade,
        readOnly: true,
        wordIDs: ['word-1'],
        requestDefinition: false,
        promptMethod: ['audio'],
        dictionary: { 'word-1': {
          ...mockDictionary['word-1'],
          audio: ['word.mp3'],
          definitionAudio: ['definition.mp3'],
        } },
      });
      expect((await screen.findByLabelText('customAnswerComponent.audioQuestion')).getAttribute('src'))
        .toBe('https://example.com/audio.mp3');
      expect(screen.queryByText('こんにちは')).toBeNull();
      expect(screen.queryByText('Hello')).toBeNull();
      expect(mocks.verify).not.toHaveBeenCalled();
      expect(saveGrade).not.toHaveBeenCalled();
    });

    it('reads serialized feedback from the selected grade', () => {
      renderAnswerComponent({
        saveGrade,
        readOnly: true,
        gradeData: JSON.stringify({ 'answer-1': { feedback: { 0: { reason: 'Saved feedback' } } } }),
      });
      expect(screen.getByText('Saved feedback')).toBeDefined();
      expect(saveGrade).not.toHaveBeenCalled();
    });
  });

  describe('Rendering', () => {
    it('renders the prompt text', () => {
      renderAnswerComponent({ saveGrade });
      expect(screen.getByText('answerComponent.defaultPromptByWord')).toBeDefined();
    });

    it('renders custom prompt when provided', () => {
      render(
        <UnitContext.Provider
          value={{ dictionary: mockDictionary, grade: { id: 'g1', data: {} }, saveGrade, workbook: null } as any}
        >
          <AnswerComponent
            className="test"
            format="default"
            nodeKey="a1"
            wordIDs={['word-1']}
            requestDefinition={false}
            customPrompt="Translate these words"
            allowedInput={['text']}
            promptMethod={['text']}
          />
        </UnitContext.Provider>
      );
      expect(screen.getByText('Translate these words')).toBeDefined();
    });

    it('renders input method chip', () => {
      renderAnswerComponent({ saveGrade });
      expect(screen.getByRole('button', { name: 'Text' })).toBeDefined();
    });

    it('renders progress bar at 0 initially', () => {
      renderAnswerComponent({ saveGrade });
      // LinearProgress should be present
      const progressBar = document.querySelector('[role="progressbar"]');
      expect(progressBar).not.toBeNull();
    });
  });

  describe('Dictionary display', () => {
    it('renders word phrases in requestDefinition mode', () => {
      renderAnswerComponent({ saveGrade, requestDefinition: true });
      // Phrase renders twice (heading + prompt), so use getAllByText
      expect(screen.getAllByText('こんにちは').length).toBeGreaterThan(0);
      expect(screen.getAllByText('ありがとう').length).toBeGreaterThan(0);
    });

    it('shows error when dictionary is not available', () => {
      render(
        <UnitContext.Provider
          value={{ dictionary: null, grade: { id: 'g1', data: {} }, saveGrade, workbook: null } as any}
        >
          <AnswerComponent
            className="test"
            format="default"
            nodeKey="a1"
            wordIDs={['word-1']}
            requestDefinition={true}
            customPrompt=""
            allowedInput={['text']}
            promptMethod={['text']}
          />
        </UnitContext.Provider>
      );
      expect(screen.getByText('Dictionary not available')).toBeDefined();
    });
  });

  describe('Grade data structure', () => {
    it('loads existing grade data for the nodeKey', () => {
      renderAnswerComponent({
        saveGrade,
        gradeData: {
          'answer-1': {
            complete: true,
            accuracy: 100,
            totalWords: 2,
            correctCount: 2,
            answeredCount: 2,
            feedback: { 0: { answer: true }, 1: { answer: true } },
          },
        },
      });
      // Component should render without errors with pre-existing data
      expect(screen.getByText('answerComponent.defaultPromptByWord')).toBeDefined();
    });

    it("shows the attempt's saved verdicts without saving them again", async () => {
      renderAnswerComponent({
        saveGrade,
        gradeData: {
          'answer-1': {
            complete: true,
            feedback: {
              0: { answer: true, reason: 'Right, a greeting' },
              1: { answer: false, reason: 'It means thank you' },
            },
          },
        },
      });
      expect(await screen.findByText('Right, a greeting')).toBeDefined();
      expect(screen.getByText('It means thank you')).toBeDefined();
      expect(saveGrade).not.toHaveBeenCalled();
    });
  });
});
