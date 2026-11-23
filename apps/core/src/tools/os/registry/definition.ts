import { z } from "zod";
export function define<T extends z.ZodRawShape>(name: string, description: string, fields: T, readOnly: boolean,
  run: (args: z.infer<z.ZodObject<T>>, signal?: AbortSignal) => Promise<unknown>) {
  const schema = z.object(fields).strict();
  return { name, description, schema, readOnly, invoke: (input: unknown, signal?: AbortSignal) => run(schema.parse(input), signal) };
}
export const location = z.string().min(1).max(4096);
export const digest = z.string().regex(/^[0-9a-f]{64}$/).optional();
