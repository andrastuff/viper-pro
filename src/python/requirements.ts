export function requirements(values: readonly string[]) {
  if (values.length > 32) throw new Error("At most 32 package requirements per preparation");
  for (const value of values) {
    if (value.length > 160 || !/^[a-zA-Z0-9][a-zA-Z0-9._-]*(?:\[[a-zA-Z0-9_,.-]+\])?(?:(?:==|!=|>=|<=|~=|>|<)[a-zA-Z0-9.*+!-]+(?:,(?:==|!=|>=|<=|~=|>|<)[a-zA-Z0-9.*+!-]+)*)?$/.test(value)) {
      throw new Error("Invalid package requirement; use package names/version constraints, not URLs, files or pip options");
    }
  }
  if (new Set(values.map(packageName)).size !== values.length) throw new Error("Duplicate package requirement");
  return [...values];
}
export function packageName(value: string) { return value.split(/[\[<>=!~]/)[0]!.toLowerCase().replace(/[-_.]+/g, "-"); }
export function alreadyInstalled(requested: readonly string[], resolved: readonly string[], values: readonly string[]) {
  return values.every(value => requested.includes(value) || /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(value) && resolved.some(row => packageName(row) === packageName(value)));
}
export function mergeRequirements(previous: readonly string[], incoming: readonly string[]) {
  const overrides = new Set(incoming.map(packageName));
  return [...previous.filter(value => !overrides.has(packageName(value))), ...incoming].sort();
}
