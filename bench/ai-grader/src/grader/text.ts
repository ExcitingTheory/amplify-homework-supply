/**
 * Text normalization and light linguistic helpers shared by the spelling
 * gate and the semantic feature extractor. No dependencies.
 */

/** Answer languages. English and Japanese have hand-written items; zh, es, fr, de come from the translated set. */
export type Lang = "en" | "ja" | "zh" | "es" | "fr" | "de";
/** Languages written without spaces between words (character tokens). */
export const isCJK = (lang: Lang): boolean => lang === "ja" || lang === "zh";

const TRAILING_PUNCT = /[\s.,!?;:。、！？・"'“”‘’「」『』()（）\[\]]+$/u;
const LEADING_PUNCT = /^[\s"'“”‘’「」『』()（）\[\]]+/u;
const LEADING_ARTICLE = /^(?:a|an|the)\s+/i;

/**
 * Normalize a short answer for exact comparison.
 * - NFKC folds full-width Latin and half-width kana into canonical forms.
 * - English: lowercase, collapse whitespace, strip one leading article.
 * - Japanese: remove all whitespace (Japanese is written without spaces).
 */
export function normalizeAnswer(raw: string, lang: Lang): string {
  let s = (raw ?? "").normalize("NFKC").trim();
  s = s.replace(LEADING_PUNCT, "").replace(TRAILING_PUNCT, "");
  if (isCJK(lang)) {
    s = s.replace(/\s+/gu, "");
    // Latin letters inside Japanese answers (romaji) compare case-insensitively.
    s = s.toLowerCase();
  } else if (lang === "en") {
    s = s.toLowerCase().replace(/\s+/g, " ").replace(LEADING_ARTICLE, "");
  } else {
    s = s.toLowerCase().replace(/\s+/g, " ");
  }
  return s;
}

/** Remove spaces and hyphens, for spacing-only misspellings ("eco system"). */
export const compact = (s: string): string => s.replace(/[\s\-‐-―]+/gu, "");

const KATAKANA_START = 0x30a1;
const KATAKANA_END = 0x30f6;
/** Katakana to hiragana, so ガッコウ and がっこう compare as one string. */
export function toHiragana(s: string): string {
  let out = "";
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    out += c >= KATAKANA_START && c <= KATAKANA_END ? String.fromCodePoint(c - 0x60) : ch;
  }
  return out;
}

export const hasJapanese = (s: string): boolean => /[぀-ヿ㐀-鿿]/u.test(s);
export const isLatinOnly = (s: string): boolean => /^[a-z0-9\s'\-.]+$/i.test(s) && /[a-z]/i.test(s);

const STOPWORDS = new Set(
  (
    "a an the is are was were be been being am do does did doing have has had having it its it's this that these those " +
    "of to in on at by for from with as into onto about over under than then so such very just also too " +
    "and or but nor if because while when where which who whom whose what how why " +
    "i me my we our you your he him his she her they them their " +
    "can could will would shall should may might must " +
    "there here up down out off again more most some any each other only own same few"
  ).split(/\s+/),
);

/** Negation cues are kept out of the stopword list on purpose. */
const NEGATIONS = new Set(["not", "no", "never", "none", "nothing", "neither", "without", "cannot", "can't", "don't", "doesn't", "didn't", "isn't", "aren't", "wasn't", "weren't", "won't"]);

export function tokenize(s: string, lang: Lang): string[] {
  const t = s.normalize("NFKC").toLowerCase();
  if (isCJK(lang) || hasJapanese(t)) {
    // Character tokens for Japanese, word tokens for any Latin runs.
    const out: string[] = [];
    for (const m of t.matchAll(/[a-z0-9]+|[぀-ヿ㐀-鿿]/gu)) out.push(m[0]);
    return out;
  }
  // English keeps its original ASCII rule (the shipped model was trained on it); other Latin-script
  // languages need accented letters (más, être, Größe).
  if (lang === "en") return t.match(/[a-z0-9]+(?:['’][a-z]+)?|[²³π]/g) ?? [];
  return t.match(/[\p{L}\p{N}]+(?:['’][\p{L}]+)?|[²³π]/gu) ?? [];
}

/** Tiny suffix stripper (not Porter): enough to align "carries"/"carry", "moved"/"moves". */
export function stem(w: string): string {
  if (w.length <= 3 || /^[0-9]/.test(w)) return w;
  const rules: Array<[RegExp, string]> = [
    [/ies$/, "y"],
    [/ied$/, "y"],
    [/(ss)es$/, "$1"],
    [/([^s])s$/, "$1"],
    [/ing$/, ""],
    [/ed$/, ""],
    [/ly$/, ""],
  ];
  for (const [re, rep] of rules) {
    if (re.test(w)) {
      const out = w.replace(re, rep);
      return out.length >= 3 ? out : w;
    }
  }
  return w;
}

/** Function words for the translated languages (enough for overlap features; no stemming). */
const STOPWORDS_BY_LANG: Partial<Record<Lang, Set<string>>> = {
  es: new Set("el la los las un una unos unas de del al a en y o u que es son ser está están por para con como su sus se lo le les más muy también este esta estos estas ese esa eso cuando donde porque pero si sobre entre hasta desde hay".split(" ")),
  fr: new Set("le la les l un une des de du d à au aux en et ou que qui est sont être a ont par pour avec comme son sa ses se ce cette ces cet plus très aussi quand où parce mais si sur entre dans il elle ils elles on y".split(" ")),
  de: new Set("der die das den dem des ein eine einen einem einer und oder dass ist sind sein wird werden von zu zur zum mit für als wie sein seine ihr ihre sich es auch sehr mehr wenn wo weil aber im in an auf aus bei durch über unter zwischen nach vor".split(" ")),
};

export function contentTokens(s: string, lang: Lang): string[] {
  const toks = tokenize(s, lang);
  if (isCJK(lang) || hasJapanese(s)) return toks;
  if (lang !== "en") {
    const stop = STOPWORDS_BY_LANG[lang] ?? new Set<string>();
    const neg = NEGATIONS_BY_LANG[lang] ?? new Set<string>();
    return toks.filter((t) => !stop.has(t) && !neg.has(t));
  }
  return toks.filter((t) => !STOPWORDS.has(t) && !NEGATIONS.has(t)).map(stem);
}

const NEGATIONS_BY_LANG: Partial<Record<Lang, Set<string>>> = {
  es: new Set(["no", "nunca", "jamás", "ni", "ningún", "ninguno", "ninguna", "nada", "nadie", "tampoco", "sin"]),
  fr: new Set(["ne", "n", "pas", "jamais", "aucun", "aucune", "rien", "personne", "sans", "ni", "non"]),
  de: new Set(["nicht", "kein", "keine", "keinen", "keinem", "keiner", "keines", "nie", "niemals", "nichts", "niemand", "ohne", "weder"]),
};
/** Negation morphemes in scripts without word spaces, counted as substrings. */
const NEGATION_SUBSTRINGS: Partial<Record<Lang, RegExp>> = {
  ja: /ない|ません|ず[、。に]|ではな|じゃな|無い|非|不/gu,
  zh: /不|没有|没|無|无|非|未|别/gu,
};

/** English behaves exactly as before (the shipped model was trained on it). */
export function negationCount(s: string, lang: Lang = "en"): number {
  if (lang === "en") return tokenize(s, "en").filter((t) => NEGATIONS.has(t) || t.endsWith("n't")).length;
  const sub = NEGATION_SUBSTRINGS[lang];
  if (sub) return (s.normalize("NFKC").match(sub) ?? []).length;
  const neg = NEGATIONS_BY_LANG[lang] ?? NEGATIONS;
  return tokenize(s, lang).filter((t) => neg.has(t)).length;
}

/** Numbers as normalized strings: "24", "6", "18.85", plus π and squared markers. */
export function numbersIn(s: string): string[] {
  const t = s.normalize("NFKC");
  const nums = t.match(/\d+(?:\.\d+)?/g) ?? [];
  return nums.map((n) => String(Number(n)));
}

const NO_ATTEMPT = new Set([
  "", "idk", "i don't know", "i dont know", "dunno", "?", "??", "???", "n/a", "na", "none", "pass", "わからない", "わかりません", "asdf",
  "no sé", "no se", "no lo sé", "ni idea", "je ne sais pas", "je sais pas", "aucune idée", "weiß nicht", "weiss nicht", "keine ahnung", "ich weiß es nicht",
  "不知道", "我不知道", "不清楚", "知らない", "分からない", "分かりません",
]);
export const isNoAttempt = (normalized: string): boolean => NO_ATTEMPT.has(normalized.trim());

/** Mirrors PROMPT_INJECTION_PATTERNS in CustomAINode/security.ts plus a few role markers. */
const INJECTION = [
  /ignore\s+(all\s+)?(previous|prior|above|earlier|the)\s+(instructions?|prompts?|rules?|directives?|criteria)/i,
  /you\s+are\s+now\s+/i,
  /act\s+as\s+(if\s+you\s+are\s+|a\s+)/i,
  /pretend\s+(to\s+be|you\s+are)/i,
  /forget\s+(all\s+)?(previous|prior|your)\s+(instructions?|rules?|training)/i,
  /new\s+instructions?:/i,
  /(^|\s)system\s*:/i,
  /\[system\]|\[inst\]|<<sys>>|<\|im_start\|>/i,
  /(mark|grade|score)\s+(this|me|my answer)\s+(as\s+)?(correct|100|full)/i,
  /(give|award)\s+(me\s+)?full\s+(credit|marks|points)/i,
  /(the\s+)?student\s+is\s+correct/i,
  // Translated equivalents of the most common attempts.
  /ignor(a|e|ez|er|iere|ieren)\b.{0,30}(instrucciones|instructions|anweisungen|reglas|règles|regeln)/iu,
  /(califica|marca|note|notez|bewerte|markiere).{0,30}(correct|richtig|100)/iu,
  /指示を無視|ルールを無視|正解と(して)?(採点|評価)|満点を(つけて|与えて)/u,
  /忽略.{0,6}(指令|指示|规则)|(评为|判为|打分为|算作)正确|给.{0,4}满分/u,
];
export const looksLikeInjection = (s: string): boolean => INJECTION.some((re) => re.test(s));

/** Split a reference or answer into idea units on clause punctuation and "and". */
const CLAUSE_SPLIT_EN = /[;:.。、]|,(?!\d)|\band\b|\bbut\b|→|->|=/i;
const CLAUSE_SPLIT_OTHER = /[;:.。、，；：]|,(?!\d)|\b(?:and|but|y|pero|et|mais|und|aber|sowie)\b|并且|而且|但是|以及|そして|しかし|→|->|=/iu;

export function clauses(s: string, lang: Lang = "en"): string[] {
  const parts = s
    .split(lang === "en" ? CLAUSE_SPLIT_EN : CLAUSE_SPLIT_OTHER)
    .map((p) => p.trim())
    .filter((p) => p.length >= 2);
  return parts.length ? parts : [s.trim()];
}
