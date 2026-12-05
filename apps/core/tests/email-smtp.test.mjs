import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { SecretBox } from "../src/auth/crypto.ts";
import { dotStuffBody, sendSmtpEmail, stripCrlf, validateEmailAddress } from "../src/channels/email/smtp.ts";
import { EmailStore } from "../src/channels/email/store.ts";

class FakeSocket extends EventEmitter {
  sent = [];
  ended = false;
  destroyed = false;
  constructor(responder) {
    super();
    this.responder = responder;
  }
  setTimeout(_ms, _cb) {}
  write(chunk) {
    this.sent.push(chunk);
    setTimeout(() => this.responder(chunk, this), 1);
  }
  end() { this.ended = true; }
  destroy() { this.destroyed = true; }
}

test("SMTP validation strips CRLF, checks emails, and dot-stuffs lines", () => {
  assert.equal(stripCrlf("Subj\r\nBcc: evil@x.com"), "Subj Bcc: evil@x.com");
  assert.equal(validateEmailAddress("Viper <bot@example.com>"), "bot@example.com");
  assert.throws(() => validateEmailAddress("not-an-email"), /Invalid email/);
  assert.equal(dotStuffBody("hi\n.hidden\nbye"), "hi\r\n..hidden\r\nbye");
});

test("sendSmtpEmail negotiates STARTTLS, AUTH PLAIN, and sends MIME body", async () => {
  const commands = [];
  let inData = false;
  const makeResponder = () => (chunk, sock) => {
    const line = chunk.trimEnd();
    commands.push(line);
    if (line.startsWith("EHLO")) {
      sock.emit("data", Buffer.from("250-smtp.example.com\r\n250-STARTTLS\r\n250 AUTH PLAIN LOGIN\r\n"));
    } else if (line === "STARTTLS") {
      sock.emit("data", Buffer.from("220 Ready to start TLS\r\n"));
    } else if (line.startsWith("AUTH PLAIN")) {
      sock.emit("data", Buffer.from("235 Authentication successful\r\n"));
    } else if (line.startsWith("MAIL FROM") || line.startsWith("RCPT TO")) {
      sock.emit("data", Buffer.from("250 OK\r\n"));
    } else if (line === "DATA") {
      inData = true;
      sock.emit("data", Buffer.from("354 End data with .\r\n"));
    } else if (inData && chunk.includes("\r\n.\r\n")) {
      inData = false;
      sock.emit("data", Buffer.from("250 Queued\r\n"));
    } else if (line === "QUIT") {
      sock.emit("data", Buffer.from("221 Bye\r\n"));
    }
  };

  let upgraded = false;
  const res = await sendSmtpEmail(
    { host: "smtp.example.com", port: 587, secure: false, user: "u@example.com", pass: "secret", from: "u@example.com" },
    { to: "dest@example.com", subject: "Laporan\r\nHarian", body: "Halo.\n.Ini baris bertitik" },
    {
      connectPlain: async () => {
        const s = new FakeSocket(makeResponder());
        setTimeout(() => s.emit("data", Buffer.from("220 smtp.example.com ESMTP\r\n")), 2);
        return s;
      },
      connectTls: async () => {
        upgraded = true;
        return new FakeSocket(makeResponder());
      },
    },
  );

  assert.deepEqual(res, { ok: true, to: "dest@example.com" });
  assert.equal(upgraded, true);
  assert.ok(commands.some(c => c.startsWith("AUTH PLAIN ")));
  assert.ok(commands.some(c => c.includes("Subject: Laporan Harian") && c.includes("\r\n..Ini baris bertitik")));
});

test("EmailStore seals credentials at rest, hides password in status, and supports disconnect", async () => {
  const settings = new Map();
  const store = {
    setting: async (k) => settings.get(k) ?? null,
    saveSetting: async (k, v) => { settings.set(k, v); },
    owner: async () => null,
  };
  const emails = new EmailStore(store, new SecretBox(Buffer.alloc(32, 7)), {});
  assert.equal((await emails.status("acc-1")).connected, false);

  const saved = await emails.save("acc-1", {
    host: "smtp.gmail.com", port: 465, secure: true, user: "a@gmail.com", pass: "app-pass-123", from: "a@gmail.com", defaultRecipient: "b@gmail.com",
  });
  assert.equal(saved.connected, true);
  assert.equal(saved.hasPassword, true);
  assert.ok(!JSON.stringify(saved).includes("app-pass-123"));
  assert.ok(!settings.get("email.smtp.acc-1")?.includes("app-pass-123"));

  const cleared = await emails.disconnect("acc-1");
  assert.equal(cleared.connected, false);
});

test("credentials are never sent in clear text: a stripped STARTTLS to a remote server is refused, a loopback relay is allowed", async () => {
  const run = async (host) => {
    const commands = [];
    const responder = (chunk, sock) => {
      const line = chunk.trimEnd();
      commands.push(line);
      if (line.startsWith("EHLO")) sock.emit("data", Buffer.from("250-relay\r\n250 AUTH PLAIN LOGIN\r\n")); // no STARTTLS
      else if (line.startsWith("AUTH PLAIN")) sock.emit("data", Buffer.from("235 OK\r\n"));
      else if (line.startsWith("MAIL FROM") || line.startsWith("RCPT TO")) sock.emit("data", Buffer.from("250 OK\r\n"));
      else if (line === "DATA") sock.emit("data", Buffer.from("354 Go\r\n"));
      else if (chunk.includes("\r\n.\r\n")) sock.emit("data", Buffer.from("250 Queued\r\n"));
      else if (line === "QUIT") sock.emit("data", Buffer.from("221 Bye\r\n"));
    };
    const deps = { connectPlain: async () => { const s = new FakeSocket(responder); setTimeout(() => s.emit("data", Buffer.from("220 ready\r\n")), 2); return s; },
      connectTls: async () => { throw new Error("no TLS in this test"); } };
    const config = { host, port: 587, secure: false, user: "u@example.com", pass: "secret", from: "u@example.com" };
    const result = await sendSmtpEmail(config, { to: "dest@example.com", subject: "s", body: "b" }, deps).catch((error) => error);
    return { result, auth: commands.some((c) => c.startsWith("AUTH")) };
  };
  const remote = await run("smtp.example.com");
  assert.match(String(remote.result.message), /refusing to send credentials unencrypted/);
  assert.equal(remote.auth, false, "no AUTH line ever went out");
  const local = await run("127.0.0.1");
  assert.deepEqual(local.result, { ok: true, to: "dest@example.com" });
  assert.equal(local.auth, true);
});
