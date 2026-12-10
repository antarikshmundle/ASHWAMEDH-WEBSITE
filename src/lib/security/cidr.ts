/**
 * Strict IPv4 / IPv6 address and CIDR parsing (Phase 0). Pure, no dependency, BigInt arithmetic.
 *
 * Used for RATE_LIMIT_HIGH_TRUST_NETWORKS (campus egress ranges supplied by college IT). The rules
 * are deliberately strict so that a typo can never widen trust:
 *   - IPv4: four decimal octets 0–255, no leading zeros ("010" is refused), prefix 16–32.
 *   - IPv6: RFC 4291 text form, at most one "::", 1–4 hex digits per group, an embedded dotted IPv4
 *     tail allowed, no zone id ("%eth0"), prefix 32–128. IPv4-mapped networks (::ffff:0:0/96 …)
 *     are refused — write the IPv4 form instead.
 *   - A prefix is required; host bits must be zero (10.1.2.3/16 is refused).
 *   - Ranges broader than /16 (IPv4) or /32 (IPv6) are refused, so 0.0.0.0/0 or ::/0 never work.
 *   - At most 32 entries; if ANY entry is invalid, the WHOLE list is disabled (nobody is trusted).
 */

export type IpFamily = 4 | 6;
export interface ParsedIp {
  family: IpFamily;
  value: bigint;
}
export interface Cidr {
  family: IpFamily;
  network: bigint;
  prefix: number;
}

export const MAX_TRUSTED_NETWORKS = 32;
export const MIN_PREFIX: Record<IpFamily, number> = { 4: 16, 6: 32 };
const BITS: Record<IpFamily, number> = { 4: 32, 6: 128 };

export function parseIpv4(text: string): bigint | null {
  const parts = text.split(".");
  if (parts.length !== 4) return null;
  let value = 0n;
  for (const part of parts) {
    if (!/^(0|[1-9]\d{0,2})$/.test(part)) return null;
    const octet = Number(part);
    if (octet > 255) return null;
    value = (value << 8n) | BigInt(octet);
  }
  return value;
}

export function parseIpv6(text: string): bigint | null {
  const lower = text.toLowerCase();
  if (!lower || lower.includes("%") || !/^[0-9a-f:.]+$/.test(lower)) return null;
  const halves = lower.split("::");
  if (halves.length > 2) return null;

  const groupsOf = (part: string): bigint[] | null => {
    if (part === "") return [];
    const raw = part.split(":");
    const out: bigint[] = [];
    for (let i = 0; i < raw.length; i++) {
      const group = raw[i]!;
      if (group.includes(".")) {
        // Only the very last group of the whole address may be an IPv4 tail.
        if (i !== raw.length - 1) return null;
        const v4 = parseIpv4(group);
        if (v4 === null) return null;
        out.push(v4 >> 16n, v4 & 0xffffn);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(group)) return null;
        out.push(BigInt(parseInt(group, 16)));
      }
    }
    return out;
  };

  const head = groupsOf(halves[0]!);
  const tail = halves.length === 2 ? groupsOf(halves[1]!) : [];
  if (!head || !tail) return null;
  // An IPv4 tail is only allowed at the very end of the address.
  if (halves.length === 2 && halves[0]!.includes(".")) return null;
  let groups: bigint[];
  if (halves.length === 2) {
    const missing = 8 - head.length - tail.length;
    if (missing < 1) return null; // "::" stands for at least one group
    groups = [...head, ...Array<bigint>(missing).fill(0n), ...tail];
  } else {
    groups = head;
  }
  if (groups.length !== 8) return null;
  return groups.reduce((acc, g) => (acc << 16n) | g, 0n);
}

/**
 * A client address. IPv4-mapped IPv6 (::ffff:a.b.c.d) is normalised to IPv4, so it matches IPv4
 * networks. Returns null for anything that is not a plain address.
 */
export function parseIp(text: string | null | undefined): ParsedIp | null {
  const value = text?.trim() ?? "";
  if (!value) return null;
  if (value.includes(":")) {
    const v6 = parseIpv6(value);
    if (v6 === null) return null;
    if (v6 >> 32n === 0xffffn) return { family: 4, value: v6 & 0xffffffffn };
    return { family: 6, value: v6 };
  }
  const v4 = parseIpv4(value);
  return v4 === null ? null : { family: 4, value: v4 };
}

