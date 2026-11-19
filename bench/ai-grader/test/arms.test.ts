import { describe, expect, it } from "vitest";
import { changeNumber, dropPart, flipAntonym, negate, ruleContrasts, swapRoles } from "../src/grader/contrast";
import type { Embedder } from "../src/grader/embedder";
import { extendedFeatureNames, extractExtendedFeatures, nliFrame } from "../src/grader/features-ext";
import { CachedNli, nliLabelIndex, softmaxRow, type NliScorer } from "../src/grader/nli";
import { cleanReferenceSet, conceptRecall, referenceFeatures, softKnn, type ReferenceSet } from "../src/grader/references";

/** Bag-of-words embedder over a fixed vocabulary: deterministic, no model download. */
const VOCAB = ["glucose", "sugar", "oxygen", "carbon", "water", "light", "plants", "not", "protein", "heat", "cold"];
const fakeEmbedder: Embedder = {
  id: "fake",
  async embed(texts) {
    return texts.map((t) => {
      const v = new Float32Array(VOCAB.length + 1);
      const low = t.toLowerCase();
      VOCAB.forEach((w, i) => (v[i] = low.includes(w) ? 1 : 0));
      v[VOCAB.length] = 0.1;
      const n = Math.hypot(...v);
      return v.map((x) => x / n);
    });
  },
};
/** Entails when every word of the hypothesis answer appears in the premise; contradicts on "not". */
const fakeNli: NliScorer = {
  id: "fake-nli",
  async score(pairs) {
    return pairs.map(([p, h]) => {
      const pw = new Set(p.toLowerCase().match(/[a-z]+/g) ?? []);
      const hw = (h.toLowerCase().match(/[a-z]+/g) ?? []).filter((w) => w.length > 3);
      const contra = pw.has("not") !== new Set(hw).has("not");
      const ent = !contra && hw.every((w) => pw.has(w)) ? 0.9 : 0.05;
      return { entailment: ent, contradiction: contra ? 0.9 : 0.05, neutral: 1 - ent - (contra ? 0.9 : 0.05) };
    });
  },
};

describe("contrast rules", () => {
  it("negates with an auxiliary or a fallback", () => {
    expect(negate("Mitochondria are the powerhouse of the cell.")).toBe("Mitochondria are not the powerhouse of the cell.");
    expect(negate("Plants can make food.")).toBe("Plants cannot make food.");
    expect(negate("A protein that speeds up reactions.")).toBe("It is not a protein that speeds up reactions.");
  });
  it("swaps from/to phrases and connector neighbours", () => {
    expect(swapRoles("Water moves from an area of lower concentration to an area of higher concentration.")).toBe(
      "Water moves from an area of higher concentration to an area of lower concentration.",
    );
    expect(swapRoles("Plants turn carbon dioxide and water into sugar.")).toBe("Plants turn carbon dioxide and sugar into water.");
    expect(swapRoles("Glucose and oxygen.")).toBeNull();
  });
  it("flips antonyms, changes numbers, drops a listed part", () => {
    expect(flipAntonym("Heat makes particles move faster.")).toBe("Heat makes particles move slower.");
    expect(flipAntonym("Higher pressure.")).toBe("Lower pressure.");
    expect(changeNumber("A triangle has 3 sides.")).toBe("A triangle has 4 sides.");
    expect(changeNumber("Water boils at 100 degrees.")).toBe("Water boils at 200 degrees.");
    expect(dropPart("Glucose (sugar) and oxygen.")).toBe("Glucose (sugar).");
    expect(dropPart("Evaporation, condensation, and precipitation.")).toBe("Evaporation, condensation.");
    expect(dropPart("Photosynthesis.")).toBeNull();
  });
  it("labels: negation/swap/number/copy incorrect, dropped part partial; Japanese gets none", () => {
    const ex = ruleContrasts("Glucose (sugar) and oxygen.", "What are the two products?", "en");
    expect(ex.find((e) => e.kind === "drop_part")?.label).toBe("partial");
    expect(ex.filter((e) => e.kind !== "drop_part").every((e) => e.label === "incorrect")).toBe(true);
    expect(ruleContrasts("水が蒸発する", "水の循環", "ja")).toEqual([]);
  });
});

