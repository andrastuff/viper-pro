import dns from "node:dns/promises";
import net from "node:net";
export class BlockedUrlError extends Error { constructor(message: string) { super(message); this.name = "BlockedUrlError"; } }
export interface GuardOptions { allowPrivateForTesting?: boolean | undefined }
const v4 = new net.BlockList(), v6 = new net.BlockList(), globalV6 = new net.BlockList();
for (const [ip, prefix] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 3]] as const) v4.addSubnet(ip, prefix, "ipv4");
globalV6.addSubnet("2000::", 3, "ipv6");
for (const [ip, prefix] of [["2001::", 32], ["2001:db8::", 32], ["2002::", 16]] as const) v6.addSubnet(ip, prefix, "ipv6");
export function isPrivateIp(ip: string) {
  if (net.isIPv4(ip)) return v4.check(ip, "ipv4");
  if (!net.isIPv6(ip)) return true;
  return !globalV6.check(ip, "ipv6") || v6.check(ip, "ipv6");
}
export async function checkUrl(url: string, options: GuardOptions = {}) { return (await resolveTarget(url, options)).url.href; }
export async function resolveTarget(raw: string, options: GuardOptions = {}) {
  const url = parseUrl(raw), host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!options.allowPrivateForTesting) checkHost(host);
  const family = net.isIP(host);
  const addresses = family ? [{ address: host, family }] : await dns.lookup(host, { all: true });
  if (!addresses.length) throw new BlockedUrlError("DNS returned no addresses");
  if (!options.allowPrivateForTesting && addresses.some(record => isPrivateIp(record.address))) throw new BlockedUrlError("Non-public network target blocked");
  return { url, address: addresses[0]!.address, family: addresses[0]!.family };
}
function parseUrl(raw: string) {
  let url: URL; try { url = new URL(raw); } catch { throw new BlockedUrlError("Malformed URL"); }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new BlockedUrlError("Only HTTP/HTTPS protocols are permitted");
  if (url.username || url.password) throw new BlockedUrlError("URL credentials are not permitted");
  return url;
}
function checkHost(host: string) {
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) throw new BlockedUrlError("Local/internal host blocked");
}
