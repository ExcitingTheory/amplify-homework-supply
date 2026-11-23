/**
 * Mock Word Data for Storybook - Dictionary Editor & Semantic Search
 * 
 * Mock Word records with audio references and embedding metadata.
 */

/**
 * Helper to create a mock Word record.
 */
export const createMockWord = ({
  id,
  phrase,
  pronunciation = '',
  definition,
  audio = [],
  owner = 'mock-user-sub',
  embeddingModel = 'Xenova/all-MiniLM-L6-v2',
  embeddingDimensions = 384,
  createdAt = new Date().toISOString(),
  updatedAt = new Date().toISOString(),
  _version = 1,
  _deleted = false,
  _lastChangedAt = Date.now(),
}) => {
  return {
    id,
    phrase,
    pronunciation,
    definition,
    audio,
    owner,
    embedding: {
      model: embeddingModel,
      dimensions: embeddingDimensions,
      version: Math.floor(Date.parse(updatedAt) / 1000),
      wordCount: `${phrase} ${pronunciation} ${definition}`.trim().split(/\s+/).length,
    },
    createdAt,
    updatedAt,
    _version,
    _deleted,
    _lastChangedAt,
  };
};

// ==================== JAPANESE VOCABULARY ====================

export const MOCK_WORD_JAPANESE_KONNICHIWA = createMockWord({
  id: 'word-jp-1',
  phrase: 'こんにちは',
  pronunciation: 'konnichiwa',
  definition: 'Hello; Good afternoon (greeting)',
  audio: ['file-audio-japanese-1'],
});

export const MOCK_WORD_JAPANESE_SENSEI = createMockWord({
  id: 'word-jp-2',
  phrase: '先生',
  pronunciation: 'sensei',
  definition: 'Teacher; master; doctor',
});

export const MOCK_WORD_JAPANESE_YOUKOSO = createMockWord({
  id: 'word-jp-3',
  phrase: 'ようこそ',
  pronunciation: 'youkoso',
  definition: 'Welcome',
  audio: ['file-audio-japanese-1'],
});

export const MOCK_WORD_JAPANESE_KOURYOKU = createMockWord({
  id: 'word-jp-4',
  phrase: '光合成',
  pronunciation: 'kōgōsei',
  definition: 'Photosynthesis',
});

export const MOCK_WORD_JAPANESE_YOROKOBIBU = createMockWord({
  id: 'word-jp-5',
  phrase: '葉緑体',
  pronunciation: 'yōryokutai',
  definition: 'Chloroplast',
});

// ==================== SPANISH VOCABULARY ====================

export const MOCK_WORD_SPANISH_HABLAR = createMockWord({
  id: 'word-es-1',
  phrase: 'hablar',
  pronunciation: 'a·ˈblar',
  definition: 'To speak; to talk',
  audio: ['file-audio-spanish-1'],
});

export const MOCK_WORD_SPANISH_CAMINAR = createMockWord({
  id: 'word-es-2',
  phrase: 'caminar',
  pronunciation: 'ka·mi·ˈnar',
  definition: 'To walk',
});

export const MOCK_WORD_SPANISH_ESTUDIAR = createMockWord({
  id: 'word-es-3',
  phrase: 'estudiar',
  pronunciation: 'es·tu·ˈdjar',
  definition: 'To study',
  audio: ['file-audio-spanish-1'],
});

export const MOCK_WORD_SPANISH_PRIMAVERA = createMockWord({
  id: 'word-es-4',
  phrase: 'primavera',
  pronunciation: 'pri·ma·ˈve·ra',
  definition: 'Spring (season)',
});

export const MOCK_WORD_SPANISH_VERANO = createMockWord({
  id: 'word-es-5',
  phrase: 'verano',
  pronunciation: 've·ˈra·no',
  definition: 'Summer',
});

// ==================== FRENCH VOCABULARY ====================

export const MOCK_WORD_FRENCH_PRINTEMPS = createMockWord({
  id: 'word-fr-1',
  phrase: 'printemps',
  pronunciation: 'pʁɛ̃tɑ̃',
  definition: 'Spring (season)',
  audio: ['file-audio-french-1'],
});

export const MOCK_WORD_FRENCH_ETE = createMockWord({
  id: 'word-fr-2',
  phrase: 'été',
  pronunciation: 'e.te',
  definition: 'Summer',
});

export const MOCK_WORD_FRENCH_AUTOMNE = createMockWord({
  id: 'word-fr-3',
  phrase: 'automne',
  pronunciation: 'o.tɔn',
  definition: 'Autumn; Fall',
  audio: ['file-audio-french-1'],
});

