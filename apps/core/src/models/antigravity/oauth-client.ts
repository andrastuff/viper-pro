import { createHash } from "node:crypto";

interface Fingerprints { readonly clientId: string; readonly clientSecret: string }
// Fingerprints of the public OAuth application bundled in the currently tested Antigravity binary.
const KNOWN: Fingerprints = {
  clientId: "bf00c418024ba6bf606ccdc37120976e41bc429dd1d46ecf16a729aa532626ea",
  clientSecret: "1d2f041093fd95aa8995a038c711d50a7960da09a505381c09a745d6ad0ecc60",
};
const digest = (value: string) => createHash("sha256").update(value).digest("hex");

/** Extract public application credentials only; reject unknown versions rather than guessing a client pair. */
export function extractOAuthClient(binary: Uint8Array, fingerprints: Fingerprints = KNOWN) {
  if (binary.byteLength === 0 || binary.byteLength > 256 * 1024 * 1024) throw new Error("Antigravity application binary unavailable");
  const text = Buffer.from(binary).toString("latin1");
  const ids = text.match(/[0-9]{6,}-[a-z0-9]{20,}\.apps\.googleusercontent\.com/g) ?? [];
  const secrets = text.match(/GOCSPX-[A-Za-z0-9_-]{28}/g) ?? [];
  const clientId = ids.find(value => digest(value) === fingerprints.clientId);
  const clientSecret = secrets.find(value => digest(value) === fingerprints.clientSecret);
  if (!clientId || !clientSecret) throw new Error("Antigravity OAuth client version is unsupported");
  return { clientId, clientSecret };
}
