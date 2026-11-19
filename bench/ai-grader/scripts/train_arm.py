"""
Train and evaluate one experimental arm of the semantic decision model with the
same grouped nested cross-validation, LightGBM parameters and review-threshold
rule as train_gbdt.py (imported from there, so the arms differ only in their
features and training rows).

  python3 scripts/train_arm.py --arm nli-xs
  python3 scripts/train_arm.py --arm contrast --synthetic          # add contrast rows to training folds

Reads out/arms/<arm>/features.jsonl, meta.json (feature names) and, with
--synthetic, synthetic.jsonl. A synthetic row is only ever used to train a model
whose test fold does not contain its question (same rule inside the inner CV
that picks the review threshold). Synthetic rows are never evaluated.

Writes
  out/predictions/semantic-<arm>.jsonl   out-of-fold predictions (picked up by report.ts)
  out/arms/<arm>/summary.json            accuracy, thresholds, feature importance
Nothing production-facing (src/grader/models) is touched.
"""
import argparse
import json
import sys
import warnings
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from train_gbdt import CLASSES, PARAMS, choose_tau, fit, hash_str  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "out"
warnings.filterwarnings("ignore", message="X does not have valid feature names")


def load_rows(path):
    return [json.loads(l) for l in path.read_text().splitlines() if l]


def matrix(rows):
    X = np.array([r["features"] for r in rows], dtype=np.float64)
    y = np.array([CLASSES.index(r["label"]) for r in rows])
    g = np.array([r["groupId"] for r in rows])
    f = np.array([r["fold"] for r in rows])
    return X, y, g, f


def safe_names(names):
    return [n.replace(" ", "_") for n in names]


def fit_with(X, y, SX, Sy, names, weight):
    if SX is None or len(SX) == 0:
        return fit(X, y, names)
    import lightgbm as lgb

    m = lgb.LGBMClassifier(**PARAMS)
    w = np.concatenate([np.ones(len(y)), np.full(len(Sy), weight)])
    m.fit(np.vstack([X, SX]), np.concatenate([y, Sy]), sample_weight=w, feature_name=names)
    return m


def inner_assign(groups, k=4):
    uniq = sorted(set(groups), key=hash_str)
    return {g: i % k for i, g in enumerate(uniq)}


def inner_oof(X, y, g, SX, Sy, Sg, names, weight, k=4):
    gfold = inner_assign(g, k)
    f = np.array([gfold[x] for x in g])
    sf = np.array([gfold.get(x, -1) for x in Sg]) if Sg is not None else None
    P = np.zeros((len(y), 3))
    for i in range(k):
        tr, te = f != i, f == i
        if SX is not None:
            # Synthetic rows from questions outside this inner fold (and outside the outer training set: -1) are excluded.
            keep = (sf != i) & (sf >= 0)
            m = fit_with(X[tr], y[tr], SX[keep], Sy[keep], names, weight)
        else:
            m = fit(X[tr], y[tr], names)
        P[te] = m.predict_proba(X[te])
    return P


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--arm", required=True)
    ap.add_argument("--synthetic", action="store_true", help="add contrast rows from out/arms/<arm>/synthetic.jsonl to training folds")
    ap.add_argument("--synthetic-weight", type=float, default=1.0)
    ap.add_argument("--name", help="prediction arm name (default semantic-<arm>[+contrast])")
    a = ap.parse_args()

    d = OUT / "arms" / a.arm
    meta = json.loads((d / "meta.json").read_text())
    names = safe_names(meta["featureNames"])
    rows = load_rows(d / "features.jsonl")
    X, y, g, folds = matrix(rows)
    assert X.shape[1] == len(names), (X.shape, len(names))
    SX = Sy = Sg = Sf = None
    if a.synthetic:
        srows = load_rows(d / "synthetic.jsonl")
        if not srows:
            raise SystemExit(f"--synthetic given but {d / 'synthetic.jsonl'} is empty")
        SX, Sy, Sg, Sf = matrix(srows)
    name = a.name or f"semantic-{a.arm}" + ("+contrast" if a.synthetic and "contrast" not in a.arm else "")

    oof = np.zeros((len(y), 3))
    taus = {}
    importances = np.zeros(len(names))
    for k in sorted(set(folds)):
        tr, te = folds != k, folds == k
        if SX is not None:
            s_tr = Sf != k
            inner = inner_oof(X[tr], y[tr], g[tr], SX[s_tr], Sy[s_tr], Sg[s_tr], names, a.synthetic_weight)
            model = fit_with(X[tr], y[tr], SX[s_tr], Sy[s_tr], names, a.synthetic_weight)
        else:
            inner = inner_oof(X[tr], y[tr], g[tr], None, None, None, names, 1.0)
            model = fit(X[tr], y[tr], names)
        taus[int(k)] = choose_tau(inner, y[tr])
        oof[te] = model.predict_proba(X[te])
        importances += model.booster_.feature_importance(importance_type="gain")

    with open(OUT / "predictions" / f"{name}.jsonl", "w") as fh:
        for r, p, fold in zip(rows, oof, folds):
            c = int(p.argmax())
            conf = float(p.max())
            fh.write(
                json.dumps(
                    {
                        "id": r["id"],
                        "arm": name,
                        "verdict": CLASSES[c],
                        "score": [100, 50, 0][c],
                        "confidence": conf,
                        "needsReview": bool(conf < taus[int(fold)]),
                        "fold": int(fold),
                        "extra": {"proba": [round(float(x), 6) for x in p]},
                    }
                )
                + "\n"
            )

    acc = float((oof.argmax(1) == y).mean())
    passacc = float(((oof.argmax(1) == 0) == (y == 0)).mean())
    imp = sorted(zip(names, importances / max(importances.sum(), 1e-12)), key=lambda t: -t[1])
    summary = {
        "arm": a.arm,
        "predictionArm": name,
        "features": len(names),
        "trainRowsReal": int(len(y)),
        "syntheticRows": int(len(Sy)) if Sy is not None else 0,
        "syntheticWeight": a.synthetic_weight if a.synthetic else None,
        "oofAccuracy": acc,
        "oofPassAccuracy": passacc,
        "reviewThresholds": taus,
        "featureImportance": [{"feature": n, "gain_share": float(v)} for n, v in imp],
        "config": meta.get("config"),
    }
    (d / f"summary-{name}.json").write_text(json.dumps(summary, indent=1))
    print(f"{name}: 3-way {acc:.3f}  pass/fail {passacc:.3f}  ({len(names)} features, {summary['syntheticRows']} synthetic rows); top: " + ", ".join(f"{n} {v:.2f}" for n, v in imp[:5]))


if __name__ == "__main__":
    main()
