---
name: kaggle-competitions
description: "Systematic workflow for Kaggle and data science competitions: EDA, validation strategy, leakage prevention, GBDTs, ensembling, and submission tracking."
version: 1.0.0
tags: [data-science, machine-learning, kaggle, tabular, cross-validation, modeling]
parameters:
  type: object
  properties: {}
---

# Kaggle Competitions & Tabular ML Workflow

A disciplined, leak-free competitive machine learning framework for Kaggle, competitive data science, and production tabular benchmarks.

## The Iron Rule of Competitive ML

```
TRUST YOUR LOCAL CROSS-VALIDATION OVER THE PUBLIC LEADERBOARD.
```

Public leaderboards evaluate only 20-30% of the test set. Overfitting to public LB feedback leads to catastrophic leaderboard shakeup. A leak-free, properly aligned local CV scheme is the only reliable signal.

## Workflow Phases

### Phase 1: Problem Understanding & Metric Alignment
- Read competition description, data dictionary, and evaluation metric.
- Map evaluation metric to optimization loss (e.g. Log Loss, ROC-AUC, Multi-class Log Loss, Macro F1, Quadratic Weighted Kappa).
- Identify target distribution, missing values, and any grouping/temporal structures.

### Phase 2: Leak-Free Validation Strategy
- **Stratified K-Fold**: For standard classification (preserves class ratios across folds).
- **Group K-Fold**: When samples from the same entity (user, patient, store) appear across multiple rows.
- **TimeSeriesSplit**: When test data is strictly in the future relative to training data.
- Refer to `references/tabular-classification.md` for specific CV decision trees and rules.

### Phase 3: Exploratory Data Analysis & Integrity Check
- Run `python apps/core/skills/kaggle-competitions/scripts/cv_check.py <train.csv> --target=<target_col>` to verify:
  1. No ID column or artificial leak correlates perfectly with the target.
  2. No duplicate rows across folds.
  3. Cardinality of categoricals and missing value fractions.

### Phase 4: Feature Engineering
- Aggregate statistics (`mean`, `std`, `min`, `max`, `count`) grouped by categorical keys.
- Domain ratios and differences (e.g. `income / debt`, `price / sqft`).
- Frequency encoding for high-cardinality categoricals.
- **Strict Rule:** Target encoding and scaling MUST be fitted solely within training folds. Never fit target statistics on the full dataset before splitting!

### Phase 5: Modeling & Diversity
- Train tree-based ensembles (LightGBM, CatBoost, XGBoost) using identical CV folds.
- Generate Out-Of-Fold (OOF) predictions for every model.
- Calculate OOF metric score to track genuine progress.

### Phase 6: Ensembling & Post-Processing
- Blend diverse models: GBDTs + Neural Networks + Linear baselines.
- Use Rank Averaging for ranking metrics (ROC-AUC) or Nelder-Mead threshold tuning for F1.
- Save reproducible submission files.

## References

Consult `references/tabular-classification.md` for detailed hyperparameter recipes, categorical encoding strategies, and post-processing calibration.
