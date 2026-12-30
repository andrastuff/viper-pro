import net from "node:net";
import tls from "node:tls";
import { multipartMessage, type EmailAttachment } from "./mime.js";

export interface SmtpConfig {
  readonly host: string;
  readonly port: number;
  readonly secure: boolean;
  readonly user: string;
  readonly pass: string;
  readonly from: string;
}

export interface EmailMessage {
  readonly to: string;
  readonly subject: string;
  readonly body: string;
  readonly replyTo?: string | undefined;
  readonly attachments?: readonly EmailAttachment[] | undefined;
}

export interface SmtpSocket {
  write(chunk: string): void;
  end(): void;
  destroy(): void;
  on(event: "data", listener: (data: Buffer) => void): this;
  on(event: "error", listener: (err: Error) => void): this;
  on(event: "close", listener: () => void): this;
  setTimeout(ms: number, cb: () => void): void;
}

export interface SmtpDeps {
  readonly connectPlain?: (port: number, host: string) => Promise<SmtpSocket>;
  readonly connectTls?: (port: number, host: string, existing?: SmtpSocket) => Promise<SmtpSocket>;
}

const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const SMTP_TIMEOUT_MS = 15_000;

export function stripCrlf(value: string): string {
  return value.replace(/[\r\n]+/g, " ").trim();
}

export function extractEmailAddress(raw: string): string {
  const cleaned = stripCrlf(raw);
  const bracket = cleaned.match(/<([^<>]+)>/);
  return (bracket?.[1] ?? cleaned).trim();
}

export function validateEmailAddress(raw: string): string {
  const addr = extractEmailAddress(raw);
  if (!EMAIL_RE.test(addr) || addr.length > 254) {
    throw new Error(`Invalid email address: ${raw.slice(0, 60)}`);
  }
  return addr;
}

export function dotStuffBody(text: string): string {
  return text.replace(/\r?\n/g, "\r\n").replace(/(^|\r\n)\./g, "$1..");
}

function defaultConnectPlain(port: number, host: string): Promise<SmtpSocket> {
  return new Promise((resolve, reject) => {
    const sock = net.connect({ port, host });
    const onErr = (err: Error) => reject(err);
    sock.once("error", onErr);
    sock.once("connect", () => { sock.off("error", onErr); resolve(sock); });
  });
}

function defaultConnectTls(port: number, host: string, existing?: SmtpSocket): Promise<SmtpSocket> {
  return new Promise((resolve, reject) => {
    const sock = existing
      ? tls.connect({ socket: existing as net.Socket, servername: host })
      : tls.connect({ port, host, servername: host });
    const onErr = (err: Error) => reject(err);
    sock.once("error", onErr);
    sock.once("secureConnect", () => { sock.off("error", onErr); resolve(sock); });
  });
}

class SmtpSession {
  private buffer = "";
  private waiter: ((res: { code: number; lines: string[] }) => void) | null = null;
  private rejecter: ((err: Error) => void) | null = null;
  private readonly pendingLines: string[] = [];

  constructor(private sock: SmtpSocket) {
    this.bind(sock);
  }

  private bind(sock: SmtpSocket) {
    sock.setTimeout(SMTP_TIMEOUT_MS, () => { if (this.sock === sock) this.fail(new Error("SMTP connection timed out")); });
    sock.on("data", (chunk) => { if (this.sock === sock) this.onData(chunk.toString("utf8")); });
    sock.on("error", (err) => { if (this.sock === sock) this.fail(err); });
    sock.on("close", () => { if (this.sock === sock) this.fail(new Error("SMTP connection closed unexpectedly")); });
  }

  rebindTls(upgraded: SmtpSocket) {
    this.buffer = "";
    this.pendingLines.length = 0;
    this.sock = upgraded;
    this.bind(upgraded);
  }

  private fail(err: Error) {
    const rej = this.rejecter;
    this.waiter = null;
    this.rejecter = null;
    rej?.(err);
  }

  private onData(text: string) {
    this.buffer += text;
    let idx = this.buffer.indexOf("\n");
    while (idx !== -1) {
      const line = this.buffer.slice(0, idx).replace(/\r$/, "");
      this.buffer = this.buffer.slice(idx + 1);
      this.handleLine(line);
      idx = this.buffer.indexOf("\n");
    }
  }

  private handleLine(line: string) {
    if (!line) return;
    this.pendingLines.push(line);
    const match = line.match(/^(\d{3})([ -])/);
    if (match && match[2] === " " && this.waiter) {
      const lines = this.pendingLines.splice(0, this.pendingLines.length);
      const resolve = this.waiter;
      this.waiter = null;
      this.rejecter = null;
      resolve({ code: Number(match[1]), lines });
    }
  }

