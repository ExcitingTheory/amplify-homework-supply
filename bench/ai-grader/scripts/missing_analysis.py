"""Can non-LLM NLP tell a complete answer from one missing a key idea, and veto an LLM's invented gaps?

Inputs: out/concepts/signals.jsonl (lexical, EmbeddingGemma, entailment per key idea; scripts/concept-signals.ts),
out/concepts/syntax.jsonl (spaCy lemma/head/relation coverage per key idea; scripts/concept_syntax.py),
out/feedback-judge/llm-gpt-6-luna-low.jsonl (Claude's judgment of GPT-6 Luna's feedback).

Target: among answers labeled correct or partial, is the answer incomplete (partial)? Grouped 5-fold CV by question.

  python3 scripts/missing_analysis.py   -> out/concepts/missing-report.json
"""
import json
from pathlib import Path

import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import roc_auc_score
from sklearn.model_selection import GroupKFold
from sklearn.preprocessing import StandardScaler

ROOT = Path(__file__).resolve().parent.parent
gt = {json.loads(l)["id"]: json.loads(l) for l in (ROOT / "data/ground-truth.jsonl").read_text().splitlines() if l.strip()}
sig = {json.loads(l)["id"]: json.loads(l) for l in (ROOT / "out/concepts/signals.jsonl").read_text().splitlines() if l.strip()}
syn = {json.loads(l)["id"]: json.loads(l) for l in (ROOT / "out/concepts/syntax.jsonl").read_text().splitlines() if l.strip()}

ids = [i for i in sig if i in syn and gt[i]["label"] in ("correct", "partial")]
y = np.array([gt[i]["label"] == "partial" for i in ids], dtype=int)
groups = np.array([gt[i]["groupId"] for i in ids])

GROUPS = {
    "lexical": ["lex_min", "lex_mean"],
    "syntax": ["synlem_min", "synlem_mean", "syntri_min", "syntri_mean", "synhead_min", "ref_rel_f1"],
    "embedding": ["emb_min", "emb_mean", "ref_emb"],
    "entailment": ["ent_min", "ent_mean", "ref_ent"],
}


def feats(i):
    cs, ss = sig[i]["concepts"], syn[i]["concepts"]
    f = lambda xs: (min(xs), sum(xs) / len(xs))
    lex = f([c["lexical"] for c in cs])
    emb = f([c["emb"] for c in cs])
    ent = f([c["entail"] for c in cs])
    sl = f([c["syn_lemma"] for c in ss])
    st = f([c["syn_triple"] for c in ss])
    sh = f([c["syn_head"] for c in ss])
    return {
        "lex_min": lex[0], "lex_mean": lex[1],
        "synlem_min": sl[0], "synlem_mean": sl[1], "syntri_min": st[0], "syntri_mean": st[1], "synhead_min": sh[0],
        "ref_rel_f1": syn[i]["refRelF1"],
        "emb_min": emb[0], "emb_mean": emb[1], "ref_emb": sig[i]["refEmb"],
        "ent_min": ent[0], "ent_mean": ent[1], "ref_ent": sig[i]["refEntail"],
        "n_concepts": len(cs),
    }


F = [feats(i) for i in ids]


def cv_proba(cols):
    X = np.array([[f[c] for c in cols] for f in F])
    p = np.zeros(len(ids))
    for tr, te in GroupKFold(n_splits=5).split(X, y, groups):
        sc = StandardScaler().fit(X[tr])
        m = LogisticRegression(max_iter=1000, class_weight="balanced").fit(sc.transform(X[tr]), y[tr])
        p[te] = m.predict_proba(sc.transform(X[te]))[:, 1]
    return p


def recall_at_fa(p, fa):
    """Share of incomplete answers flagged when at most `fa` of complete answers are flagged."""
    neg = np.sort(p[y == 0])[::-1]
    k = int(np.floor(fa * len(neg)))
    t = neg[k] if k < len(neg) else -1
    return float((p[y == 1] > t).mean()), float(t)


sets = {
    "lexical": GROUPS["lexical"],
    "syntax": GROUPS["syntax"],
    "embedding": GROUPS["embedding"],
    "entailment": GROUPS["entailment"],
    "lexical + syntax": GROUPS["lexical"] + GROUPS["syntax"],
    "embedding + entailment": GROUPS["embedding"] + GROUPS["entailment"],
    "all": sum(GROUPS.values(), []) + ["n_concepts"],
    "all but syntax": GROUPS["lexical"] + GROUPS["embedding"] + GROUPS["entailment"] + ["n_concepts"],
}
report = {"n": len(ids), "incomplete": int(y.sum()), "complete": int((1 - y).sum()), "sets": {}}
probas = {}
for name, cols in sets.items():
    p = cv_proba(cols)
    probas[name] = p
    r10, _ = recall_at_fa(p, 0.10)
    r20, _ = recall_at_fa(p, 0.20)
    report["sets"][name] = {"auc": round(roc_auc_score(y, p), 3), "recall_at_10pct_false_alarm": round(r10, 3), "recall_at_20pct_false_alarm": round(r20, 3)}
    print(f"{name:24s} AUC {roc_auc_score(y, p):.3f}  incomplete caught at 10% false alarms {100*r10:5.1f}%  at 20% {100*r20:5.1f}%")

# Veto: suppress the LLM's "what to add" when NLP says the answer is complete.
judge = {json.loads(l)["id"]: json.loads(l) for l in (ROOT / "out/feedback-judge/llm-gpt-6-luna-low.jsonl").read_text().splitlines() if l.strip()}
p = dict(zip(ids, probas["all"]))
invented = [i for i in ids if i in judge and gt[i]["label"] == "correct" and judge[i]["invents_problem"]]
real = [i for i in ids if i in judge and gt[i]["label"] == "partial" and judge[i]["names_real_gap"]]
correct_judged = [i for i in ids if i in judge and gt[i]["label"] == "correct"]
veto = []
for t in [0.2, 0.3, 0.4, 0.5]:
    kept_inv = int(sum(p[i] >= t for i in invented))
    kept_real = int(sum(p[i] >= t for i in real))
    veto.append({"threshold": t, "invented_kept": kept_inv, "invented_total": len(invented), "real_gaps_kept": kept_real, "real_gaps_total": len(real),
                 "invented_rate_on_correct": round(kept_inv / len(correct_judged), 3)})
    print(f"veto below {t}: invented problems kept {kept_inv}/{len(invented)} ({100*kept_inv/len(correct_judged):.1f}% of correct answers), real gaps kept {kept_real}/{len(real)}")
report["veto_luna_feedback"] = veto
(ROOT / "out/concepts/missing-report.json").write_text(json.dumps(report, indent=2))