/** Canonical text of an address (for hashing): dotted IPv4, or 8 zero-padded lowercase groups. */
export function canonicalIp(ip: ParsedIp): string {
  if (ip.family === 4)
    return [24n, 16n, 8n, 0n].map((shift) => String((ip.value >> shift) & 0xffn)).join(".");
  return Array.from({ length: 8 }, (_, i) =>
    ((ip.value >> BigInt((7 - i) * 16)) & 0xffffn).toString(16).padStart(4, "0"),
  ).join(":");
}

/** IPv6 rate-limit keys cover the client's /64 network (one subscriber allocation). */
export const IPV6_RATE_LIMIT_PREFIX = 64;

/**
 * The address text a rate limit counts against (it is HMAC'd before storage, never stored raw).
 *   - IPv4 (including IPv4-mapped IPv6, already normalised by parseIp): the full dotted address,
 *     exactly as canonicalIp.
 *   - IPv6: the /64 network, e.g. "2001:0db8:0000:0001::/64". A single subscriber, phone or home
 *     router normally holds a whole /64, so keying on the full /128 would let one client rotate
 *     addresses for a fresh budget. Trade-off: every device in one /64 (a household, or a campus /
 *     carrier network that hands out one /64 to many users) SHARES one per-IP budget. The global
 *     limit is unchanged, and trusted campus networks still match on the full address.
 */
export function rateLimitIpKey(ip: ParsedIp): string {
  if (ip.family === 4) return canonicalIp(ip);
  const network = ip.value >> BigInt(128 - IPV6_RATE_LIMIT_PREFIX);
  const groups = Array.from({ length: IPV6_RATE_LIMIT_PREFIX / 16 }, (_, i) =>
    ((network >> BigInt((3 - i) * 16)) & 0xffffn).toString(16).padStart(4, "0"),
  );
  return `${groups.join(":")}::/${IPV6_RATE_LIMIT_PREFIX}`;
}

export type CidrResult = { ok: true; cidr: Cidr } | { ok: false; error: string };

export function parseCidr(entry: string): CidrResult {
  const text = entry.trim();
  const slash = text.split("/");
  if (slash.length !== 2) return { ok: false, error: "a /prefix is required" };
  const [address, prefixText] = slash as [string, string];
  if (!/^(0|[1-9]\d{0,2})$/.test(prefixText)) return { ok: false, error: "invalid prefix" };
  const prefix = Number(prefixText);

  let family: IpFamily;
  let value: bigint | null;
  if (address.includes(":")) {
    family = 6;
    value = parseIpv6(address);
    // ::ffff:a.b.c.d — client addresses in that range are compared as IPv4.
    if (value !== null && value >> 32n === 0xffffn)
      return { ok: false, error: "IPv4-mapped IPv6 network: use the IPv4 form" };
  } else {
    family = 4;
    value = parseIpv4(address);
  }
  if (value === null) return { ok: false, error: "invalid address" };
  if (prefix > BITS[family]) return { ok: false, error: "prefix too long" };
  if (prefix < MIN_PREFIX[family]) return { ok: false, error: "range too broad" };
  const hostBits = BigInt(BITS[family] - prefix);
  if (value & ((1n << hostBits) - 1n)) return { ok: false, error: "host bits must be zero" };
  return { ok: true, cidr: { family, network: value, prefix } };
}

export type TrustedNetworks =
  | { status: "unset"; networks: [] }
  | { status: "ok"; networks: Cidr[] }
  /** 1-based position of the first invalid entry; values are never echoed. */
  | { status: "invalid"; networks: []; entry: number; error: string };

/** Parses the whole list. Any invalid entry disables ALL of it (nobody is trusted). */
export function parseTrustedNetworks(raw: string | null | undefined): TrustedNetworks {
  const entries = (raw ?? "")
    .split(",")
    .map((e) => e.trim())
    .filter(Boolean);
  if (entries.length === 0) return { status: "unset", networks: [] };
  if (entries.length > MAX_TRUSTED_NETWORKS)
    return {
      status: "invalid",
      networks: [],
      entry: MAX_TRUSTED_NETWORKS + 1,
      error: `more than ${MAX_TRUSTED_NETWORKS} entries`,
    };
  const networks: Cidr[] = [];
  for (let i = 0; i < entries.length; i++) {
    const result = parseCidr(entries[i]!);
    if (!result.ok) return { status: "invalid", networks: [], entry: i + 1, error: result.error };
    networks.push(result.cidr);
  }
  return { status: "ok", networks };
}

export function ipInNetworks(ip: ParsedIp | null, networks: readonly Cidr[]): boolean {
  if (!ip) return false;
  return networks.some((net) => {
    if (net.family !== ip.family) return false;
    const shift = BigInt(BITS[net.family] - net.prefix);
    return ip.value >> shift === net.network >> shift;
  });
}
