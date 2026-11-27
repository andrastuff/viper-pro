type Json = Record<string, unknown>;

// Gemini function declarations accept only an OpenAPI subset; JSON Schema extras make the API answer HTTP 400.
const ALLOWED = new Set(["type", "format", "description", "nullable", "enum", "items", "properties", "required",
  "minItems", "maxItems", "minimum", "maximum", "minLength", "maxLength", "pattern", "title", "anyOf"]);

const SANITIZED_CACHE = new WeakMap<object, Json>();

function isObject(value: unknown): value is Json { return !!value && typeof value === "object" && !Array.isArray(value); }

function normalizeType(source: Json, out: Json) {
  const type = source.type;
  if (Array.isArray(type)) {
    const names = type.filter((item): item is string => typeof item === "string" && item !== "null");
    if (type.includes("null")) out.nullable = true;
    if (names[0]) out.type = names[0];
  } else if (typeof type === "string") out.type = type;
}

function applyAnyOf(value: readonly unknown[], out: Json, depth: number) {
  const variants = value.filter(item => !(isObject(item) && item.type === "null"));
  if (variants.length !== value.length) out.nullable = true;
  if (variants.length === 1) Object.assign(out, sanitizeNode(variants[0], depth + 1));
  else if (variants.length) out.anyOf = variants.map(item => sanitizeNode(item, depth + 1));
}

function copySchemaField(key: string, value: unknown, out: Json, depth: number) {
  if (key === "properties" && isObject(value)) {
    out.properties = Object.fromEntries(Object.entries(value).map(([name, child]) => [name, sanitizeNode(child, depth + 1)]));
    return;
  }
  if (key === "items") { out.items = sanitizeNode(value, depth + 1); return; }
  if (key === "anyOf" && Array.isArray(value)) { applyAnyOf(value, out, depth); return; }
  if (key === "enum" && Array.isArray(value)) { out.enum = value.map(String); return; }
  if (key === "required" && Array.isArray(value)) { out.required = value.filter(item => typeof item === "string"); return; }
  out[key] = value;
}

function finalizeObjectShape(out: Json) {
  if (out.type === undefined && out.anyOf === undefined) out.type = out.properties ? "object" : "string";
  if (out.type === "object" && !out.properties) out.properties = {};
  if (isObject(out.properties) && Array.isArray(out.required)) {
    const props = out.properties as Json;
    const required = (out.required as string[]).filter(name => name in props);
    if (required.length) out.required = required;
    else delete out.required;
  }
}

function sanitizeNode(schema: unknown, depth: number): Json {
  if (!isObject(schema) || depth > 12) return { type: "object" };
  const out: Json = {};
  normalizeType(schema, out);
  if ("const" in schema && !("enum" in schema)) out.enum = [schema.const];
  for (const [key, value] of Object.entries(schema)) {
    if (ALLOWED.has(key) && key !== "type") copySchemaField(key, value, out, depth);
  }
  finalizeObjectShape(out);
  return out;
}

/** Convert a JSON Schema into the subset accepted by Gemini function declarations (cached by schema reference). */
export function sanitizeSchema(schema: unknown, depth = 0): Json {
  if (depth === 0 && isObject(schema)) {
    const cached = SANITIZED_CACHE.get(schema);
    if (cached) return cached;
    const sanitized = sanitizeNode(schema, 0);
    SANITIZED_CACHE.set(schema, sanitized);
    return sanitized;
  }
  return sanitizeNode(schema, depth);
}
