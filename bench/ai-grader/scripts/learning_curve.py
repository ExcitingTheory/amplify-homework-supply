"""
Learning curve for the semantic decision model: how out-of-fold accuracy
changes with the number of labeled training items. Same features, same fixed
hyperparameters, same outer folds; only the training subset shrinks
(whole groups are subsampled, 5 seeds per fraction).
Writes out/learning-curve.json.
"""
import json
import random
from pathlib import Path

import numpy as np

from train_gbdt import CLASSES, OUT, feature_names, fit, load

FRACTIONS = [0.2, 0.4, 0.6, 0.8, 1.0]
SEEDS = [1, 2, 3, 4, 5]


def main():
    rows, X, y, groups, folds = load()
    names = feature_names()
    results = []
    for frac in FRACTIONS:
        accs, pass_accs, ns = [], [], []
        for seed in SEEDS if frac < 1.0 else [0]:
            pred = np.zeros(len(y), dtype=int)
            n_train = []
            for k in sorted(set(folds)):
                tr_idx = np.where(folds != k)[0]
                te = folds == k
                tr_groups = sorted(set(groups[tr_idx]))
                rng = random.Random(seed * 100 + int(k))
                keep = set(rng.sample(tr_groups, max(2, round(frac * len(tr_groups)))))
                sel = np.array([i for i in tr_idx if groups[i] in keep])
                if len(set(y[sel])) < 3:
                    continue
                n_train.append(len(sel))
                pred[te] = fit(X[sel], y[sel], names).predict_proba(X[te]).argmax(1)
            accs.append(float((pred == y).mean()))
            pass_accs.append(float(((pred == 0) == (y == 0)).mean()))
            ns.append(float(np.mean(n_train)))
        results.append({"fraction": frac, "train_items": float(np.mean(ns)), "accuracy": float(np.mean(accs)), "accuracy_sd": float(np.std(accs)), "pass_accuracy": float(np.mean(pass_accs))})
        print(results[-1])
    (OUT / "learning-curve.json").write_text(json.dumps(results, indent=1))


if __name__ == "__main__":
    main()