  readReply(): Promise<{ code: number; lines: string[] }> {
    return new Promise((resolve, reject) => {
      this.waiter = resolve;
      this.rejecter = reject;
    });
  }

  async command(line: string, ...okCodes: number[]): Promise<string[]> {
    this.sock.write(`${line}\r\n`);
    const res = await this.readReply();
    if (!okCodes.includes(res.code)) {
      throw new Error(`SMTP error (${res.code}): ${res.lines.join(" | ").slice(0, 200)}`);
    }
    return res.lines;
  }

  writeRaw(raw: string) { this.sock.write(raw); }
  close() { try { this.sock.end(); } catch {} }
}

async function authenticate(session: SmtpSession, caps: readonly string[], user: string, pass: string) {
  const joined = caps.join(" ").toUpperCase();
  if (joined.includes("AUTH") && joined.includes("PLAIN")) {
    const token = Buffer.from(`\u0000${user}\u0000${pass}`, "utf8").toString("base64");
    await session.command(`AUTH PLAIN ${token}`, 235);
    return;
  }
  await session.command("AUTH LOGIN", 334);
  await session.command(Buffer.from(user, "utf8").toString("base64"), 334);
  await session.command(Buffer.from(pass, "utf8").toString("base64"), 235);
}

function buildMimePayload(config: SmtpConfig, msg: EmailMessage, fromAddr: string, toAddr: string): string {
  const fromHeader = stripCrlf(config.from) || fromAddr;
  const parts = msg.attachments?.length ? multipartMessage(msg.body, msg.attachments) : undefined;
  const headers = [
    `From: ${fromHeader}`,
    `To: ${toAddr}`,
    ...(msg.replyTo ? [`Reply-To: ${validateEmailAddress(msg.replyTo)}`] : []),
    `Subject: ${stripCrlf(msg.subject)}`,
    `Date: ${new Date().toUTCString()}`,
    "MIME-Version: 1.0",
    ...(parts ? parts.headers : ["Content-Type: text/plain; charset=utf-8", "Content-Transfer-Encoding: 8bit"]),
  ];
  return `${headers.join("\r\n")}\r\n\r\n${parts ? parts.content : dotStuffBody(msg.body)}\r\n.\r\n`;
}

/** Loopback relays never leave the machine, so plain AUTH there cannot be sniffed on the network. */
const isLoopback = (host: string) => /^(localhost|127(?:\.\d{1,3}){3}|::1|\[::1\])$/i.test(host.trim());

async function negotiateSession(config: SmtpConfig, deps: SmtpDeps): Promise<{ session: SmtpSession; caps: string[]; encrypted: boolean }> {
  const connectPlain = deps.connectPlain ?? defaultConnectPlain;
  const connectTls = deps.connectTls ?? defaultConnectTls;
  const sock = config.secure ? await connectTls(config.port, config.host) : await connectPlain(config.port, config.host);
  const session = new SmtpSession(sock);
  const greet = await session.readReply();
  if (greet.code !== 220) throw new Error(`SMTP greeting rejected (${greet.code})`);
  let caps = await session.command("EHLO viper.local", 250);
  let encrypted = config.secure === true;
  if (!encrypted && caps.some(line => line.toUpperCase().includes("STARTTLS"))) {
    await session.command("STARTTLS", 220);
    session.rebindTls(await connectTls(config.port, config.host, sock));
    caps = await session.command("EHLO viper.local", 250);
    encrypted = true;
  }
  return { session, caps, encrypted };
}

export async function sendSmtpEmail(config: SmtpConfig, msg: EmailMessage, deps: SmtpDeps = {}): Promise<{ ok: true; to: string }> {
  const fromAddr = validateEmailAddress(config.from || config.user);
  const toAddr = validateEmailAddress(msg.to);
  const { session, caps, encrypted } = await negotiateSession(config, deps);
  try {
    if (config.user && config.pass) {
      // Review 2026-11-30: a stripped STARTTLS advertisement used to make AUTH go out in clear text.
      if (!encrypted && !isLoopback(config.host)) throw new Error("SMTP server did not offer STARTTLS; refusing to send credentials unencrypted (use port 465 / secure, or a server with STARTTLS)");
      await authenticate(session, caps, config.user, config.pass);
    }
    await session.command(`MAIL FROM:<${fromAddr}>`, 250);
    await session.command(`RCPT TO:<${toAddr}>`, 250, 251);
    await session.command("DATA", 354);
    session.writeRaw(buildMimePayload(config, msg, fromAddr, toAddr));
    const done = await session.readReply();
    if (done.code !== 250) throw new Error(`SMTP message rejected (${done.code}): ${done.lines.join(" ")}`);
    await session.command("QUIT", 221, 250).catch(() => undefined);
    return { ok: true, to: toAddr };
  } finally {
    session.close();
  }
}
