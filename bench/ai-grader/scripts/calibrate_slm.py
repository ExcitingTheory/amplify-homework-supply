"""
Calibrates a small-LLM arm's letter probabilities on the training folds.

Zero-shot small models lean heavily toward one letter (usually "A" = correct).
A multinomial logistic regression on the three log-probabilities (6 weights + 3
offsets) is fit on the four training folds and applied to the fifth, with the
same grouped folds as every other arm. That is the smallest possible "training"
step on top of the prompt.

  python3 scripts/calibrate_slm.py --arm slm-qwen3-1.7b     -> out/predictions/slm-qwen3-1.7b+cal.jsonl
  python3 scripts/calibrate_slm.py --arm slm-x --ml         -> out/ml/predictions/slm-x+cal.jsonl (translated set;
                                                              folds follow the English question)
"""
import argparse
import json
from pathlib import Path

import numpy as np
from sklearn.linear_model import LogisticRegression

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "out"
CLASSES = ["correct", "partial", "incorrect"]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--arm", required=True)
    ap.add_argument("--ml", action="store_true", help="multilingual set (out/ml, data/multilingual)")
    a = ap.parse_args()
    out = OUT / "ml" if a.ml else OUT
    gt_path = ROOT / ("data/multilingual/ground-truth-ml.jsonl" if a.ml else "data/ground-truth.jsonl")
    preds = [json.loads(l) for l in (out / "predictions" / f"{a.arm}.jsonl").read_text().splitlines() if l]
    folds = {}
    for l in (OUT / "folds.jsonl").read_text().splitlines():
        if l:
            r = json.loads(l)
            folds[r["groupId"]] = r["fold"]
    gt = {json.loads(l)["id"]: json.loads(l) for l in gt_path.read_text().splitlines() if l}
    X = np.log(np.clip(np.array([p["extra"]["proba"] for p in preds]), 1e-9, 1.0))
    y = np.array([CLASSES.index(gt[p["id"]]["label"]) for p in preds])
    f = np.array([folds[gt[p["id"]]["groupId"]] for p in preds])
    P = np.zeros((len(y), 3))
    for k in sorted(set(f)):
        tr, te = f != k, f == k
        m = LogisticRegression(max_iter=2000, C=1.0)
        m.fit(X[tr], y[tr])
        proba = np.zeros((te.sum(), 3))
        proba[:, m.classes_] = m.predict_proba(X[te])
        P[te] = proba
    name = f"{a.arm}+cal"
    with open(out / "predictions" / f"{name}.jsonl", "w") as fh:
        for p, pr, fold in zip(preds, P, f):
            c = int(pr.argmax())
            fh.write(json.dumps({"id": p["id"], "arm": name, "verdict": CLASSES[c], "score": [100, 50, 0][c], "confidence": float(pr.max()), "latencyMs": p.get("latencyMs"), "fold": int(fold), "extra": {"proba": [round(float(x), 6) for x in pr], "raw": p["extra"]["proba"]}}) + "\n")
    print(f"{name}: 3-way {(P.argmax(1) == y).mean():.3f}  (raw {(X.argmax(1) == y).mean():.3f})")


if __name__ == "__main__":
    main()