describe("NLI helpers", () => {
  it("maps label names and normalizes logits", () => {
    expect(nliLabelIndex({ "0": "contradiction", "1": "entailment", "2": "neutral" })).toEqual({ entailment: 1, neutral: 2, contradiction: 0 });
    expect(nliLabelIndex({ "0": "entailment", "1": "not_entailment" })).toEqual({ entailment: 0, neutral: 1, contradiction: -1 });
    const p = softmaxRow([0, 1, 2, 9, 9, 9], 0, 3);
    expect(p.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 10);
    expect(p[2]).toBeGreaterThan(p[1]);
  });
  it("caches pairs and only scores new ones", async () => {
    let calls = 0;
    const inner: NliScorer = { id: "x", score: async (pairs) => ((calls += pairs.length), pairs.map(() => ({ entailment: 1, neutral: 0, contradiction: 0 }))) };
    const c = new CachedNli(inner);
    await c.score([["a", "b"], ["a", "b"], ["c", "d"]]);
    await c.score([["a", "b"], ["e", "f"]]);
    expect(calls).toBe(3);
  });
  it("frames answers in their question", () => {
    expect(nliFrame("definition", "osmosis", "water moving")).toBe("osmosis: water moving");
    expect(nliFrame("short_answer", "What do plants make?", "")).toBe("What do plants make? (no answer)");
  });
});

describe("reference set features", () => {
  const set: ReferenceSet = {
    version: 1,
    paraphrases: ["sugar and oxygen", "glucose plus oxygen gas"],
    partials: ["sugar"],
    wrongs: ["carbon dioxide and water", "not oxygen"],
    concepts: [
      { concept: "glucose", synonyms: ["sugar"] },
      { concept: "oxygen", synonyms: ["O2"] },
    ],
  };
  it("concept recall and soft kNN", () => {
    expect(conceptRecall("plants make sugar and O2", set.concepts, "en")).toBe(1);
    expect(conceptRecall("plants make sugar", set.concepts, "en")).toBe(0.5);
    expect(softKnn([{ sim: 0.9, credit: 1 }, { sim: 0.1, credit: 0 }])).toBeGreaterThan(0.99);
  });
  it("close to the right set scores above close to the wrong set", async () => {
    const right = await referenceFeatures({ student: "sugar and oxygen", reference: "Glucose and oxygen.", lang: "en", set }, fakeEmbedder);
    const wrong = await referenceFeatures({ student: "carbon dioxide and water", reference: "Glucose and oxygen.", lang: "en", set }, fakeEmbedder);
    expect(right[3]).toBeGreaterThan(0); // margin correct - wrong
    expect(wrong[3]).toBeLessThan(0);
    expect(right[4]).toBeGreaterThan(wrong[4]); // kNN credit
  });
  it("leave-one-out drops the exact text from its own reference features", async () => {
    const withSelf = await referenceFeatures({ student: "sugar and oxygen", reference: "Glucose and oxygen.", lang: "en", set }, fakeEmbedder);
    const loo = await referenceFeatures({ student: "sugar and oxygen", reference: "Glucose and oxygen.", lang: "en", set, exclude: "sugar and oxygen" }, fakeEmbedder);
    expect(withSelf[0]).toBeCloseTo(1, 5);
    expect(loo[0]).toBeLessThan(withSelf[0]);
  });
  it("cleans LLM output: trims, dedupes, drops copies of the reference", () => {
    const c = cleanReferenceSet({ paraphrases: [" Glucose and oxygen. ", "sugar + O2", "sugar + o2", ""], partials: "nope", wrongs: ["CO2"], concepts: [{ concept: "glucose", synonyms: ["sugar", 3] }, { concept: "" }] }, "Glucose and oxygen.");
    expect(c.paraphrases).toEqual(["sugar + O2"]);
    expect(c.partials).toEqual([]);
    expect(c.concepts).toEqual([{ concept: "glucose", synonyms: ["sugar", "3"] }]);
  });
});

describe("extended feature vector", () => {
  const input = { type: "short_answer" as const, lang: "en" as const, student: "Plants do not make oxygen.", reference: "Glucose and oxygen.", prompt: "What do plants make?" };
  it("length matches the declared names for every combination", async () => {
    const set: ReferenceSet = { version: 1, paraphrases: ["sugar and oxygen"], partials: ["sugar"], wrongs: ["water"], concepts: [{ concept: "oxygen", synonyms: [] }] };
    for (const [nli, ref] of [[false, false], [true, false], [false, true], [true, true]] as const) {
      const v = await extractExtendedFeatures(input, fakeEmbedder, { nli: nli ? fakeNli : undefined, referenceSet: ref ? set : undefined });
      expect(v.length).toBe(extendedFeatureNames({ nli, referenceSet: ref }).length);
      expect(v.every(Number.isFinite)).toBe(true);
    }
  });
  it("NLI features see the negation that cosine misses", async () => {
    const names = extendedFeatureNames({ nli: true, referenceSet: false });
    const neg = await extractExtendedFeatures(input, fakeEmbedder, { nli: fakeNli });
    const pos = await extractExtendedFeatures({ ...input, student: "Plants make glucose and oxygen." }, fakeEmbedder, { nli: fakeNli });
    const at = (v: number[], n: string) => v[names.indexOf(n)];
    expect(at(neg, "nli_contra_sr")).toBeGreaterThan(at(pos, "nli_contra_sr"));
    expect(at(pos, "nli_s_entails_r")).toBeGreaterThan(at(neg, "nli_s_entails_r"));
  });
});
