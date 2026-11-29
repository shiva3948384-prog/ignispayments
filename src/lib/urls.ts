// Outbound-URL safety checks.
//
// Merchant-supplied callback/success URLs are used by the server to make
// outbound HTTP requests (webhook IPNs), so an unvalidated URL is a
// server-side request forgery (SSRF) vector — a merchant could point us at
// `http://169.254.169.254/...` (cloud metadata), `http://127.0.0.1:6379`
// (an internal service) and so on.
//
// Rules:
//   * only http:// and https:// are ever allowed;
//   * loopback / private / link-local / metadata hosts are refused.
//
// Local development and the test harness legitimately talk to 127.0.0.1, so
// private targets are permitted unless we are in production. In production set
// ALLOW_PRIVATE_WEBHOOK_URLS=true only if you really mean it.
//
// Note: this checks the URL *as written*. It does not resolve DNS, so a
// hostname that resolves to a private IP (DNS rebinding) is out of scope for
// this guard — front it with an egress proxy/firewall for defence in depth.

const ALLOW_PRIVATE =
  process.env.ALLOW_PRIVATE_WEBHOOK_URLS === "true" ||
  process.env.NODE_ENV !== "production";

const BLOCKED_HOSTS = new Set(["localhost", "metadata.google.internal"]);
const BLOCKED_HOST_SUFFIXES = [".localhost", ".local", ".internal", ".home.arpa", ".lan"];

/** True for RFC1918 / loopback / link-local / reserved IPv4 literals. */
function isPrivateV4(host: string): boolean {
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  if (a === 0 || a === 10 || a === 127) return true; // "this network", private, loopback
  if (a === 169 && b === 254) return true; // link-local (incl. cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // private
  if (a === 192 && b === 168) return true; // private
  if (a === 192 && b === 0) return true; // 192.0.0.0/24 + TEST-NET-1
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a >= 224) return true; // multicast + reserved + broadcast
  return false;
}

function isPrivateIPv6(host: string): boolean {
  const h = host.replace(/^\[/, "").replace(/\]$/, "").toLowerCase();
  if (h === "::1" || h === "::") return true;
  if (h.startsWith("fe80:") || h.startsWith("fc") || h.startsWith("fd")) return true; // link-local / ULA
  if (h.startsWith("::ffff:")) return isPrivateV4(h.slice(7)); // IPv4-mapped
  return false;
}

/**
 * True when `raw` is a URL we are willing to make outbound requests to.
 * Always requires http/https; rejects private/loopback/link-local/metadata
 * targets (except in local development, see the note at the top).
 */
export function isAllowedOutboundUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;

  const host = url.hostname.toLowerCase();
  if (!host) return false;
  if (ALLOW_PRIVATE) return true;

  if (BLOCKED_HOSTS.has(host)) return false;
  if (BLOCKED_HOST_SUFFIXES.some((s) => host.endsWith(s))) return false;

  // Bare digits / 0x… are alternate spellings of an IPv4 literal.
  if (/^\d+$/.test(host) || /^0x[0-9a-f]+$/.test(host)) return false;

  if (host.includes(":")) return !isPrivateIPv6(host);
  return !isPrivateV4(host);
}
