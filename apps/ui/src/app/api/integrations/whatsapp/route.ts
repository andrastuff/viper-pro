import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { NextResponse } from "next/server";
import { requireWorkspaceAccess } from "@/lib/auth/route-guard";

const BRIDGE_PORT = Number(process.env.WA_BRIDGE_PORT || 4789);
const DATA_DIR = path.join(os.homedir(), "Library", "Application Support", "viper-whatsapp");
const TOKEN_PATH = path.join(DATA_DIR, "bridge.token");
const QR_PATH = path.join(DATA_DIR, "qr.txt");
const SESSION_DIR = path.join(DATA_DIR, "session");

function readBridgeToken(): string | null {
  try {
    const token = fs.readFileSync(TOKEN_PATH, "utf8").trim();
    return token.length > 0 ? token : null;
  } catch {
    return null;
  }
}

function readRecentQr(): string | null {
  try {
    const stat = fs.statSync(QR_PATH);
    if (Date.now() - stat.mtimeMs > 3 * 60_000) return null;
    const qr = fs.readFileSync(QR_PATH, "utf8").trim();
    return qr.length > 0 ? qr : null;
  } catch {
    return null;
  }
}

function resolveWaAppDir(): string | null {
  const candidates = [
    path.resolve(process.cwd(), "../../projects/viper-whatsapp/app"),
    path.resolve(process.cwd(), "projects/viper-whatsapp/app"),
  ];
  return candidates.find((dir) => fs.existsSync(path.join(dir, "bd_saas_autoreply.js"))) ?? null;
}

async function readBridgeHealth() {
  const token = readBridgeToken();
  const hasSession = fs.existsSync(SESSION_DIR);
  const qr = readRecentQr();
  if (!token) {
    return { connected: false, bridgeOnline: false, hasSession, groupId: null, dryRun: true, uptimeSec: null, qr };
  }
  try {
    const res = await fetch(`http://127.0.0.1:${BRIDGE_PORT}/health`, {
      headers: { "x-bridge-token": token },
      signal: AbortSignal.timeout(1500),
      cache: "no-store",
    });
    if (!res.ok) {
      return { connected: false, bridgeOnline: false, hasSession, groupId: null, dryRun: true, uptimeSec: null, qr };
    }
    const json = (await res.json()) as { ok?: boolean; ready?: boolean; groupId?: string; dryRun?: boolean; uptimeSec?: number };
    return {
      connected: Boolean(json.ok && json.ready),
      bridgeOnline: Boolean(json.ok),
      hasSession,
      groupId: json.groupId ?? null,
      dryRun: json.dryRun !== false,
      uptimeSec: typeof json.uptimeSec === "number" ? json.uptimeSec : null,
      qr: json.ready ? null : qr,
    };
  } catch {
    return { connected: false, bridgeOnline: false, hasSession, groupId: null, dryRun: true, uptimeSec: null, qr };
  }
}

export async function GET(request: Request) {
  // The login QR code lets whoever scans it link a device to the WhatsApp account, so it is only shown to the signed-in owner.
  const denied = await requireWorkspaceAccess(request);
  if (denied) return denied;
  const status = await readBridgeHealth();
  return NextResponse.json({ ok: true, ...status });
}

export async function POST(req: Request) {
  const denied = await requireWorkspaceAccess(req);
  if (denied) return denied;
  const body = (await req.json().catch(() => ({}))) as { action?: string };
  const action = body.action;
  const appDir = resolveWaAppDir();

  if (action === "start_bridge") {
    const current = await readBridgeHealth();
    if (current.bridgeOnline) {
      return NextResponse.json({ ok: true, alreadyRunning: true, ...current });
    }
    if (!appDir) {
      return NextResponse.json({ ok: false, error: "WhatsApp bridge script not found" }, { status: 404 });
    }
    const child = spawn(process.execPath, [path.join(appDir, "bd_saas_autoreply.js")], {
      cwd: appDir,
      detached: true,
      stdio: "ignore",
    });
    child.unref();
    return NextResponse.json({ ok: true, started: true });
  }

  if (action === "start_qr") {
    if (!appDir) {
      return NextResponse.json({ ok: false, error: "WhatsApp login script not found" }, { status: 404 });
    }
    const child = spawn(process.execPath, [path.join(appDir, "login.js"), "login"], {
      cwd: appDir,
      detached: true,
      stdio: "ignore",
    });
    child.unref();
    return NextResponse.json({ ok: true, started: true });
  }

  return NextResponse.json({ ok: false, error: "Unsupported action" }, { status: 400 });
}
