import { NextResponse } from "next/server";
import { setupStatus } from "@/lib/auth/setup-check";

/**
 * GET /api/setup-status: the *server's* answer to "does Viper Pro still need setup?".
 *
 * The browser used to ask core directly, while proxy.ts asked core with its own cache. Two cached answers can drift
 * apart (restart, second core, reset database) and then /chat and /setup redirect to each other forever. Both sides now
 * go through setup-check.ts, so the wizard shows the same decision the guard acted on.
 *
 * 200 { needsSetup, phase?, codeRequired? }  — known answer
 * 503 { error: "unavailable" }               — core not reachable: nothing is redirected, the page reports it
 */
export async function GET(): Promise<Response> {
  const answer = await setupStatus();
  if (answer === undefined) {
    return NextResponse.json({ error: "unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
  return NextResponse.json(answer, { headers: { "Cache-Control": "no-store" } });
}