export const MOCK_WORD_FRENCH_HIVER = createMockWord({
  id: 'word-fr-4',
  phrase: 'hiver',
  pronunciation: 'i.vɛʁ',
  definition: 'Winter',
});

// ==================== BIOLOGY VOCABULARY ====================

export const MOCK_WORD_BIOLOGY_CELL = createMockWord({
  id: 'word-bio-1',
  phrase: 'cell',
  pronunciation: 'sel',
  definition: 'The basic structural and functional unit of all living organisms',
});

export const MOCK_WORD_BIOLOGY_MITOCHONDRIA = createMockWord({
  id: 'word-bio-2',
  phrase: 'mitochondria',
  pronunciation: 'ˌmaɪtəˈkɒndrɪə',
  definition: 'Organelles that generate most of the cell\'s energy (ATP)',
});

export const MOCK_WORD_BIOLOGY_PHOTOSYNTHESIS = createMockWord({
  id: 'word-bio-3',
  phrase: 'photosynthesis',
  pronunciation: 'ˌfoʊtoʊˈsɪnθəsɪs',
  definition: 'Process by which plants convert light energy into chemical energy',
  audio: ['file-audio-listening-1'],
});

export const MOCK_WORD_BIOLOGY_CHLOROPLAST = createMockWord({
  id: 'word-bio-4',
  phrase: 'chloroplast',
  pronunciation: 'ˈklɔːrəˌplæst',
  definition: 'Organelle in plant cells where photosynthesis occurs',
});

export const MOCK_WORD_BIOLOGY_OSMOSIS = createMockWord({
  id: 'word-bio-5',
  phrase: 'osmosis',
  pronunciation: 'ɒzˈmoʊsɪs',
  definition: 'Movement of water molecules through a semipermeable membrane',
});

// ==================== PHILOSOPHY VOCABULARY ====================

export const MOCK_WORD_PHILOSOPHY_ARCHE = createMockWord({
  id: 'word-phil-1',
  phrase: 'arche',
  pronunciation: 'ˈɑːrkeɪ',
  definition: 'The fundamental principle or source of all things (Greek philosophy)',
});

export const MOCK_WORD_PHILOSOPHY_LOGOS = createMockWord({
  id: 'word-phil-2',
  phrase: 'logos',
  pronunciation: 'ˈloʊɡɒs',
  definition: 'Reason, principle, or universal truth (Heraclitus)',
});

export const MOCK_WORD_PHILOSOPHY_NOUS = createMockWord({
  id: 'word-phil-3',
  phrase: 'nous',
  pronunciation: 'naʊs',
  definition: 'Mind or intellect; cosmic intelligence (Anaxagoras)',
});

// ==================== EARTH SCIENCE VOCABULARY ====================

export const MOCK_WORD_SCIENCE_EVAPORATION = createMockWord({
  id: 'word-sci-1',
  phrase: 'evaporation',
  pronunciation: 'ɪˌvæpəˈreɪʃən',
  definition: 'Process of liquid water changing into water vapor',
});

export const MOCK_WORD_SCIENCE_CONDENSATION = createMockWord({
  id: 'word-sci-2',
  phrase: 'condensation',
  pronunciation: 'ˌkɒndɛnˈseɪʃən',
  definition: 'Process of water vapor changing into liquid water',
});

export const MOCK_WORD_SCIENCE_PRECIPITATION = createMockWord({
  id: 'word-sci-3',
  phrase: 'precipitation',
  pronunciation: 'prɪˌsɪpɪˈteɪʃən',
  definition: 'Water falling from clouds as rain, snow, sleet, or hail',
});

// ==================== COLLECTIONS ====================

export const MOCK_WORDS_JAPANESE = [
  MOCK_WORD_JAPANESE_KONNICHIWA,
  MOCK_WORD_JAPANESE_SENSEI,
  MOCK_WORD_JAPANESE_YOUKOSO,
  MOCK_WORD_JAPANESE_KOURYOKU,
  MOCK_WORD_JAPANESE_YOROKOBIBU,
];

export const MOCK_WORDS_SPANISH = [
  MOCK_WORD_SPANISH_HABLAR,
  MOCK_WORD_SPANISH_CAMINAR,
  MOCK_WORD_SPANISH_ESTUDIAR,
  MOCK_WORD_SPANISH_PRIMAVERA,
  MOCK_WORD_SPANISH_VERANO,
];

export const MOCK_WORDS_FRENCH = [
  MOCK_WORD_FRENCH_PRINTEMPS,
  MOCK_WORD_FRENCH_ETE,
  MOCK_WORD_FRENCH_AUTOMNE,
  MOCK_WORD_FRENCH_HIVER,
];

