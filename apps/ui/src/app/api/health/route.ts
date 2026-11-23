/** Identifies the UI for the launcher, independently of core readiness. */
export function GET(): Response {
  return Response.json({ service: "viper-pro-ui" }, { headers: { "Cache-Control": "no-store" } });
}
