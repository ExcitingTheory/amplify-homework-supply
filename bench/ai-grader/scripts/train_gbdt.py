"""
Train and evaluate the semantic decision model (LightGBM) with grouped,
nested cross-validation. Reads out/features.jsonl (written by the TypeScript
feature extractor, so train and serve share one implementation).

Outputs
  out/models/fold-{k}.json        LightGBM dump per outer fold (used by the TS runner)
  out/oof-semantic.jsonl          out-of-fold probabilities per item (Python reference)
  out/predictions/baseline-cosine.jsonl    baseline: MiniLM cosine with two thresholds fit on train folds
  out/predictions/baseline-logreg.jsonl    baseline: logistic regression on the same features
  src/grader/models/gbdt-semantic.json   final model trained on all items (ship this)

Hyperparameters are fixed in advance (no tuning on the evaluation data).
"""
import json
from pathlib import Path

import lightgbm as lgb
import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.preprocessing import StandardScaler
from sklearn.pipeline import make_pipeline

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "out"
FEATURES = OUT / "features.jsonl"
CLASSES = ["correct", "partial", "incorrect"]
FEATURE_NAMES_TS = (ROOT / "src/grader/features.ts").read_text()
TARGET_AUTO_ACCURACY = 0.95
TAU_GRID = np.round(np.arange(0.40, 0.951, 0.025), 3)

PARAMS = dict(
    objective="multiclass",
    num_class=3,
    num_leaves=8,
    learning_rate=0.05,
    n_estimators=300,
    min_child_samples=10,
    subsample=0.8,
    subsample_freq=1,
    colsample_bytree=0.8,
    reg_lambda=1.0,
    random_state=7,
    deterministic=True,
    force_row_wise=True,
    verbose=-1,
)


def load():
    rows = [json.loads(l) for l in FEATURES.read_text().splitlines() if l]
    X = np.array([r["features"] for r in rows], dtype=np.float64)
    y = np.array([CLASSES.index(r["label"]) for r in rows])
    groups = np.array([r["groupId"] for r in rows])
    folds = np.array([r["fold"] for r in rows])
    return rows, X, y, groups, folds


def feature_names():
    start = FEATURE_NAMES_TS.index("FEATURE_NAMES = [")
    end = FEATURE_NAMES_TS.index("] as const", start)
    return [s.strip().strip('"') for s in FEATURE_NAMES_TS[start + len("FEATURE_NAMES = [") : end].split(",") if s.strip()]


KEEP_SPLIT = {"split_feature", "threshold", "decision_type", "default_left", "missing_type", "left_child", "right_child"}


def slim(node):
    """Drop training-only fields (gains, counts, weights) the TS evaluator never reads."""
    if "leaf_value" in node:
        return {"leaf_value": node["leaf_value"]}
    out = {k: v for k, v in node.items() if k in KEEP_SPLIT}
    out["left_child"] = slim(node["left_child"])
    out["right_child"] = slim(node["right_child"])
    return out


def export(booster):
    d = booster.dump_model()
    keep = {k: d[k] for k in ("name", "version", "num_class", "num_tree_per_iteration", "label_index", "max_feature_idx", "objective", "feature_names")}
    keep["tree_info"] = [{"tree_index": t["tree_index"], "tree_structure": slim(t["tree_structure"])} for t in d["tree_info"]]
    return keep


def fit(X, y, names):
    m = lgb.LGBMClassifier(**PARAMS)
    m.fit(X, y, feature_name=names)
    return m


def inner_folds(groups, k=4):
    uniq = sorted(set(groups), key=lambda g: hash_str(g))
    gfold = {g: i % k for i, g in enumerate(uniq)}
    return np.array([gfold[g] for g in groups])


def hash_str(s):
    h = 2166136261
    for ch in s:
        h ^= ord(ch)
        h = (h * 16777619) & 0xFFFFFFFF
    return h


def choose_tau(proba, y):
    conf = proba.max(1)
    pred = proba.argmax(1)
    for tau in TAU_GRID:
        keep = conf >= tau
        if keep.sum() == 0:
            break
        if (pred[keep] == y[keep]).mean() >= TARGET_AUTO_ACCURACY:
            return float(tau)
    return float(TAU_GRID[-1])


def oof_proba(X, y, groups, names, k=4):
    f = inner_folds(groups, k)
    P = np.zeros((len(y), 3))
    for i in range(k):
        tr, te = f != i, f == i
        P[te] = fit(X[tr], y[tr], names).predict_proba(X[te])
    return P