export const MOCK_WORDS_BIOLOGY = [
  MOCK_WORD_BIOLOGY_CELL,
  MOCK_WORD_BIOLOGY_MITOCHONDRIA,
  MOCK_WORD_BIOLOGY_PHOTOSYNTHESIS,
  MOCK_WORD_BIOLOGY_CHLOROPLAST,
  MOCK_WORD_BIOLOGY_OSMOSIS,
];

export const MOCK_WORDS_PHILOSOPHY = [
  MOCK_WORD_PHILOSOPHY_ARCHE,
  MOCK_WORD_PHILOSOPHY_LOGOS,
  MOCK_WORD_PHILOSOPHY_NOUS,
];

export const MOCK_WORDS_SCIENCE = [
  MOCK_WORD_SCIENCE_EVAPORATION,
  MOCK_WORD_SCIENCE_CONDENSATION,
  MOCK_WORD_SCIENCE_PRECIPITATION,
];

export const MOCK_WORDS_ALL = [
  ...MOCK_WORDS_JAPANESE,
  ...MOCK_WORDS_SPANISH,
  ...MOCK_WORDS_FRENCH,
  ...MOCK_WORDS_BIOLOGY,
  ...MOCK_WORDS_PHILOSOPHY,
  ...MOCK_WORDS_SCIENCE,
];

// Helper function to seed words into DataStore mock
export const seedMockWords = (additionalWords = []) => {
  return [...MOCK_WORDS_ALL, ...additionalWords];
};

export default {
  // Individual words by language/subject
  JAPANESE: {
    KONNICHIWA: MOCK_WORD_JAPANESE_KONNICHIWA,
    SENSEI: MOCK_WORD_JAPANESE_SENSEI,
    YOUKOSO: MOCK_WORD_JAPANESE_YOUKOSO,
    KOURYOKU: MOCK_WORD_JAPANESE_KOURYOKU,
    YOROKOBIBU: MOCK_WORD_JAPANESE_YOROKOBIBU,
  },
  SPANISH: {
    HABLAR: MOCK_WORD_SPANISH_HABLAR,
    CAMINAR: MOCK_WORD_SPANISH_CAMINAR,
    ESTUDIAR: MOCK_WORD_SPANISH_ESTUDIAR,
    PRIMAVERA: MOCK_WORD_SPANISH_PRIMAVERA,
    VERANO: MOCK_WORD_SPANISH_VERANO,
  },
  FRENCH: {
    PRINTEMPS: MOCK_WORD_FRENCH_PRINTEMPS,
    ETE: MOCK_WORD_FRENCH_ETE,
    AUTOMNE: MOCK_WORD_FRENCH_AUTOMNE,
    HIVER: MOCK_WORD_FRENCH_HIVER,
  },
  BIOLOGY: {
    CELL: MOCK_WORD_BIOLOGY_CELL,
    MITOCHONDRIA: MOCK_WORD_BIOLOGY_MITOCHONDRIA,
    PHOTOSYNTHESIS: MOCK_WORD_BIOLOGY_PHOTOSYNTHESIS,
    CHLOROPLAST: MOCK_WORD_BIOLOGY_CHLOROPLAST,
    OSMOSIS: MOCK_WORD_BIOLOGY_OSMOSIS,
  },
  PHILOSOPHY: {
    ARCHE: MOCK_WORD_PHILOSOPHY_ARCHE,
    LOGOS: MOCK_WORD_PHILOSOPHY_LOGOS,
    NOUS: MOCK_WORD_PHILOSOPHY_NOUS,
  },
  SCIENCE: {
    EVAPORATION: MOCK_WORD_SCIENCE_EVAPORATION,
    CONDENSATION: MOCK_WORD_SCIENCE_CONDENSATION,
    PRECIPITATION: MOCK_WORD_SCIENCE_PRECIPITATION,
  },
  // Collections
  ALL: MOCK_WORDS_ALL,
  BY_LANGUAGE: {
    JAPANESE: MOCK_WORDS_JAPANESE,
    SPANISH: MOCK_WORDS_SPANISH,
    FRENCH: MOCK_WORDS_FRENCH,
  },
  BY_SUBJECT: {
    BIOLOGY: MOCK_WORDS_BIOLOGY,
    PHILOSOPHY: MOCK_WORDS_PHILOSOPHY,
    SCIENCE: MOCK_WORDS_SCIENCE,
  },
  // Helpers
  seedMockWords,
  createMockWord,
};
