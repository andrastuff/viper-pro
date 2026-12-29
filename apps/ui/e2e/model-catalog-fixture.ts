/** Synthetic GET /api/v1/models answer in the shape the core sends. */
export const modelCatalog = {
  current: { provider: "anthropic", model: "fixture-model", effort: "medium", contextWindow: 200_000, targetWindow: 200_000 },
  providers: [{ id: "anthropic", name: "Fixture", enabled: true, customModel: false,
    models: [{ id: "fixture-model", name: "Fixture Model", description: "Synthetic", contextWindow: 200_000 }] }],
  efforts: [{ id: "medium", name: "Medium", description: "Synthetic" }],
};
