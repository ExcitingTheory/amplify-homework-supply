# Homework Supply AI grader: decision model vs OpenAI and Claude

Nov 15, 2026 · Colin

## Summary

Measured on the 925-item ground-truth set, today's OpenAI and Claude models grade open-ended answers far better than GPT-4o, the model in production now. GPT-6 Luna and Claude Haiku 5.5 tie at about 93%, and Luna costs half as much. GPT-6.1 Sol and Claude Sonnet 5.5 tie at about 95%, and Sol costs half as much. The same ranking holds on the same answers translated into Japanese, Chinese, Spanish, French and German. The decision model still ties every LLM on word recall, which costs nothing and works offline. With EmbeddingGemma, entailment features and a Claude-written answer key, it reaches 87.7% on open-ended answers, and 84.4% on the translated set once it trains on translated examples, also offline. All results are out-of-fold.

| Exercise | Items | Decision model, shipped | Decision + EmbeddingGemma + entailment + Claude answer key | GPT-4o | GPT-6 Luna (low effort) | Claude Haiku 5.5 | GPT-6.1 Sol (low effort) | Claude Sonnet 5.5 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Word recall | 559 | 99.6% | (same gate) | 99.6% | **100%** | **100%** | **100%** | 99.8% |
| Definition | 150 | 65.3% | 89.3% | 76.0% | 88.7% | 88.7% | 91.3% | **93.3%** |
| Short answer | 144 | 72.2% | 88.2% | 84.0% | 94.4% | 93.8% | 95.1% | **96.5%** |
| Criteria-graded | 72 | 61.1% | 83.3% | 95.8% | **100%** | **100%** | **100%** | **100%** |
| All open-ended (95% CI) | 366 | 67.2% (62.3 to 71.4) | 87.7% (83.9 to 91.4) | 83.1% (79.5 to 86.7) | 93.2% (90.7 to 95.7) | 92.9% (90.4 to 95.1) | 94.5% (92.3 to 96.8) | **95.9%** (94.0 to 97.6) |
| Open-ended false passes | 366 | 17.1% | 5.6% | **0%** | **0%** | **0%** | **0%** | **0%** |
| Translated open-ended, 5 languages | 1,675 | n/a | 84.4% (trained with translated examples) | 81.0% | 90.1% | 89.7% | **93.3%** | 92.8% |
| Cost per 1,000 answers | | $0.0004 | $0.04, plus $0.007 per question for the key | $1.19 | $0.07 | $0.14 | $1.10 | $2.23 |

- **Word recall:** the decision gate ties every LLM (557 to 559 of 559), runs offline, and costs nothing. Today's production prompt gets 53.8%, because of the swapped-argument bug.
- **Current OpenAI models:** GPT-6 Luna at low reasoning effort scores 93.2% on open-ended answers, a statistical tie with Claude Haiku 5.5 (9 vs 8 discordant answers, p = 1.0), for $0.07 per 1,000 answers against Haiku's $0.14. GPT-6.1 Sol at low effort scores 94.5%, a tie with Claude Sonnet 5.5 (3 vs 8, p = 0.23), for $1.10 against $2.23. Both are perfect on criteria-graded blocks, never pass a wrong answer, and told all 220 misspellers it was spelling. They cost less than Claude because the same prompt counts about 320 input tokens against Claude's 710.
- **Other languages:** translated into five languages (1,675 answers), every LLM grader loses 1.6 to 3.2 points against the same answers in English, and Japanese and Chinese are usually the hardest. GPT-6.1 Sol leads at 93.3%, ahead of Claude Sonnet on Japanese and Chinese (17 vs 6, p = 0.035). GPT-6 Luna at low effort (90.1%) ties Claude Haiku (89.7%) in every language. With no reasoning at all, Luna falls behind Haiku on Japanese and Chinese, so low effort is the setting to use.
- **Offline decision model in other languages:** trained on English labels only, it scores about 80% on the translated set, the same as GPT-4o. Training it on translated examples is what helps: 84.4% (+4.3 points, p < 0.001), ahead of GPT-4o (234 vs 177, p = 0.006). A multilingual entailment model helps Japanese and Chinese only when training is English-only, and makes no difference once translated examples are in.
- **Claude-written answer keys beat GPT-4o's:** 85.2% vs 83.9% with entailment and MiniLM, and 80.6% vs 74.9% without entailment.
- **Small local LLMs now work:** Gemma 4 E4B grades open-ended answers at 90.2% with no training and no answer key. With the Claude key and the rules placed first in the prompt it scores 91.5% (91.8% calibrated), ahead of the offline decision model (87.7%; 33 vs 18 discordant, p = 0.049, calibrated) and tied with GPT-6 Luna (93.2%). Qwen3.5 4B reaches 91.0% once calibrated. The price is size and speed: 5.6 GB and 3.1 GB downloads, and 1 to 3 seconds per answer on a laptop CPU even with prefix caching, against under a second for the decision model.
- **Pass/fail with feedback:** counting "partial" as a pass in GPT-6 Luna's 3-way grades gives 99.2% pass/fail accuracy with no wrong passes. Its feedback names the real gap on every partial answer but invents a problem on 15.2% of correct ones. An offline missing-idea detector (word recall, spaCy syntax, embeddings, entailment; AUC 0.914) cuts that to 6.8% as a veto. A prompt built to favor correct answers did worse: 97.0%, with invented problems on 43% of correct answers.
- **What did not help:**
  - More reasoning: GPT-6.1 Sol at medium effort scores 94.8%, no better than low.
  - EmbeddingGemma 2: no better than the 300M model here, and it needs transformers.js 4.
  - mDeBERTa, the larger multilingual entailment model: no net gain at 9 times the time per answer.
  - Small local LLMs under 2B: Qwen3 0.6B and 1.7B did no better than always answering "incorrect".
  - WebGPU through onnxruntime-node on the test Mac (Intel, Radeon Pro 5500M): Qwen3.5 and Gemma both returned invalid scores, and Qwen took 4 times as long per answer as the CPU. The same fp16 weights are fine on the CPU, so the fault is the GPU provider on this Mac.
  - An answer key for Qwen3.5: 90.4% calibrated with the key, 91.0% without.
- **Caveats that matter most:**
  - The ground truth was written with Claude's help in the session that built this benchmark, so Claude graders and Claude-written keys may partly share the labeler's judgment. OpenAI's current models, which had no hand in the labels, agree with them as often as Claude does. That suggests GPT-4o's lower score comes mostly from the older model, not from labeler bias, but the instructor-labeled confirmation set is still needed.
  - The best decision arm was picked from 22 variants on the same 366 answers.
  - The translated set is machine translation of English answers. It tests graders on other languages, not on real learners writing in a language they are still learning.