def cosine_thresholds(cos, y):
    """Grid search two thresholds on cos_sr: >= hi -> correct, >= lo -> partial, else incorrect."""
    best = (-1, 0.7, 0.5)
    grid = np.round(np.arange(0.2, 0.96, 0.01), 2)
    for hi in grid:
        for lo in grid[grid <= hi]:
            pred = np.where(cos >= hi, 0, np.where(cos >= lo, 1, 2))
            acc = (pred == y).mean()
            if acc > best[0]:
                best = (acc, hi, lo)
    return best[1], best[2]


def main():
    rows, X, y, groups, folds = load()
    names = feature_names()
    assert len(names) == X.shape[1], (len(names), X.shape)
    (OUT / "models").mkdir(parents=True, exist_ok=True)
    (OUT / "predictions").mkdir(parents=True, exist_ok=True)

    oof = np.zeros((len(y), 3))
    taus = {}
    cos_pred = np.zeros(len(y), dtype=int)
    lr_proba = np.zeros((len(y), 3))
    importances = np.zeros(len(names))
    for k in sorted(set(folds)):
        tr, te = folds != k, folds == k
        # Inner CV on the training folds only -> review threshold for this outer fold.
        inner = oof_proba(X[tr], y[tr], groups[tr], names)
        taus[int(k)] = choose_tau(inner, y[tr])
        model = fit(X[tr], y[tr], names)
        oof[te] = model.predict_proba(X[te])
        importances += model.booster_.feature_importance(importance_type="gain")
        dump = export(model.booster_)
        dump["class_names"] = CLASSES
        dump["review_threshold"] = taus[int(k)]
        dump["model_version"] = f"gbdt-fold{k}"
        (OUT / "models" / f"fold-{k}.json").write_text(json.dumps(dump))
        # Baselines, fit on the same training folds.
        hi, lo = cosine_thresholds(X[tr, 0], y[tr])
        cos = X[te, 0]
        cos_pred[te] = np.where(cos >= hi, 0, np.where(cos >= lo, 1, 2))
        lr = make_pipeline(StandardScaler(), LogisticRegression(max_iter=2000, C=1.0))
        lr.fit(X[tr], y[tr])
        lr_proba[te] = lr.predict_proba(X[te])

    with open(OUT / "oof-semantic.jsonl", "w") as f:
        for r, p, fold in zip(rows, oof, folds):
            f.write(json.dumps({"id": r["id"], "fold": int(fold), "proba": p.tolist(), "tau": taus[int(fold)]}) + "\n")
    with open(OUT / "predictions" / "baseline-cosine.jsonl", "w") as f:
        for r, c, x in zip(rows, cos_pred, X):
            f.write(json.dumps({"id": r["id"], "arm": "baseline-cosine", "verdict": CLASSES[c], "score": [100, 50, 0][c], "confidence": float(x[0])}) + "\n")
    with open(OUT / "predictions" / "baseline-logreg.jsonl", "w") as f:
        for r, p in zip(rows, lr_proba):
            c = int(p.argmax())
            f.write(json.dumps({"id": r["id"], "arm": "baseline-logreg", "verdict": CLASSES[c], "score": round(100 * p[0] + 50 * p[1]), "confidence": float(p.max())}) + "\n")

    acc = (oof.argmax(1) == y).mean()
    print(f"OOF 3-way accuracy (python reference): {acc:.3f}  taus per fold: {taus}")
    print(f"cosine baseline accuracy: {(cos_pred == y).mean():.3f}  logreg accuracy: {(lr_proba.argmax(1) == y).mean():.3f}")

    # Final model on all data; threshold from grouped 5-fold OOF over all data.
    all_oof = oof_proba(X, y, groups, names, k=5)
    tau = choose_tau(all_oof, y)
    final = fit(X, y, names)
    dump = export(final.booster_)
    dump["class_names"] = CLASSES
    dump["review_threshold"] = tau
    dump["model_version"] = "gbdt-semantic-v1"
    dump["training"] = {
        "items": int(len(y)),
        "params": PARAMS,
        "target_auto_accuracy": TARGET_AUTO_ACCURACY,
        "features_file": FEATURES.name,
    }
    out = ROOT / "src/grader/models"
    out.mkdir(parents=True, exist_ok=True)
    (out / "gbdt-semantic.json").write_text(json.dumps(dump))
    imp = sorted(zip(names, importances / importances.sum()), key=lambda t: -t[1])
    (OUT / "feature-importance.json").write_text(json.dumps([{"feature": n, "gain_share": float(v)} for n, v in imp], indent=1))
    print(f"final model: review_threshold={tau}; top features: " + ", ".join(f"{n} {v:.2f}" for n, v in imp[:6]))


if __name__ == "__main__":
    main()
