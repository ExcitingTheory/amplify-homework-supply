"""
Scores a decision-model arm on the translated multilingual set.

  python3 scripts/train_multilingual.py --en-arm egemma-mnli-keys --ml-arm egemma-mnli-keys
  python3 scripts/train_multilingual.py --en-arm egemma-mnli-keys --ml-arm egemma-mnli-keys --train-ml

Same folds as everywhere else: every translation of a question shares the English question's fold.
For outer fold k the model trains on rows whose question is not in fold k and predicts the
translated rows of the questions in fold k.
  default      train on English rows only (zero-shot transfer: the labels you have today)
  --train-ml   also train on the other folds' translated rows (if you had labels in every language)
Same LightGBM settings and review-threshold rule as train_gbdt.py.

Reads out/arms/<en-arm>/ and out/ml/arms/<ml-arm>/ (features.jsonl + meta.json).
Writes out/ml/predictions/semantic-<name>.jsonl.
"""
import argparse
import json
import sys
import warnings
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from train_gbdt import CLASSES, choose_tau, fit  # noqa: E402
from train_arm import inner_oof, load_rows, matrix, safe_names  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
warnings.filterwarnings("ignore", message="X does not have valid feature names")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--en-arm", required=True)
    ap.add_argument("--ml-arm", required=True)
    ap.add_argument("--train-ml", action="store_true")
    ap.add_argument("--name")
    a = ap.parse_args()
    en_dir = ROOT / "out" / "arms" / a.en_arm
    ml_dir = ROOT / "out" / "ml" / "arms" / a.ml_arm
    en_names = json.loads((en_dir / "meta.json").read_text())["featureNames"]
    ml_names = json.loads((ml_dir / "meta.json").read_text())["featureNames"]
    assert en_names == ml_names, "feature sets differ between the English and multilingual arms"
    names = safe_names(en_names)
    en_rows = load_rows(en_dir / "features.jsonl")
    ml_rows = load_rows(ml_dir / "features.jsonl")
    Xe, ye, ge, fe = matrix(en_rows)
    Xm, ym, gm, fm = matrix(ml_rows)
    name = a.name or f"semantic-{a.ml_arm}" + ("+mltrain" if a.train_ml else "")

    P = np.zeros((len(ym), 3))
    taus = {}
    for k in sorted(set(fe)):
        tr_e = fe != k
        X, y, g = Xe[tr_e], ye[tr_e], ge[tr_e]
        if a.train_ml:
            tr_m = fm != k
            X, y, g = np.vstack([X, Xm[tr_m]]), np.concatenate([y, ym[tr_m]]), np.concatenate([g, gm[tr_m]])
        inner = inner_oof(X, y, g, None, None, None, names, 1.0)
        taus[int(k)] = choose_tau(inner, y)
        te = fm == k
        if te.any():
            P[te] = fit(X, y, names).predict_proba(Xm[te])

    out = ROOT / "out" / "ml" / "predictions"
    out.mkdir(parents=True, exist_ok=True)
    with open(out / f"{name}.jsonl", "w") as fh:
        for r, p, fold in zip(ml_rows, P, fm):
            c = int(p.argmax())
            conf = float(p.max())
            fh.write(json.dumps({"id": r["id"], "arm": name, "verdict": CLASSES[c], "score": [100, 50, 0][c], "confidence": conf, "needsReview": bool(conf < taus[int(fold)]), "fold": int(fold), "extra": {"proba": [round(float(x), 6) for x in p], "lang": r["lang"]}}) + "\n")
    acc = (P.argmax(1) == ym).mean()
    by = {}
    for lang in sorted(set(r["lang"] for r in ml_rows)):
        m = np.array([r["lang"] == lang for r in ml_rows])
        by[lang] = round(float((P[m].argmax(1) == ym[m]).mean()), 3)
    print(f"{name}: 3-way {acc:.3f} on {len(ym)} translated items; by language {by}")


if __name__ == "__main__":
    main()
