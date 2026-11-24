# Tabular Classification Best Practices & Leakage Prevention

This reference guide documents proven architectures, cross-validation schemes, and guardrails for competitive tabular classification.

---

## 1. The Cardinal Sins of Tabular ML

### Sin #1: Fit on Train + Validation Together
- **Symptom:** Unrealistic validation scores (e.g., 0.99 AUC locally, drops to 0.72 on test).
- **Cause:** Preprocessing steps (imputer, scaler, target encoder, feature selector) called `.fit()` on the entire dataset before splitting folds.
- **Remedy:** Always use `sklearn.pipeline.Pipeline` or calculate transformations strictly inside each fold loop:
  ```python
  for fold, (train_idx, val_idx) in enumerate(cv.split(X, y)):
      X_tr, y_tr = X.iloc[train_idx], y.iloc[train_idx]
      X_va, y_val = X.iloc[val_idx], y.iloc[val_idx]
      
      # Fit encoders ONLY on train fold
      encoder.fit(X_tr, y_tr)
      X_tr_enc = encoder.transform(X_tr)
      X_va_enc = encoder.transform(X_va)
  ```

### Sin #2: Out-Of-Fold (OOF) Target Encoding Leakage
- When creating mean target encoding, using target values of the same sample causes target leakage.
- Always use smooth target encoding with additive smoothing:
  $$\hat{y} = \frac{n \cdot \bar{y}_c + m \cdot \bar{y}_{global}}{n + m}$$
  where $m$ is smoothing weight.

### Sin #3: Leaking Future or Identity Columns
- Columns like `id`, `row_num`, `user_id`, or incremental transaction identifiers can encode target order or time leaks.
- Always exclude IDs from feature matrices.

---

## 2. Model Archetypes & Hyperparameters

### LightGBM (The Fast Baseline)
- Best for speed, large datasets, and native categorical support.
- Key parameters:
  - `objective`: `'binary'` or `'multiclass'`
  - `learning_rate`: `0.03` to `0.05`
  - `num_leaves`: `31` to `63` (keep $\le 2^{\text{max\_depth}}$)
  - `colsample_bytree` / `feature_fraction`: `0.7` to `0.85`
  - `subsample` / `bagging_fraction`: `0.7` to `0.85`
  - `min_child_samples`: `20` to `50` (prevents leaf overfitting)

### CatBoost (The Categorical King)
- Best for tabular datasets with heavy categorical features or text.
- Key parameters:
  - `loss_function`: `'Logloss'` or `'MultiClass'`
  - `depth`: `6` to `8`
  - `l2_leaf_reg`: `3` to `10`
  - `learning_rate`: `0.03` to `0.08`
  - `cat_features`: list of categorical column indices

### XGBoost (The Robust Generalizer)
- Key parameters:
  - `tree_method`: `'hist'`
  - `max_depth`: `5` to `7`
  - `subsample`: `0.8`
  - `colsample_bytree`: `0.8`

---

## 3. Cross-Validation Schemes

| Scenario | Recommended CV | Rationale |
|---|---|---|
| Standard I.I.D. samples | `StratifiedKFold(n_splits=5, shuffle=True, random_state=42)` | Maintains exact target ratio per fold |
| Repeated observations per user/entity | `GroupKFold(n_splits=5)` or `StratifiedGroupKFold` | Prevents entity leakage across train/val |
| Time-series or timestamped data | `TimeSeriesSplit` or rolling window split | Prevents training on future events |

---

## 4. Post-Processing & Calibration

- **Probability Calibration**: When predicting log-loss, calibrate predicted probabilities using `CalibratedClassifierCV(method='isotonic')` on OOF predictions.
- **Threshold Optimization**: For binary classification under F1 or MCC metric, do not default to `0.5`. Optimize the decision threshold on OOF predictions using Nelder-Mead or a 1D grid search over `[0.01, 0.99]`.