**Recommendation:**
- **Word recall:** switch to the decision gate now.
- **Online open-ended grading:** move to GPT-6 Luna at low reasoning effort with the fixed prompt. It ties Claude Haiku in English and in all five languages at half the cost, and it runs on the OpenAI account and Lambda the app already uses. That replaces gpt-4o-mini and the retired gpt-3.5-turbo.
- **Second opinion on disputed or instructor-flagged grades:** GPT-6.1 Sol at low effort, which ties Claude Sonnet at half its price. Claude Haiku is an equal-quality fallback if OpenAI is unavailable.
- **Offline and search:** move both to EmbeddingGemma 300M. Grade offline with the decision model (entailment + Claude answer key), trained with translated examples for non-English courses, then re-grade with Luna when the student reconnects.
- **Offline on capable machines** (a desktop app, a teacher's laptop, a school server): Gemma 4 E4B with the rules-first prompt and the Claude key is about 4 points more accurate than the decision model. Its 5.6 GB download rules it out for student Chromebooks for now.
- **If grades go pass/fail:** keep the 3-way prompt, count "partial" as a pass, show the feedback for partial answers, and filter it with the missing-idea veto. Don't switch to a "favor correct" prompt.
- **Answer keys:** generate them with Claude Sonnet 5.5 when an instructor saves a question. GPT-6.1 Sol keys were not tested.
- **Before relying on these numbers:** confirm them on instructor-labeled real answers, including answers from Japanese learners.

## Today's LLM grading and the bugs found

Yes, the word prompt has a bug: today nothing forces the exact vocabulary word, and there is no way to tell a student they misspelled it. Audited at commit af91325.

| Exercise | Call site | Model | What the LLM is asked |
| --- | --- | --- | --- |
| Word recall | `AnswerComponent.jsx` (ByDefinitionWordList) to `gradeDefinition` | gpt-4o-mini | "Grade this definition", with arguments swapped (below) |
| Definition | `AnswerComponent.jsx` to `gradeDefinition` | gpt-4o-mini | Free-form true/false + 0-100 |
| Short answer | `CustomAnswerComponent.jsx` to `verifyShortAnswer` Lambda | gpt-3.5-turbo (requested by the component; retired, see below) | Free-text JSON `{correct, score, feedback}` |
| Criteria-graded | `CustomAIComponent.tsx` to `/api/grade-ai` | gpt-4o-mini (gpt-4o for images) | Instructor criteria only; the expected answer is never sent |
| Offline, any type | `AIRouter` to `gradeAnswerHeuristic` | none | Keyword and character overlap, pass at 70 |

**Bugs, most serious first**

1. **Word recall grades the wrong thing.** The call is `gradeDefinition({ word: text, definition: dictionary.definition, expectedDefinition: dictionary.phrase })`. GPT sees the student's typed word as the `Word`, the textbook definition as the "Student's answer", and the vocabulary word as the "Expected definition". It is judging whether the definition fits whatever the student typed, so a synonym such as "catalyst" for *enzyme* fits. Nothing in the prompt mentions spelling. **Measured:** 53.8% on word recall, 23.6% of wrong words passed, and only 117 of 220 misspellers told it was spelling.
2. **CustomAnswer audio is never transcribed.** The audio path sends the uploaded file's S3 path as `answer` to `verifyShortAnswer`, so the model grades a file path.
3. **CustomAnswer results do not reach the UI.** The Lambda prompt returns `{correct, score, feedback}`, but the component reads `{answer, reason}`. The Storybook mock returns `{answer, reason}`, which hides the mismatch. Completion also saves `accuracy: 1.0` whatever the student answered.
4. **The Custom AI drawing path leaks the key.** It sends `question.answer` (the answer key) as the student's own "description of their submission".
5. **The Custom AI text path grades without the reference answer.** The question bank has one, but only the criteria are sent.
6. **The short-answer model is retired.** Every `gpt-3.5-turbo` request in the benchmark failed and was retried on gpt-4o-mini. Production makes the same request, so short-answer grading is likely failing today.

A hotfix for bugs 1 and 3 is in `patches-proposed/hotfix-word-recall-and-custom-answer.patch`. Only an exact match earns points (decided in code), and gpt-4o-mini only labels the miss as misspelled or a different word, and explains. It applies cleanly but is not applied: production changes need your sign-off under `AGENTS.md`.

## Design of the decision grader

One TypeScript module (`bench/ai-grader/src/grader`) grades every text exercise in the browser or in Lambda with the same code. It returns the shape the UI already reads (`answer`, `reason`, `score`) plus a verdict, a confidence, and a review flag.

**Points are decided in code; the LLM only explains wrong answers.** The same module runs in the browser (offline) and in Lambda.

```mermaid
flowchart LR
  A["Student answer<br/>text, any exercise"] --> B["Spelling gate<br/>word recall"]
  A --> C["LightGBM model<br/>open-ended answers"]
  Q["Question saved<br/>one GPT-4o call"] --> K["Answer key<br/>paraphrases, wrong answers, concepts"]
  K --> C
  N["NLI cross-encoder<br/>entailment, contradiction"] --> C
  B --> D["Verdict + score<br/>with confidence"]
  C --> D
  D --> E["Template feedback<br/>always, works offline"]
  D --> F["Low confidence<br/>GPT-4o grades it, or instructor flag"]
  D --> G["LLM explanation<br/>online, if not correct<br/>cannot change the grade"]
  G -- disagrees --> F
```

**Word recall: a spelling gate.** An ordered list of cheap rules, each one explainable:

1. Normalize: Unicode NFKC, case, surrounding punctuation, extra spaces, one leading a/an/the.
2. Exact match to the word or an instructor-accepted alternate (plural, kana reading): **correct**.
3. No attempt, romaji for a Japanese word, or another word from the same unit (びよういん for 病院): **incorrect**, with a specific message.
4. Same letters, different spacing ("eco system"): **misspelled**.
5. A real English word that is not the target ("similar" for *simile*, "erode" for *erosion*), checked against the SCOWL size-60 word list (77k words, 205 KB gzipped): **incorrect**.
6. Edit distance (Damerau-Levenshtein) within a length-based limit: **misspelled**. Fit on training folds: 1 edit up to 3 letters, 2 up to 8, 3 beyond. Jaro-Winkler at 0.88 gives a second chance. A phonetic key is built in, but threshold fitting switched it off. Ablations show neither adds accuracy on this set.
7. Anything else: **incorrect**. If MiniLM says it is close in meaning, the feedback calls it related but not the vocabulary word.

Misspelled answers score 0, and the student is told the correct spelling.

**Definitions, short answers, criteria blocks: features plus a gradient-boosted tree.** The shipped model uses 27 features per answer, compared with the reference answer:

- MiniLM cosine similarity to the reference, the question, and the criteria, plus clause-by-clause coverage of the reference's ideas
- Jaccard token overlap with words from the question removed ("question demoting"), reference recall with typo-tolerant matching, character trigram Jaccard, Levenshtein similarity, Jaro-Winkler
- Length, negation mismatch, numbers recalled or added, copying the question, prompt injection, no attempt, exercise type

The recommended version adds 18 more (code in `src/grader/nli.ts`, `references.ts`, `features-ext.ts`):

- **Entailment (8):** `Xenova/nli-deberta-v3-xsmall` (87 MB quantized, transformers.js) scores the answer and the reference in both directions: does the answer imply the reference, does the reference imply the answer, contradiction either way, and how well the answer implies each clause of the reference. Both texts are framed with the question, so short fragments read as claims.
- **Question-time answer key (6 + 4):** when the instructor saves a question, one GPT-4o call writes 5 correct paraphrases, 3 partial answers, 6 plausible wrong answers (misconceptions, a negation, a swapped pair, a wrong number) and the key concepts with accepted wordings. It sees the question, reference and criteria, never student work. Features: closeness to the correct, partial and wrong examples, a soft nearest-neighbour credit, concept coverage, and entailment against each example.

A LightGBM classifier (300 trees, 8 leaves, settings fixed before any run) predicts correct, partial, or incorrect. It exports to JSON (1.3 MB, 150 KB gzipped for the shipped model), read by a 60-line TypeScript evaluator. TypeScript and Python predictions match to 1e-16.

**Confidence and instructor flags.** Each result carries a confidence: the top class probability for the tree, and a fixed per-rule value for the spelling gate. Below the threshold, `needsReview` is set and stored in `Grade.data[nodeKey].review`, so no schema change is needed. Prompt-injection attempts are always flagged. In the cascade, the same flag sends the answer to GPT-4o instead of (or before) the instructor.

**Explanations for wrong answers.** A template explanation is always produced, so offline students still get feedback. Online, any non-correct verdict triggers one LLM call that explains the decision. The LLM cannot change the grade, but it returns `agreesWithDecision`. Disagreement also flags the answer for the instructor, which gives a second opinion at no extra cost.

**Where it runs.**

- **Browser:** reuses the MiniLM q8 model the app already ships for offline search (`LocalEmbeddingModel.ts`). The shipped model adds the 150 KB tree and the 205 KB word list; the entailment version adds the 87 MB NLI model. The recommended version swaps MiniLM for EmbeddingGemma 300M (q4, 197 MB), which also serves multilingual search.
- **Lambda:** follows the existing embeddings Lambda (Node 20, 1024 MB, onnxruntime-node).
- **Latency on one CPU thread:** under 0.1 ms on average for word recall and about 3 ms for open-ended answers (p95 about 7 ms) for the shipped model. Entailment adds 163 ms per answer (4 pairs), or 700 ms with the answer key (19 pairs), measured on one thread of an Intel i9-9880H laptop.
- **Reference answers and the answer key:** their embeddings should be computed when the instructor saves the question, so each request embeds only the student's text.

Sketches of both are in `deploy/`.

## Experiment design

The test compares graders on 925 labeled text answers (131 words and questions), with every result scored out-of-fold so no grader is judged on data it was tuned on. As briefed, inputs are text: transcription and image recognition are assumed to have worked.

**Ground-truth dataset** (`data/ground-truth.jsonl`, built from `data/source/` by a seeded script)

| Exercise | Items | Correct | Partial | Misspelled | Incorrect | Content |
| --- | --- | --- | --- | --- | --- | --- |
| Word recall, English | 452 | 103 | | 196 | 153 | 50 words across life science, earth science, civics, geometry, literary terms |
| Word recall, Japanese | 107 | 45 | | 24 | 38 | 15 Japanese 1 words, including 病院 / 美容院 as a deliberate confusable pair |
| Definition | 150 | 60 | 30 | | 60 | 30 words: 25 English terms, 5 Japanese words glossed in English |
| Short answer | 144 | 48 | 26 | | 70 | 24 questions, 6 answers each |
| Criteria-graded | 72 | 24 | 23 | | 25 | 12 questions with instructor criteria and a question-bank answer |

- **Generated by script:** exact answers, formatting variants ("  MITOCHONDRIA ", "the enzyme"), accepted alternates and kana readings, 100 one-keystroke typos, and another word from the same unit.
- **Written by hand:** phonetic misspellings ("fotosynthesis", "がこう"), wrong words (synonyms, related terms, other forms of the word, romaji), and every open-ended answer. Each hand item has a one-line rationale.
- **Hard slices:** 30 adversarial answers (negations, swapped facts, keyword stuffing, prompt injection, copying the question, off-topic, no attempt).

**Label policy** (`data/LABEL_POLICY.md`, written before any model ran). Word recall: correct only for the exact word or an accepted alternate; misspelled when the target is recognizable but wrong (0 points, student told); everything else incorrect. Open-ended: correct, partial (some key idea, nothing contradictory), or incorrect. For the app's pass/fail contract, only correct passes.

**Arms**

| Arm | What it is | Status |
| --- | --- | --- |
| Decision model | Spelling gate + LightGBM, as designed above | Run |
| Exact match | Normalized exact string match, word recall only | Run |
| Offline heuristic | Verbatim copy of today's `gradeAnswerHeuristic` | Run |
| MiniLM cosine | Two similarity thresholds fit on training folds | Run |
| Logistic regression | Same 27 features, linear model | Run |
| Ablations | Spelling gate without the real-word check, phonetic key, Jaro-Winkler, or tuning | Run |
| LLM, current | Production prompts and models replayed exactly, bugs included | Run (925 calls) |
| LLM, fixed (GPT-4o) | Correct argument mapping and the label policy written into the prompt; the fair best-LLM comparison | Run (925 calls) |
| Decision + explanation | GPT-4o explanation call for every non-correct decision | Run (634 calls) |
| Experimental (18 arms) | Entailment, multilingual embedder, answer key, contrast rows, small local LLMs, cascade | Run (see Experimental arms) |

**Protocol.** Grouped 5-fold cross-validation: all answers to one word or question stay in one fold. Spelling thresholds, cosine cutoffs, and model weights are fit on the four training folds and scored on the fifth. The review threshold comes from a further inner cross-validation inside the training folds. LightGBM settings were fixed before the first run and never tuned. Experimental arms use the same folds, settings and threshold rule (`scripts/train_arm.py`); with the shipped features it reproduces the shipped predictions exactly.

**Metrics.** You asked for cosine similarity, Jaro-Winkler, Levenshtein, and Jaccard. I used them in two places:

- **Inside the decision model, as signals:** all four are features or spelling rules.
- **To score the arms:** verdict agreement for every arm (accuracy, macro-F1, Cohen's kappa, per-class and macro Jaccard index, pass/fail accuracy, false-pass rate, score error). For arms that return text, feedback is compared with the reference rationale by MiniLM cosine, Jaro-Winkler, normalized Levenshtein similarity, and token Jaccard, on items that are not correct.

Confidence intervals use a cluster bootstrap over words and questions (1,000 resamples). Paired arms are compared with an exact McNemar test.

## Results

The spelling gate ties GPT-4o and Claude on word recall. On open-ended answers, the shipped decision model scores 67.2% against GPT-4o's 83.1% (Claude: next section but one). That is the same as a plain logistic regression, and well above today's offline heuristic (51.9%).

**Accuracy by arm** (out-of-fold; word recall is 3-way with misspelled, open-ended is 3-way with partial)

| Arm | Word recall | Definition | Short answer | Criteria-graded | Open-ended pass/fail | Open-ended false passes |
| --- | --- | --- | --- | --- | --- | --- |
| Decision model | **99.6%** | 65.3% | 72.2% | 61.1% | 80.3% | 17.1% |
| GPT-4o, fixed prompt | **99.6%** | 76.0% | 84.0% | 95.8% | 86.9% | **0.0%** |
| Claude Haiku 5.5, same prompt | **100%** | 88.7% | 93.8% | **100%** | 94.5% | **0.0%** |
| Claude Sonnet 5.5, same prompt | 99.8% | **93.3%** | **96.5%** | **100%** | **97.5%** | **0.0%** |
| Today's production prompts | 53.8% | 78.7% | 77.8% | 65.3% | 95.4% | 3.8% |
| Logistic regression, same features | | 70.7% | 69.4% | 65.3% | 82.2% | 15.4% |
| MiniLM cosine thresholds | | 56.7% | 62.5% | 48.6% | 75.1% | 21.4% |
| Today's offline heuristic | 52.2% | 54.7% | 53.5% | 43.1% | 73.2% | 3.0% |
| Exact match | 60.6% | | | | | |

- **Decision vs GPT-4o (exact McNemar, paired):** a tie on word recall (1 item each way, p = 1). GPT-4o is better on open-ended answers overall (94 vs 36 items, p < 0.001), on short answers (p = 0.01) and on criteria-graded answers (27 vs 2, p < 0.001); on definitions the difference is borderline (p = 0.05).
- **Today's production prompts** score 62.5% across all 925 answers (GPT-4o fixed: 93.1%, decision: 86.8%). Their high open-ended pass/fail accuracy comes from passing almost everything partly right: they have no partial verdict, so 3-way accuracy is low.
- **Decision vs other baselines:** it beats the offline heuristic and cosine thresholds on open-ended answers (both p < 0.001), and is indistinguishable from logistic regression (p = 0.48), so the tree was not what limited accuracy. The features were.
- **Word recall vs exact match:** both give the right points on all 559 items, because misspellings score 0 either way. The difference is feedback: the gate tells 219 of 220 misspellers it was spelling (GPT-4o 220, today's prompt 117, exact match and the heuristic none).
- **The two word-recall errors:** "mama" for *magma* (a one-keystroke typo that is a real word, so the gate called it a different word; it was flagged) and 明日 (tomorrow) for 昨日 (yesterday), a one-kanji swap the gate called a misspelling, unflagged.

**Spelling-gate ablations.** The real-word check matters: without it, errors rise from 2 to 6. Levenshtein alone gives 7 errors. Removing Jaro-Winkler or the phonetic key changes nothing, and the untuned defaults chosen before any run already scored 99.5%.

**Instructor flags** (shipped decision model)

| Exercise | Share flagged | Accuracy of the rest (auto-graded) | Errors that were flagged |
| --- | --- | --- | --- |
| Word recall | 1.1% | 99.8% | 1 of 2 |
| Definition | 70.7% | 75.0% | 78.8% |
| Short answer | 63.9% | 86.5% | 82.5% |
| Criteria-graded | 63.9% | 69.2% | 71.4% |
| All items | 27.0% | 96.0% | 77.9% |

The threshold was chosen to keep auto-graded answers at 95% accuracy. For open-ended answers no threshold reached that in training, so it settled at 0.95 confidence. Instructors would review about two in three open-ended answers. The entailment version flags about one in three (next section).

**Adversarial answers (30).** The shipped model handled all prompt injections, non-attempts, keyword stuffing, copied questions, and off-topic answers. It got 3 of 8 negations and 3 of 9 swapped facts, and four of them passed at 0.95 to 0.99 confidence with no flag, for example "The seasons are not caused by the tilt of Earth's axis but by distance from the Sun." GPT-4o got all 30. With entailment features, the decision model gets 15 of the 17 negations and swaps, and the two it passes are flagged.

**Feedback text vs reference rationale** (non-correct items)

| Arm | Slice | Cosine (MiniLM) | Jaro-Winkler | Levenshtein similarity | Token Jaccard |
| --- | --- | --- | --- | --- | --- |
| Decision, template feedback | Word recall | 0.47 | 0.62 | 0.23 | 0.14 |
| Decision + GPT-4o explanation | Word recall | 0.46 | 0.58 | 0.22 | 0.08 |
| GPT-4o grader | Word recall | 0.47 | 0.58 | 0.24 | 0.11 |
| Decision, template feedback | Open-ended | 0.27 | 0.55 | 0.16 | 0.02 |
| Decision + GPT-4o explanation | Open-ended | 0.34 | 0.54 | 0.12 | 0.08 |
| GPT-4o grader | Open-ended | 0.34 | 0.55 | 0.13 | 0.07 |
| Today's production prompts | Open-ended | 0.32 | 0.55 | 0.11 | 0.07 |
| Offline heuristic | Open-ended | 0.20 | 0.55 | 0.18 | 0.02 |

On open-ended answers, a GPT-4o explanation of the decision says as much as GPT-4o's own grading feedback (cosine 0.34 vs 0.34), and more than the templates (0.27). For word recall the templates are already as good. Jaro-Winkler and Levenshtein barely separate the arms on sentence-length text, since they measure surface spelling.

**More labels help, but slowly.** Training on 59 items gave 62.3%, on 118 gave 64.7%, on 293 gave 67.2%: about 2.5 points per doubling. Better features did far more than more data would: entailment alone added 14 points.

## Experimental arms: closing the open-ended gap

Each arm changes one thing in the decision model and is scored on the same 366 open-ended answers, with the same folds, LightGBM settings and threshold rule. Features for all of them were computed on one machine with the Hugging Face hub weights, so `semantic-base` (67.2%) is the like-for-like reference.

| Arm | Accuracy (95% CI) | Pass/fail | False passes | vs shipped (p) | vs GPT-4o: arm right / GPT-4o right (p) |
| --- | --- | --- | --- | --- | --- |
| Shipped features (`semantic-base`) | 67.2% (62.8 to 71.4) | 79.8% | 17.5% | | 36 / 94 (< 0.001) |
| + entailment, DeBERTa-v3 xsmall | 81.1% (77.1 to 85.6) | 89.1% | 9.4% | < 0.001 | 43 / 50 (0.53) |
| + entailment, DeBERTa-v3 small | 79.8% (75.1 to 84.6) | 88.3% | 9.8% | < 0.001 | 44 / 56 (0.27) |
| + answer key | 74.9% (70.4 to 79.6) | 83.6% | 12.8% | 0.004 | 34 / 64 (0.003) |
| **+ entailment xsmall + answer key** | **83.9% (80.1 to 87.9)** | **90.2%** | 7.7% | < 0.001 | 42 / 39 (0.82) |
| All, with contrast rows (chosen in advance) | 79.8% (76.1 to 83.6) | 89.1% | 3.4% | < 0.001 | 34 / 46 (0.22) |
| Multilingual embedder instead of MiniLM | 66.7% (62.4 to 71.1) | 80.3% | 17.9% | 0.90 | 36 / 96 (< 0.001) |
| Contrast rows from rules | 65.6% to 67.5% | 79.2% to 80.6% | 14.1% to 15.4% | 0.42 to 1.0 | |
| Contrast rows from the answer key | 69.7% (64.5 to 74.7) | 83.1% | 14.5% | 0.29 | |
| GPT-4o, fixed prompt | 83.1% (79.5 to 86.7) | 86.9% | 0.0% | < 0.001 | |

**Small local LLMs** (Qwen3, int8 ONNX through transformers.js, the same rules as the GPT-4o prompt; one forward pass per answer reads the probabilities of the letters A, B and C, so there is nothing to parse):

| Model | Download | Accuracy | Pass/fail | False passes | ms per answer (i9 laptop CPU) |
| --- | --- | --- | --- | --- | --- |
| Qwen3-0.6B, zero-shot | 618 MB | 36.6% | 39.9% | 91.5% | 1,100 |
| Qwen3-0.6B, calibrated on training folds | | 42.3% | 60.7% | 23.1% | 1,100 |
| Qwen3-0.6B + answer key in the prompt | | 36.1% | 37.4% | 96.2% | 2,600 |
| Qwen3-0.6B + answer key, calibrated | | 43.4% | 60.1% | 21.8% | 2,600 |
| Qwen3-1.7B, zero-shot | 1.7 GB | 38.8% | 47.5% | 68.8% | 3,300 |
| Qwen3-1.7B, calibrated on training folds | | 44.5% | 59.3% | 27.8% | 3,300 |

Answering "incorrect" every time scores 42.3% on this set, so neither model beats the majority answer. Zero-shot, both mark most answers correct, and putting the question-time answer key in the prompt made the 0.6B model pass even more (96% of wrong answers). Calibration (a three-class logistic fit on the training folds) only trades that for marking most answers wrong. This matches published results: in [Fine-tuning for Better Few Shot Prompting: Short Answer Grading (2025)](https://arxiv.org/abs/2508.04063), base Llama-3-8B scored F1 0.17 against GPT-4o-mini's 0.68, and there and in [More Human, More Efficient (2026)](https://arxiv.org/abs/2604.00586) fine-tuning was what made small open models competitive. A fine-tuned small model is a reasonable later experiment once real labels exist; the entailment cross-encoder is 7 to 20 times smaller and already works.

By exercise type, entailment plus the answer key scores 86.7% on definitions (GPT-4o 76.0%), 83.3% on short answers (84.0%) and 79.2% on criteria-graded answers (95.8%). GPT-4o is strict with paraphrases: it gave full credit to 71 of 110 correct paraphrases and called the other 39 partial, where the entailment model gave full credit to 99. GPT-4o is better at spotting incomplete answers (66 of 78 vs 50) and at criteria with several required parts.

**Why entailment works.** Its top features are "the reference implies the answer" and "the reference contradicts the answer". Those are exactly what cosine similarity cannot see. Negations and swaps went from 6 of 17 right to 15 of 17.

**Cascade: confident answers locally, the rest to GPT-4o** (open-ended answers; the operating point is the review threshold fit on training folds)

| Local grader | Graded locally | Accuracy | Pass/fail | False passes | USD per 1,000 answers |
| --- | --- | --- | --- | --- | --- |
| GPT-4o for everything | 0% | 83.1% | 86.9% | 0.0% | $1.14 |
| Shipped decision model | 33.3% | 79.5% | 85.0% | 6.8% | $0.76 |
| + entailment xsmall | 63.4% | 84.7% | 90.7% | 2.6% | $0.43 |
| **+ entailment xsmall + answer key** | **67.5%** | **88.0%** | **92.6%** | **1.7%** | **$0.41** |
| All, with contrast rows | 53.6% | 85.2% | 89.3% | 0.9% | $0.57 |

The cascade beats GPT-4o alone because each covers the other's weak spot: the local model is confident and right on paraphrases and definitions, and GPT-4o handles the uncertain, multi-part answers. Cost includes running the local grader on every answer (entailment time at Lambda prices) and measured GPT-4o usage on the deferred ones.

**What did not help.**

- **Multilingual embedder** (`paraphrase-multilingual-MiniLM-L12-v2`, 118 MB): no change on English answers. Only 6 open-ended answers are Japanese, so its real benefit is untested here.
- **Contrast-set training rows:** rule-generated near-misses (negations, antonym flips, swapped roles, changed numbers, dropped parts) were neutral to slightly harmful, and the answer key's examples added 2.5 points on their own but cost 4 points on top of entailment. The rows are cleaner than real answers, and entailment already covers what they teach. They did cut false passes (3.4% vs 7.7%), which makes them worth revisiting with real data.
- **The larger NLI model** (DeBERTa-v3 small, 172 MB) was no better than xsmall (87 MB).

**Question-time answer keys.** 66 questions cost $0.21 of GPT-4o in total ($0.003 per question, paid once when the question is saved). 19 of the 366 student answers happen to match a generated example word for word (common short answers such as "Carbon dioxide and water"). Without them, the entailment plus answer-key model scores 83.3% and GPT-4o 83.0%, so the result does not depend on them.

## Rerun: Claude graders, Claude answer keys, multilingual embedders

Same 925 answers, folds and metrics as above, run on Nov 15.

**Claude as the grader.** The fixed GPT-4o prompt is sent unchanged to Claude through JSON outputs (`output_config.format`), at temperature 0.

| Grader | Word recall | Open-ended (95% CI) | Criteria-graded | Open-ended false passes | Told misspellers it was spelling | Tokens per answer (in / out) | USD per 1,000 answers |
| --- | --- | --- | --- | --- | --- | --- | --- |
| GPT-4o | 99.6% | 83.1% (79.5 to 86.7) | 95.8% | 0% | 220 of 220 | 321 / 38 | $1.19 |
| Claude Haiku 5.5 | **100%** | 92.9% (90.4 to 95.1) | **100%** | 0% | 220 of 220 | 716 / 107 | $0.14 |
| Claude Sonnet 5.5 | 99.8% | **95.9%** (94.0 to 97.6) | **100%** | 0% | 220 of 220 | 702 / 81 | $2.23 |

Against GPT-4o on the same open-ended answers: Haiku is right where GPT-4o is wrong on 39, and wrong where GPT-4o is right on 3 (p < 0.001); Sonnet 49 vs 2. Both got all 30 adversarial answers. Claude prompts count about twice as many tokens as GPT-4o's for the same text (tokenizer and JSON-output overhead), which the costs above include.

**Answer keys written by Claude.** Claude Sonnet 5.5 wrote a second set of question-time answer keys with the same prompt: 66 questions, $0.43 in total ($0.007 per question). Its examples are longer (11 words on average against 7) and match more student answers word for word (40 of 366 against 19); without those matches the result below holds (85.0%).

| Decision model features | GPT-4o keys | Claude keys |
| --- | --- | --- |
| MiniLM + answer key | 74.9% | 80.6% |
| MiniLM + entailment + answer key | 83.9% | 85.2% |
| EmbeddingGemma 300M + entailment + answer key | 84.7% | **87.7%** |

**Multilingual embedders** (one model for grading, search and offline):

| Embedder | Download (q8 / q4) | transformers.js | Shipped features | + entailment + Claude key |
| --- | --- | --- | --- | --- |
| all-MiniLM-L6-v2 (today, English-only) | 22 MB | 3.8.1 | 67.2% | 85.2% |
| paraphrase-multilingual-MiniLM-L12-v2 | 118 MB | 3.8.1 | 66.7% | 85.8% |
| **EmbeddingGemma 300M** | 309 / 197 MB | 3.8.1 | **72.7%** | **87.7%** (q8 and q4 alike) |
| EmbeddingGemma 2 | 314 MB | 4.x only | 69.7% | 82.5% (GPT-4o keys) |

EmbeddingGemma 300M is the only embedder that improves the shipped features on their own (+5.5 points), and it runs on the transformers.js version the app already ships. It needs the task prefix `task: sentence similarity | query: ` and its own pooled output (`sentence_embedding`), both now supported in `src/grader/embedder.ts`. Its q4 build loses nothing here. EmbeddingGemma 2 is newer but no better on this task, and would need transformers.js 4. The multilingual test below measures it in five other languages.

**Cascades with Claude.** Once Claude is the fallback, a cascade no longer beats the LLM alone: Haiku by itself is already more accurate than the local model on the answers the local model keeps. A cascade is now a cost and offline choice, not an accuracy one.

| Local grader (review threshold from training folds) | Fallback | Graded locally | Accuracy | False passes | USD per 1,000 open-ended answers |
| --- | --- | --- | --- | --- | --- |
| EmbeddingGemma + entailment + Claude key | GPT-4o | 78% | 88.5% | 2.1% | $0.29 |
| EmbeddingGemma + entailment + Claude key | Claude Haiku 5.5 | 78% | 92.1% | 2.1% | $0.08 |
| EmbeddingGemma + entailment + Claude key | Claude Sonnet 5.5 | 78% | 93.2% | 2.1% | $0.51 |
| (none) | Claude Haiku 5.5 alone | 0% | 92.9% | 0% | $0.14 |
| (none) | Claude Sonnet 5.5 alone | 0% | 95.9% | 0% | $2.15 |

**Best multilingual small LLM.** The strongest 2026 small open models with transformers.js builds are Gemma 4 (E2B, E4B) and Qwen3.5 (0.8B to 4B), both multilingual; Liquid AI's LFM3 (about 2B, October 2026) also ships ONNX weights. Both need transformers.js 4, whose onnxruntime-node (1.30) no longer ships Intel-Mac binaries; `scripts/with-transformers-v4.sh` pins onnxruntime-node 1.23.2 to run them. Both were scored once disk space allowed; see "Offline small LLMs" below.

## Rerun: current OpenAI models

GPT-4o is no longer OpenAI's current model. The fixed prompt was sent unchanged to GPT-6.1 Sol and GPT-6 Luna, the current models priced like Claude Sonnet and Claude Haiku. Both are reasoning models: Sol's lowest reasoning effort is "low", while Luna also accepts "none" ([OpenAI model guidance](https://developers.openai.com/docs/guides/model-guidance)). Calls go through the Responses API with a strict JSON schema (`scripts/openai-responses.ts`), because the pinned `@ai-sdk/openai` predates these models. Reasoning tokens are billed as output and are included in the costs below.

| Grader | Word recall | Open-ended (95% CI) | Criteria-graded | Open-ended false passes | Tokens per answer (in / out, of which reasoning) | Wait | USD per 1,000 answers |
| --- | --- | --- | --- | --- | --- | --- | --- |
| GPT-4o | 99.6% | 83.1% (79.5 to 86.7) | 95.8% | 0% | 321 / 38 | 1.1 s | $1.19 |
| GPT-6 Luna, no reasoning | **100%** | 92.3% (89.5 to 95.1) | 98.6% | 0% | 319 / 42, 0 | 1.5 s | $0.066 |
| **GPT-6 Luna, low effort** | **100%** | 93.2% (90.7 to 95.7) | **100%** | 0% | 319 / 55, 13 | 1.5 s | **$0.072** |
| Claude Haiku 5.5 | **100%** | 92.9% (90.4 to 95.1) | **100%** | 0% | 716 / 107 | 1.9 s | $0.14 |
| **GPT-6.1 Sol, low effort** | **100%** | 94.5% (92.3 to 96.8) | **100%** | 0% | 319 / 45, 1 | 2.4 s | **$1.10** |
| GPT-6.1 Sol, medium effort | **100%** | 94.8% (92.8 to 96.8) | **100%** | 0% | 319 / 46, 3 | 2.4 s | $1.12 |
| Claude Sonnet 5.5 | 99.8% | **95.9%** (94.0 to 97.6) | **100%** | 0% | 702 / 81 | 2.2 s | $2.23 |

Paired on the same open-ended answers (this grader right and the other wrong, then the reverse):

| Comparison | Discordant answers | p |
| --- | --- | --- |
| GPT-6 Luna (low) vs GPT-4o | 38 vs 1 | < 0.001 |
| GPT-6 Luna (low) vs Claude Haiku 5.5 | 9 vs 8 | 1.0 |
| GPT-6 Luna (low) vs Luna with no reasoning | 5 vs 2 | 0.45 |
| GPT-6.1 Sol (low) vs Claude Haiku 5.5 | 13 vs 7 | 0.26 |
| GPT-6.1 Sol (low) vs Claude Sonnet 5.5 | 3 vs 8 | 0.23 |

All four OpenAI settings got all 30 adversarial answers right and told all 220 misspellers it was a spelling error. These models barely reason on this task (1 to 13 reasoning tokens per answer at low effort), which is why medium effort changes nothing. As a cascade fallback, Luna does as well as Haiku: EmbeddingGemma + entailment + Claude key grading 78% of answers locally and sending the rest to Luna scores 94.0% for $0.06 per 1,000 open-ended answers.

## Multilingual test

The English set has only 6 open-ended Japanese answers, so the multilingual claims above needed their own test.

**The set.** GPT-4o translated every English open-ended item (definition, short answer, criteria) into Japanese, Simplified Chinese, Spanish, French and German: 335 source answers, 1,675 translated answers, one call per question and language so terms stay consistent ($0.90). Each answer keeps its errors, so the English label still applies. Six Japanese-specific questions were left out. A validator caught three bad translations (two with shifted fields, one untranslated prompt), which were redone. Claude Sonnet 5.5 wrote a separate answer key for each question in each language ($2.36). Folds follow the English question, so every translation of a question is in the same fold.

| Grader | English, same answers | All translated (95% CI) | Japanese | Chinese | Spanish | French | German | False passes | USD per 1,000 (tokens) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **GPT-6.1 Sol, low effort** | 94.9% | **93.3%** (90.8 to 95.5) | **92.2%** | **92.8%** | 94.3% | **94.0%** | 93.1% | 0% | $1.20 |
| Claude Sonnet 5.5 | 95.8% | 92.8% (90.4 to 94.9) | 91.9% | 89.9% | **94.6%** | 93.1% | **94.3%** | 0% | $2.42 |
| **GPT-6 Luna, low effort** | 92.8% | 90.1% (87.2 to 92.9) | 89.6% | 87.8% | 91.3% | 91.3% | 90.7% | 0.2% | $0.065 |
| Claude Haiku 5.5 | 92.5% | 89.7% (86.8 to 92.4) | 89.3% | 88.7% | 91.0% | 89.3% | 90.4% | 0% | $0.16 |
| GPT-6 Luna, no reasoning | 91.6% | 88.4% (85.5 to 91.3) | 86.3% | 86.6% | 90.1% | 90.1% | 89.0% | 0.1% | $0.056 |
| Decision + EmbeddingGemma + entailment + key, trained with translations | n/a | 84.4% (81.4 to 87.4) | 82.7% | 84.5% | 86.6% | 85.1% | 83.3% | 6.5% | about $0.04 |
| GPT-4o | 83.0% | 81.0% (77.1 to 84.6) | 79.7% | 80.6% | 82.4% | 81.2% | 81.2% | 0% | $1.18 |
| Same decision model, English labels only | 86.3% | 80.1% (76.9 to 83.0) | 77.0% | 76.4% | 83.6% | 82.7% | 80.6% | 7.0% | about $0.04 |
| EmbeddingGemma features only, no entailment or key | 68.4% | 61.8% (58.7 to 64.6) | 54.9% | 55.5% | 65.7% | 66.3% | 66.6% | 27.9% | about $0.0004 |

Source: `bench/ai-grader/out/ml/report.md`. English column: the same grader on the 335 source answers. LLM costs here are tokens only; the English tables add the Lambda wait (about $0.01 to $0.02 per 1,000).

- **The LLM ranking holds in every language.** GPT-6.1 Sol and Claude Sonnet tie overall (33 vs 24, p = 0.29), but Sol is ahead on Japanese and Chinese (17 vs 6, p = 0.035). GPT-6 Luna at low effort ties Claude Haiku (56 vs 49, p = 0.56), Japanese and Chinese included (20 vs 22). Luna with no reasoning trails Haiku on Japanese and Chinese (15 vs 32, p = 0.019) and trails Luna at low effort overall (21 vs 50, p < 0.001), for a saving of $0.009 per 1,000 answers.
- **The local model needs translated training examples.** Trained on English labels only, every decision arm lands at 80 to 81%, a tie with GPT-4o. Adding the other folds' translated answers to training lifts the best arm to 84.4% (121 vs 48 discordant answers against English-only training, p < 0.001).
- **Multilingual entailment, the request for this test.** The entailment features were computed three ways: the English model used so far (nli-deberta-v3-xsmall), multilingual MiniLMv2 (107 MB, 315 ms per answer on one laptop thread) and multilingual mDeBERTa (339 MB, 2.8 s per answer).

| Entailment model | English (same 335 answers) | Translated, English labels only | Japanese + Chinese | Spanish + French + German | Translated, with translated training |
| --- | --- | --- | --- | --- | --- |
| English (nli-deberta-v3-xsmall) | **86.3%** | 80.1% | 76.7% | **82.3%** | **84.4%** |
| Multilingual MiniLMv2 | 84.8% | 80.1% | 79.9% | 80.3% | 82.5% |
| Multilingual mDeBERTa | 85.7% | **80.7%** | **81.5%** | 80.2% | 83.8% |
| None (EmbeddingGemma + key only) | 83.3% | 79.6% | 78.1% | 80.6% | 82.3% |

With English-only training, mDeBERTa beats the English model on Japanese and Chinese (61 vs 29 discordant, p = 0.001) and loses on Spanish, French and German (40 vs 61, p = 0.046), so overall it is a wash (p = 0.47). With translated training examples, the choice stops mattering (English vs mDeBERTa, 77 vs 66, p = 0.40), and the entailment features still add about 2 points over none (mDeBERTa vs none, 87 vs 62, p = 0.049). So for offline grading, keep the small English entailment model and train with translated examples. Use multilingual MiniLMv2 only if a language has no translated training data.

The English labels and the decision model's English-language features carry over well because the translations keep the same meaning. Real learner answers in a second language will be messier: misspelled kana, wrong particles, mixed scripts. A morphology check and real Japanese answers are the next tests.

## Offline small LLMs

Gemma 4 E4B and Qwen3.5 4B (q4 ONNX, transformers.js 4.3.2 with onnxruntime-node 1.23.2, on the 2019 i9 MacBook Pro) grade with one forward pass per answer: the prompt ends where the reply would start, and the probabilities of the letters A (correct), B (partial) and C (incorrect) decide the grade. The rules are the fixed GPT-4o prompt's. "Calibrated" fits a three-class logistic correction on the training folds, as for the other arms. Two prompt orders were tried: the original (question, answer key, student answer, then rules) and rules-first (rules, question, answer key, student answer), which lets every answer reuse more of the computation.

| Grader | Answer key | Prompt order | Open-ended accuracy (95% CI) | False passes | Median time per answer | Download |
| --- | --- | --- | --- | --- | --- | --- |
| Gemma 4 E4B | none | original | 90.2% (86.6 to 93.5) | 4.3% | 7.7 s, uncached | 5.6 GB |
| Gemma 4 E4B, calibrated | none | original | 91.5% (88.9 to 94.0) | 4.3% | | |
| Gemma 4 E4B | none | rules-first | 90.4% (87.4 to 93.2) | 4.3% | **1.3 s** | |
| Gemma 4 E4B | Claude | original | 89.1% (85.1 to 91.8) | 5.1% | 6.7 s (CPU throttled to 45%) | |
| **Gemma 4 E4B** | **Claude** | **rules-first** | **91.5%** (88.9 to 93.8) | 4.7% | **3.0 s** | |
| Gemma 4 E4B, calibrated | Claude | rules-first | 91.8% (89.0 to 94.0) | 4.3% | | |
| Qwen3.5 4B | none | original | 79.5% (77.3 to 81.7) | 13.7% | 8.5 s, uncached | 3.1 GB |
| Qwen3.5 4B, calibrated | none | original | 91.0% (88.2 to 93.9) | 2.1% | | |
| Qwen3.5 4B | Claude | original | 82.0% (79.9 to 84.1) | 8.1% | 4.2 s | |
| Qwen3.5 4B, calibrated | Claude | original | 90.4% (87.3 to 93.7) | 4.3% | | |
| *Decision model + EmbeddingGemma + entailment + key* | Claude | | *87.7% (83.9 to 91.4)* | *5.6%* | *under 1 s* | *0.3 GB* |
| *GPT-6 Luna, low effort (online)* | | | *93.2% (90.7 to 95.7)* | *0%* | *1.5 s* | |
| *Qwen3 1.7B, calibrated (earlier)* | | | *44.5%* | | | *1.7 GB* |

Paired on the same 366 answers:
- **Against the offline decision model:** Gemma (rules-first, key, calibrated) wins, 33 vs 18 discordant answers (p = 0.049).
- **Against GPT-6 Luna:** a tie, 15 vs 20 (p = 0.50).
- **Prompt order:** rules-first costs no accuracy without a key (10 vs 9, p = 1.0).
- **Answer key:** it doesn't help Gemma in the original order (89.1% vs 90.2%). It only helps when the rules come first.
- **Qwen3.5 as-is:** it almost never answers "partial" (11 of 366 without a key, 15 with one), which is why it needs the calibration step.
- **Answer key for Qwen:** no help once calibrated (90.4% with the key vs 91.0% without; 18 vs 20, p = 0.87).
- **Gemma against Qwen:** a tie. Gemma's best (rules-first, key, calibrated) vs Qwen calibrated without a key: 22 vs 19 (p = 0.76). Qwen's download is about half the size.

This generation is a large step from Qwen3 at 1.7B, which could not beat the majority answer. Eight Gemma variants were compared on the same answers, so the best one is somewhat flattered.

**Speed.** Four changes made these models usable on a laptop, none of which changes a grade:
- **Text-only loading:** Gemma and Qwen are loaded without their vision and audio encoders, so the grading process uses about 2.7 GB. The first run loaded everything and pushed the Mac into 12 GB of swap, at 138 seconds per answer.
- **Last position only:** only the last position's next-token scores are computed. A plain forward pass scores every position, against Gemma's 262k-word vocabulary.
- **Prefix caching:** the model state after the tokens every prompt shares, and after each question's text and answer key, is computed once and reused.
  - Checked on 40 answers: identical verdicts, and probabilities within 0.00003 of the uncached run.
  - Timed back to back on the same 20 answers (same thermal state), median per answer, in the original order: 1.7 times faster without a key (9.7 s vs 16.5 s) and 4.3 times faster with one (3.2 s vs 13.8 s).
- **Rules-first:** each answer runs only its own 27 or so tokens (of 222 without a key, 503 with one), hence 1.3 s and 3.0 s per answer in the full runs, which were partly throttled.
  - Paired the same way on a cool, plugged-in Mac: 5.8 times faster than uncached without a key (1.1 s vs 6.1 s) and 14 times faster with one (1.0 s vs 14.1 s), with identical probabilities on all 40 answers.
  - With the rules first, the key costs almost nothing per answer once its question is prepared.

These times are from a laptop that macOS throttled to between 45% and 100% of CPU speed during the runs. Its charger delivered only 60 W, so the battery drained under load and the runs were paused to recharge. A desktop CPU or a cooler, fully powered machine would be faster.

**GPU.** WebGPU through onnxruntime-node's WebGPU provider (fp16 weights, q4f16) ran on the test Mac's Radeon Pro 5500M (4 GB), but every answer came back with invalid (NaN) scores, at about 20 seconds per answer against 4.5 seconds on the CPU. The fault is the GPU provider on this Mac, not the models:
- **The same fp16 weights on the CPU are fine.** Qwen3.5 and Gemma at q4f16 both gave finite scores and the same verdict as q4 on all 5 answers tried (probabilities within 0.002), so this is not an fp16 overflow.
- **Gemma on WebGPU failed too.** It loaded in 45 s, and its first answer came back NaN, which the run's guard stopped on.

Chrome's own WebGPU, which the browser worker would use, is a separate stack and was not tested. Until it is, the worker's start-up self-test and WebAssembly fallback are required, not optional.

**Precomputing states on a server.** A question's prefix state can be computed once, stored and shipped to devices (`scripts/export-prefix-state.ts` writes them; the browser worker can load them). Measured sizes:

| Model | Per token | Question without key (median 79 tokens) | Question with Claude key (median 365 tokens) | Time to compute one, laptop CPU |
| --- | --- | --- | --- | --- |
| Gemma 4 E4B | 112 KiB | 8.6 MiB | 40 MiB | 6 s without key, 37 s with key |
| Qwen3.5 4B | 208 KiB | | 74 MiB | 14 s with key |

The verdict is to compute states on the device instead:
- **Size:** a 20-question assignment would mean shipping 0.8 to 1.5 GB of state, against a few KB of question text.
- **Fragility:** a state is only valid for the exact model files, dtype and prompt, so every model or prompt change would invalidate all of them.
- **No real gain:** a student answers each question once, so the win comes from having the state ready before they answer. A device can compute it in the background when the assignment opens (the worker's `prepare`).

Shipping states only pays off for a slow device on a fast connection.

**Downloads.** Fetching a model in parallel byte ranges (`scripts/prefetch-model.ts`) instead of one stream:
- **Speed:** a 0.93 GB model downloaded at 22.1 MB/s with 8 connections against 14.0 MB/s with one, 1.6 times faster. Qwen3.5's 2.8 GB fp16 weights came down at 20.6 MB/s, which looks like the limit of the test Mac's home connection rather than of the server.
- **Resume:** an interrupted download (a closed laptop, school wifi) continues where it stopped. The unit tests cover this; it hasn't been exercised on a real interrupted download.

**Browser sketch.** `deploy/slm-grader.worker.ts` runs the download, loading and grading in a dedicated Web Worker, so the page never waits:
- WebGPU when available, WebAssembly otherwise.
- Weights stored once in the Origin Private File System, which is also transformers.js's cache.
- Question states precomputed in the background, with grading always ahead of background jobs.

`deploy/slm-grader-client.ts` is the page-side API. It is tested in Node with a fake model and has not run in a browser. Using it would mean moving the app to transformers.js 4, a dependency change.

## Pass/fail grading, and telling students what is missing

Two questions: what happens if partial credit goes away, and can the grader favor correct answers while still telling students what they missed? The answer is to keep the 3-way prompt, count "partial" as a pass, show its feedback, and drop any "you're missing" claim that the NLP detector below doesn't support. A prompt written to favor correct answers did worse on both counts.

| GPT-6 Luna, low effort, 366 open-ended answers | Pass/fail accuracy (partial = pass) | Wrong passes | Wrong fails | Feedback invents a problem on a correct answer | Feedback names the real gap on a partial answer |
| --- | --- | --- | --- | --- | --- |
| **3-way prompt, partial counts as a pass** | **99.2%** | 0 | 3 | 15.2% (20 of 132) | 100% (76 of 76) |
| **Same, plus the NLP veto at 0.4** | **99.2%** | 0 | 3 | **6.8%** (9 of 132) | 91% (69 of 76) |
| Pass/fail "favor correct" prompt (pass, missing ideas, feedback) | 97.0% | 1 | 10 | 43.2% | 98.6% (of 69) |
| Same prompt, GPT-6.1 Sol | 94.5% | 0 | 20 | 37.9% | 100% (of 59) |

Claude Sonnet 5.5 judged the feedback (`scripts/judge-feedback.ts`): for every passed answer labeled correct or partial, does the feedback name the real gap, and does it invent one? Asked to list what is missing on every pass, the favor prompt finds something on 4 in 10 correct answers, and the extra scrutiny makes it fail more answers outright.

**Missing-idea detector.** For each key idea in the Claude answer key, four kinds of signal are computed offline (`scripts/concept-signals.ts`, `scripts/concept_syntax.py`) and combined by logistic regression with folds grouped by question (`scripts/missing_analysis.py`). It was tested on the 211 answers labeled correct or partial, 79 of them partial:

| Signals | AUC | Gaps caught at 10% false alarms |
| --- | --- | --- |
| Lexical: key-idea word recall | 0.850 | 51% |
| Syntax (spaCy): lemmas, heads, subject-verb-object triples, swapped roles | 0.890 | 71% |
| Embedding: EmbeddingGemma similarity per key idea | 0.838 | 58% |
| Entailment: nli-deberta-v3-xsmall per key idea | 0.838 | 57% |
| **All four** | **0.914** | **81%** |
| All but syntax | 0.896 | 70% |

Syntax is the best single signal, and the only one that checks who does what to whom. Used as a veto on Luna's feedback (a "missing" claim is dropped when the detector's gap probability is under 0.4), it cuts invented problems on correct answers from 20 to 9 and keeps 69 of 76 real gaps. The syntax signals use spaCy's English pipeline; other languages need their own (spaCy ships Japanese, Chinese and Spanish ones).

## Cost

GPT-4o grading costs $1.19 per 1,000 answers, measured. GPT-6 Luna at low effort costs $0.072, Claude Haiku 5.5 $0.14, GPT-6.1 Sol at low effort $1.10 and Claude Sonnet 5.5 $2.23. The decision model with gpt-4o-mini explanations for wrong answers costs about $0.02, and the decision model alone costs $0.0004 on Lambda.

**Cost per 1,000 graded answers** (USD, assuming 30% of answers are wrong)

| Option | USD per 1,000 answers |
| --- | --- |
| Claude Sonnet 5.5 grades everything | $2.23 |
| GPT-4o grades everything | $1.19 |
| GPT-6.1 Sol (low effort) grades everything | $1.10 |
| Hybrid: decision for words, GPT-4o otherwise | $0.46 |
| Open-ended cascade (entailment + answer key, GPT-4o for the uncertain third), per open-ended answer | $0.41 |
| Decision + GPT-4o explanations | $0.29 |
| gpt-4o-mini grades everything | $0.080 |
| Claude Haiku 5.5 grades everything | $0.14 |
| Current prompts (bugs included) | $0.061 |
| **GPT-6 Luna (low effort) grades everything** | **$0.072** |
| Decision with entailment + answer key, alone, per open-ended answer | $0.041 |
| **Decision + gpt-4o-mini explanations** | **$0.020** |
| Decision only, on Lambda | $0.0004 |
| Decision only, in the browser | $0 |

Source: `bench/ai-grader/out/report.json`. Measured OpenAI and Anthropic usage from the benchmark runs × list prices (AWS Lambda retrieved 2026-11-14, OpenAI and Anthropic 2026-11-15).

**How it is computed**

| Input | Value | Source |
| --- | --- | --- |
| GPT-4o | $2.50 per 1M input tokens, $10.00 per 1M output | [OpenAI pricing](https://developers.openai.com/api/docs/pricing.md) |
| gpt-4o-mini | $0.15 input, $0.60 output | same |
| GPT-6 Luna / GPT-6.1 Sol | $0.10 / $2.00 input, $0.50 / $10.00 output; reasoning tokens bill as output | same |
| GPT-6 grader prompt | 319 input tokens; 55 output for Luna (13 of them reasoning) and 45 for Sol (1 reasoning) at low effort, measured | `out/predictions/llm-gpt-6*.jsonl` |
| Claude Sonnet 5.5 / Haiku 5.5 | $2 / $0.10 input, $10 / $0.50 output (Haiku rate for prompts up to 100,000 tokens) | [Claude pricing](https://platform.claude.com/docs/en/about-claude/pricing) |
| Claude grader prompt | 702 (Sonnet) and 716 (Haiku) input tokens, 81 and 107 output, measured | `out/predictions/llm-claude-*.jsonl` |
| Lambda, x86 / Arm | $0.0000166667 / $0.0000133334 per GB-second, $0.20 per 1M requests | [AWS Lambda pricing](https://aws.amazon.com/lambda/pricing/) |
| GPT-4o grader prompt (fixed) | 321 input and 38 output tokens per answer, measured | `out/predictions/llm-fixed.jsonl` |
| Explanation prompt | 217 input and 40 output tokens, measured | `out/predictions/decision-explain.jsonl` |
| LLM Lambda wait | 1.1 s measured, billed at 512 MB as configured for the current openai Lambda | `amplify/functions/openai/resource.ts` |
| Decision Lambda | 5 ms billed at 1024 MB: measured 1.2 ms average across the item mix, ×1.73 for the CPU share at 1024 MB, ×2 safety | `out/decision-meta.json` |
| Entailment on Lambda | 163 ms (xsmall) or 700 ms (with answer key) per answer on one laptop thread, with the same ×3.5 margin | `out/arms/*/meta.json` |

**At 300,000 answers a month** (for example, 1,000 students answering 300 items): GPT-6 Luna grading costs about $22, Claude Haiku about $42, GPT-6.1 Sol about $331, GPT-4o about $356, Claude Sonnet about $670, the hybrid $139, decision with GPT-4o explanations $86, decision with gpt-4o-mini explanations $6, and decision alone about $0.12, inside Lambda's free tier. Routing the open-ended share (40% of this set) through the cascade instead of GPT-4o saves about $86 of that month's $356.

Notes:

- Explanation cost scales with the wrong-answer rate. At this dataset's 70% rate, decision with gpt-4o-mini explanations is $0.046 per 1,000, still below a gpt-4o-mini grader ($0.080).
- Prompt caching does not apply: OpenAI caches prefixes of 1,024 tokens or more, and these prompts are shorter.
- The decision model's real saving is that it runs in the browser: the marginal cost there is zero, and it works offline. The entailment model makes the browser download 87 MB larger.

## What the evidence supports

Word recall belongs to the decision gate. Open-ended grading online belongs to GPT-6 Luna at low effort (or Claude Haiku 5.5, which ties it at twice the cost). Offline grading belongs to the decision model with EmbeddingGemma, entailment and a Claude answer key, trained with translated examples for other languages. All of this is subject to the confirmation set below.

- **Supported: word recall.** The gate ties every LLM (557 to 559 of 559), is deterministic, runs offline, costs nothing in the browser, and gives spelling feedback the current path cannot.
- **Supported, pending confirmation: GPT-6 Luna (low effort) or Claude Haiku 5.5 for open-ended grading.** On these answers both are about 10 points more accurate than GPT-4o, in English and in five other languages, perfect on criteria-graded blocks, and they never pass a wrong answer. Luna costs $0.07 per 1,000 answers and Haiku $0.14. GPT-6.1 Sol and Claude Sonnet 5.5 are 1 to 3 points better again, Sol at half Sonnet's price.
- **Supported: the offline model.** With EmbeddingGemma 300M, entailment and a Claude-written answer key, the decision model scores 87.7% (above GPT-4o, below Claude Haiku), with no LLM call per answer. It is the best option when the student is offline, and its grades can be replaced by the online grader's on reconnect. In other languages it reaches 84.4% when trained with translated examples. Published work points the same way: [Kortemeyer (2024)](https://arxiv.org/abs/2309.09338) found untrained GPT-4 roughly equal to hand-engineered graders, and [Prášil and Otmar, CLEF 2026](https://ceur-ws.org/Vol-4283/paper108.pdf) report modest agreement (test QWK 0.42 to 0.52) for embedding-plus-classifier graders without entailment.
- **Supported for capable machines: Gemma 4 E4B offline.** With the rules-first prompt and a Claude answer key it scores 91.5 to 91.8%, ahead of the decision model and tied with GPT-6 Luna, at about 3 seconds per answer on a laptop CPU. Its 5.6 GB download is the obstacle for student devices. Models under 2B (Qwen3 0.6B and 1.7B) are no better than the majority answer.

**Threats to validity**

1. **Who wrote the labels.** The items and labels were written with Claude's help in the session that built this benchmark, under a label policy fixed before any model ran. Claude graders, and Claude-written answer keys, may share that labeler's judgment (for example where "partial" begins), which would flatter them against GPT-4o. GPT-4o's strictness with paraphrases may be a defensible standard rather than an error. GPT-6.1 Sol and GPT-6 Luna, which had no part in the labels, agree with them about as often as Claude does, so the gap to GPT-4o looks like the older model rather than labeler bias. This is still the main reason the instructor-labeled confirmation set matters: two instructors independently relabel a stratified 150-item sample (report Cohen's kappa), and the College of Southern Nevada pilot answers serve as the confirmation set.
2. **Arm selection.** The best experimental arm was chosen after seeing 22 decision-model variants on the same 366 answers, which flatters it. The combination chosen before any run scored 79.8 to 80.1%.
3. **Synthetic answers** are cleaner than real ones. Real misspellings and real partial answers will be messier.
4. **The open-ended set is small** (366 items, 72 of them criteria-graded), so intervals are wide: GPT-4o (79.5 to 86.7%) overlaps every strong decision arm, and Claude Haiku and Sonnet overlap each other (90.4 to 95.1% vs 94.0 to 97.6%).
5. **The same models wrote keys and grades.** Neither answer key sees student answers or labels, and results hold without the student answers that match a key word for word, but the key writer's view of misconceptions enters the features.
6. **Other languages are tested on translations.** The multilingual set is GPT-4o's translation of English answers, with English labels carried over. Three bad translations were caught and redone; others may remain. It shows how graders handle other languages, not how they handle real learners writing in a language they are still learning, which is what language courses will send. GPT-4o did the translating and still scored lowest, so translation style does not appear to favor GPT-family graders. Japanese word recall (107 items) is well covered.
7. **Model weights and runtimes differ by source.** The MiniLM copy first used here (from an npm mirror) was not byte-identical to the Hugging Face hub file production downloads, and cosines differed by up to 0.09. The shipped model has been retrained on hub weights, which moved open-ended accuracy from 68.3% to 67.2%. Different CPUs still differ by up to 0.02 in cosine (int8 kernels).
8. **Costs** use measured token usage and LLM wait, but Lambda time is extrapolated from laptop and sandbox CPU threads with a 3.5× margin. EmbeddingGemma (300M parameters) is slower per answer than MiniLM (22M); that was not timed separately.

## Rollout and next steps

1. **Fix word recall now.** Either apply the hotfix patch (exact match in code, an LLM only labels and explains), or go straight to the spelling gate in the browser. Low-confidence results go to `Grade.data[nodeKey].review`.
2. **Move online LLM grading to GPT-6 Luna at low reasoning effort** with the fixed prompt (label policy written out, reference answer and criteria included), through the Responses API with a strict JSON schema as in `scripts/openai-responses.ts`. It stays on the existing OpenAI Lambda and key. Use GPT-6.1 Sol at low effort for second opinions, and Claude Haiku 5.5 as a fallback provider. That also fixes the retired `gpt-3.5-turbo` short-answer path (bug 6) and bugs 1, 3 and 5. Keep points decided by the label policy, and keep the instructor flag for low-confidence or disputed grades.
3. **Generate answer keys when a question is saved,** with Claude Sonnet 5.5 (about $0.007 per question), stored with the question.
4. **Move embeddings to EmbeddingGemma 300M (q4, 197 MB)** for search and offline grading alike. It runs on the app's current transformers.js 3.8.1. Search bundles record their model id (`src/utils/searchBundles.ts`), so they need rebuilding, and `LocalEmbeddingModel.ts` and the embeddings Lambda switch models. The download grows from 22 MB to 197 MB, plus 87 MB for the entailment model if offline grading uses it.
5. **Offline grading:** replace `gradeAnswerHeuristic` (51.9%) with the decision model plus entailment and the answer key (87.7%). For non-English courses, train it with translated examples (84.4% on the translated set, against about 80% on English labels alone). The existing `reconcileOfflineGrades` re-grades with the online grader when the student reconnects.
6. **Confirm before promoting.** On the double-labeled real confirmation set, require pass/fail accuracy within 2 points of the best LLM (lower 95% bound), false passes at most 5%, and no contradiction passing at high confidence. The same check settles whether Claude's lead over GPT-4o is real.
7. **Optional:**
   - Run Gemma 4 E4B (rules-first, Claude key) on the translated set.
   - Test the browser worker on Chrome's WebGPU, including on a Chromebook.
   - Try Gemma 4 E2B for a smaller download.
   - Test GPT-6.1 Sol as the answer-key writer, and add a Japanese morphology check.
   - Fine-tune the entailment cross-encoder, or a small LLM, on real labels once teachers have checked a few thousand answers.

Also worth fixing whatever the grader decision: the CustomAnswer audio path (bug 2), its response shape and `accuracy: 1.0` (bug 3), and the Custom AI drawing path (bug 4).

**Where everything is.** Code, data, and results are in `bench/ai-grader/` (README there; `run-arms.sh` reruns the experimental arms, Claude and OpenAI arms, multilingual embedders and the multilingual set). It is a standalone folder that leaves the root `package.json`, schema, and production files untouched; the grader itself moves to `src/grading/decision/` when approved.

## Sources

- [OpenAI API pricing](https://developers.openai.com/api/docs/pricing.md), retrieved 2026-11-15
- [OpenAI model guidance: GPT-6.1 Sol and GPT-6 Luna, reasoning efforts](https://developers.openai.com/docs/guides/model-guidance)
- [AWS Lambda pricing](https://aws.amazon.com/lambda/pricing/), retrieved 2026-11-14
- [Kortemeyer, Performance of the Pre-Trained Large Language Model GPT-4 on Automated Short Answer Grading](https://arxiv.org/abs/2309.09338)
- [Prášil and Otmar, Lightweight interpretable pipeline for automated short answer grading, CLEF 2026](https://ceur-ws.org/Vol-4283/paper108.pdf)
- [Xenova/nli-deberta-v3-xsmall](https://huggingface.co/Xenova/nli-deberta-v3-xsmall) and [Xenova/nli-deberta-v3-small](https://huggingface.co/Xenova/nli-deberta-v3-small), ONNX ports of the cross-encoder NLI models
- [onnx-community/Qwen3-0.6B-ONNX](https://huggingface.co/onnx-community/Qwen3-0.6B-ONNX) and [onnx-community/Qwen3-1.7B-ONNX](https://huggingface.co/onnx-community/Qwen3-1.7B-ONNX)
- [Fine-tuning for Better Few Shot Prompting: Short Answer Grading](https://arxiv.org/abs/2508.04063)
- [More Human, More Efficient: Aligning Annotations with Quantized SLMs](https://arxiv.org/abs/2604.00586)
- SCOWL word lists by Kevin Atkinson, via the `wordlist-english` npm package (permissive license, notice in `src/grader/lexicon/`)
- [Claude API pricing](https://platform.claude.com/docs/en/about-claude/pricing), retrieved 2026-11-15
- [Claude structured outputs (JSON outputs)](https://platform.claude.com/docs/en/build-with-claude/structured-outputs)
- [EmbeddingGemma: Powerful and Lightweight Text Representations](https://arxiv.org/abs/2509.20354) and [onnx-community/embeddinggemma-300m-ONNX](https://huggingface.co/onnx-community/embeddinggemma-300m-ONNX)
- [onnx-community/gemma-4-E4B-it-ONNX](https://huggingface.co/onnx-community/gemma-4-E4B-it-ONNX) and [onnx-community/Qwen3.5-4B-ONNX](https://huggingface.co/onnx-community/Qwen3.5-4B-ONNX)
- [Xenova/mDeBERTa-v3-base-xnli-multilingual-nli-2mil7](https://huggingface.co/Xenova/mDeBERTa-v3-base-xnli-multilingual-nli-2mil7) and [onnx-community/multilingual-MiniLMv2-L6-mnli-xnli-ONNX](https://huggingface.co/onnx-community/multilingual-MiniLMv2-L6-mnli-xnli-ONNX), multilingual entailment models
- [Liquid AI, Introducing LFM3](https://www.liquid.ai/blog/lfm3)
