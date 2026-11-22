import fs from "node:fs/promises";
import type { PageSnapshot } from "../session/snapshot.js";

export interface VisionDescription {
  readonly summary: string;
  readonly visualElements: readonly string[];
  readonly isLoggedIn: boolean;
  readonly source: "model" | "heuristic";
}

async function callGeminiVision(imageBase64: string, apiKey: string): Promise<string | null> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${apiKey}`;
  const payload = {
    contents: [{
      parts: [
        { text: "Describe this web page screenshot concisely in 2-3 sentences: layout, key headings, any visible errors or tables, and whether the page shows a logged-in dashboard or a login form." },
        { inline_data: { mime_type: "image/png", data: imageBase64 } },
      ],
    }],
  };
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) return null;
  const data = (await res.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
  return data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || null;
}

function detectLoginState(snapshot?: PageSnapshot): boolean {
  if (!snapshot) return false;
  const hasLoginInput = snapshot.elements.some((e) => /password|username|email|masuk|login/i.test(e.name || e.selector));
  const hasUserMenu = snapshot.elements.some((e) => /logout|keluar|profile|profil|akun|dashboard/i.test(e.name || e.selector));
  return Boolean(hasUserMenu && !hasLoginInput);
}

function buildFallbackSummary(snapshot: PageSnapshot | undefined, imagePath: string, isLoggedIn: boolean): string {
  if (!snapshot) return `Screenshot disimpan di ${imagePath}`;
  const status = isLoggedIn ? "Tampak dalam keadaan login (dashboard)." : "Halaman publik/login.";
  return `Halaman "${snapshot.title}" (${snapshot.url}). Terlihat ${snapshot.elements.length} elemen interaktif. ${status}`;
}

async function tryModelVision(imagePath: string, geminiKey?: string): Promise<string | null> {
  if (!geminiKey) return null;
  try {
    const buffer = await fs.readFile(imagePath);
    return await callGeminiVision(buffer.toString("base64"), geminiKey);
  } catch {
    return null;
  }
}

export async function describeScreenshot(
  imagePath: string,
  snapshot?: PageSnapshot,
): Promise<VisionDescription> {
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  const modelSummary = await tryModelVision(imagePath, geminiKey);
  const isLoggedIn = detectLoginState(snapshot);
  const visualElements = snapshot ? snapshot.elements.slice(0, 10).map((e) => `${e.role}: ${e.name || e.ref}`) : [];
  const summary = modelSummary || buildFallbackSummary(snapshot, imagePath, isLoggedIn);

  return {
    summary,
    visualElements,
    isLoggedIn,
    source: modelSummary ? "model" : "heuristic",
  };
}
