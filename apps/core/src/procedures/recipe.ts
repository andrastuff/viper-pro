import { z } from "zod";
export const PREFIX = "[viper-procedure:v1]\n";
export const recipeSchema = z.object({
  title: z.string().trim().min(1).max(120),
  when: z.string().trim().min(1).max(400),
  steps: z.array(z.string().trim().min(1).max(400)).min(1).max(10),
  verification: z.array(z.string().trim().min(1).max(300)).min(1).max(6),
  requirements: z.array(z.string().trim().min(1).max(160)).max(12).default([]),
  limitations: z.string().max(600).default(""),
}).strict();
export type Recipe = z.infer<typeof recipeSchema>;
export function recipeText(input: unknown) {
  const recipe = recipeSchema.parse(input), text = PREFIX + JSON.stringify(recipe);
  if (Buffer.byteLength(text) > 7000) throw new Error("Procedure exceeds memory size limit");
  return text;
}
export function readRecipe(text?: string) {
  if (!text?.startsWith(PREFIX)) return undefined;
  try { return recipeSchema.parse(JSON.parse(text.slice(PREFIX.length))); } catch { return undefined; }
}
