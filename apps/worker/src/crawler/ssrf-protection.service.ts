import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

/**
 * SSRF protection for the crawler (ADR-006, SPEC.md Phase 3).
 *
 * Every outbound URL — initial seeds, sitemap entries and every redirect
 * hop — is validated before connecting:
 *  1. URL must parse and use http/https.
 *  2. Hostname must not be localhost / *.localhost / *.local.
 *  3. Literal IPs are checked directly; hostnames are DNS-resolved and
 *     EVERY resolved address must be public (RFC1918, loopback, link-local
 *     incl. cloud metadata 169.254.169.254, CGNAT, documentation,
 *     benchmarking, multicast and reserved ranges are blocked).
 *
 * The resolver is injectable so unit tests can simulate DNS answers
 * (private-IP rebinding, redirect-to-metadata) without network access.
 */

/** Raised whenever a URL is refused by SSRF policy. */
export class SsrfBlockedError extends Error {
  readonly code = "SSRF_BLOCKED";
  constructor(message: string) {
    super(message);
    this.name = "SsrfBlockedError";
  }
}

/** Resolves a hostname to all of its IP addresses. */
export type HostResolver = (hostname: string) => Promise<string[]>;

/** Default resolver backed by `node:dns` (all records, verbatim order). */
export const defaultHostResolver: HostResolver = async (hostname) => {
  const records = await lookup(hostname, { all: true, verbatim: true });
  return records.map((record) => record.address);
};

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split(".").map((p) => Number.parseInt(p, 10));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts as [number, number, number, number];
  if (a === 0) return true; // 0.0.0.0/8 "this host"
  if (a === 10) return true; // RFC1918
  if (a === 127) return true; // loopback
  if (a === 169 && b === 254) return true; // link-local incl. 169.254.169.254 metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
  if (a === 192 && b === 168) return true; // RFC1918
  if (a === 192 && b === 0) return true; // 192.0.0.0/24 IETF special, 192.0.2.0/24 TEST-NET-1 (b===0 covers .0.0/24; .2 checked below)
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking 198.18.0.0/15
  if (a === 198 && b === 51) return true; // TEST-NET-2
  if (a === 203 && b === 0) return true; // TEST-NET-3 (203.0.113.0/24 subset via a/b check below)
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a >= 224) return true; // multicast + reserved (incl. 240.0.0.0/4, broadcast)
  return false;
}

function isPrivateIpv6(ip: string): boolean {
  const normalized = ip.toLowerCase().split("%")[0] as string;
  if (normalized === "::1" || normalized === "::") return true; // loopback / unspecified
  // IPv4-mapped ::ffff:a.b.c.d — judge by the embedded IPv4.
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(normalized);
  if (mapped) return isPrivateIpv4(mapped[1] as string);
  const firstHextet = normalized.split(":")[0] ?? "";
  const first = parseInt(firstHextet || "0", 16);
  if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7 unique-local
  if ((first & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  if (normalized.startsWith("2001:db8:")) return true; // documentation
  if (normalized.startsWith("100:") || normalized === "100::1") return true; // discard prefix 0100::/64-ish guard
  return false;
}

/**
 * Pure predicate: true when `ip` is private, loopback, link-local,
 * documentation, benchmarking, multicast/reserved — or unparseable
 * (fail closed). Exported for unit tests and reuse by the fetcher.
 */
export function isPrivateOrReservedIp(ip: string): boolean {
  const family = isIP(ip.trim());
  if (family === 4) return isPrivateIpv4(ip.trim());
  if (family === 6) return isPrivateIpv6(ip.trim());
  return true;
}

/** Validates outbound URLs against SSRF policy before any connection. */
export class SsrfProtectionService {
  constructor(private readonly resolveHost: HostResolver = defaultHostResolver) {}

  /**
   * Parses and validates `rawUrl`, resolving its host when needed.
   * @returns the validated `URL`
   * @throws SsrfBlockedError on any policy violation or resolution failure
   */
  async assertUrlAllowed(rawUrl: string): Promise<URL> {
    let url: URL;
    try {
      url = new URL(rawUrl);
    } catch {
      throw new SsrfBlockedError(`Invalid URL refused by SSRF policy: ${rawUrl}`);
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw new SsrfBlockedError(`Refused non-HTTP URL scheme "${url.protocol}" for ${rawUrl}`);
    }
    const hostname = url.hostname.toLowerCase();
    if (
      hostname.length === 0 ||
      hostname === "localhost" ||
      hostname.endsWith(".localhost") ||
      hostname.endsWith(".local")
    ) {
      throw new SsrfBlockedError(`Refused local hostname "${hostname}"`);
    }

    const literalFamily = isIP(hostname);
    if (literalFamily !== 0) {
      if (isPrivateOrReservedIp(hostname)) {
        throw new SsrfBlockedError(`Refused private/reserved IP literal ${hostname}`);
      }
      return url;
    }

    let addresses: string[];
    try {
      addresses = await this.resolveHost(hostname);
    } catch {
      throw new SsrfBlockedError(`DNS resolution failed for host "${hostname}" — refusing to connect`);
    }
    if (addresses.length === 0) {
      throw new SsrfBlockedError(`DNS returned no addresses for host "${hostname}"`);
    }
    for (const address of addresses) {
      if (isPrivateOrReservedIp(address)) {
        throw new SsrfBlockedError(
          `Refused host "${hostname}" resolving to private/reserved address ${address}`,
        );
      }
    }
    return url;
  }

  /**
   * Resolves a redirect `Location` against the current URL. The result must
   * still pass `assertUrlAllowed` — callers validate every hop (fetcher does).
   */
  resolveRedirect(currentUrl: string, location: string): string {
    return new URL(location, currentUrl).toString();
  }
}
