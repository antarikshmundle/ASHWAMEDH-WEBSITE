import { describe, expect, it } from "vitest";
import {
  MAX_TRUSTED_NETWORKS,
  canonicalIp,
  ipInNetworks,
  parseCidr,
  parseIp,
  parseTrustedNetworks,
  rateLimitIpKey,
} from "@/lib/security/cidr";
import { clientIp, clientIpKey } from "@/lib/security/client-ip";
import { rateLimitSubject } from "@/lib/security/rate-limit";

/** Phase 0: strict CIDR parsing for trusted campus networks, and the client address source. */

describe("parseIp", () => {
  it("parses IPv4 and refuses leading zeros / out-of-range octets", () => {
    expect(canonicalIp(parseIp("10.20.30.40")!)).toBe("10.20.30.40");
    for (const bad of ["010.1.1.1", "256.1.1.1", "1.2.3", "1.2.3.4.5", "1.2.3.-4", " ", ""]) {
      expect(parseIp(bad), bad).toBeNull();
    }
  });

  it("parses IPv6 forms and refuses zone ids and malformed text", () => {
    expect(canonicalIp(parseIp("2001:db8::1")!)).toBe("2001:0db8:0000:0000:0000:0000:0000:0001");
    expect(canonicalIp(parseIp("::1")!)).toBe("0000:0000:0000:0000:0000:0000:0000:0001");
    expect(parseIp("64:ff9b::192.0.2.1")?.family).toBe(6);
    for (const bad of [
      "fe80::1%eth0",
      "1::2::3",
      "12345::1",
      "1:2:3:4:5:6:7:8:9",
      "::1.2.3.4:5",
      "g::1",
    ]) {
      expect(parseIp(bad), bad).toBeNull();
    }
  });

  it("normalises IPv4-mapped IPv6 to IPv4", () => {
    const ip = parseIp("::ffff:203.0.113.9")!;
    expect(ip.family).toBe(4);
    expect(canonicalIp(ip)).toBe("203.0.113.9");
  });
});

describe("parseCidr", () => {
  it("accepts valid networks", () => {
    expect(parseCidr("10.20.0.0/16")).toMatchObject({ ok: true, cidr: { family: 4, prefix: 16 } });
    expect(parseCidr("203.0.113.7/32")).toMatchObject({ ok: true });
    expect(parseCidr("2001:db8::/32")).toMatchObject({ ok: true, cidr: { family: 6, prefix: 32 } });
  });

  it.each([
    ["10.0.0.0", "a /prefix is required"],
    ["10.0.0.0/8", "range too broad"],
    ["0.0.0.0/0", "range too broad"],
    ["::/0", "range too broad"],
    ["2001:db8::/16", "range too broad"],
    ["10.1.2.3/16", "host bits must be zero"],
    ["10.0.0.0/33", "prefix too long"],
    ["10.0.0.0/016", "invalid prefix"],
    ["010.0.0.0/16", "invalid address"],
    ["::ffff:10.0.0.0/112", "IPv4-mapped IPv6 network: use the IPv4 form"],
    ["fe80::%eth0/64", "invalid address"],
  ])("refuses %s (%s)", (entry, error) => {
    expect(parseCidr(entry)).toEqual({ ok: false, error });
  });
});

describe("parseTrustedNetworks", () => {
  it("is unset for an empty value", () => {
    expect(parseTrustedNetworks(undefined).status).toBe("unset");
    expect(parseTrustedNetworks(" , ").status).toBe("unset");
  });

  it("disables the WHOLE list when any entry is invalid, without echoing values", () => {
    const result = parseTrustedNetworks("10.20.0.0/16, 10.1.2.3/16");
    expect(result).toEqual({
      status: "invalid",
      networks: [],
      entry: 2,
      error: "host bits must be zero",
    });
    expect(JSON.stringify(result)).not.toContain("10.1.2.3");
  });

  it("refuses more than 32 entries", () => {
    const list = Array.from({ length: MAX_TRUSTED_NETWORKS + 1 }, (_, i) => `10.${i}.0.0/16`);
    expect(parseTrustedNetworks(list.join(","))).toMatchObject({ status: "invalid", entry: 33 });
    expect(parseTrustedNetworks(list.slice(0, 32).join(",")).status).toBe("ok");
  });

  it("matches addresses inside the networks only, per family", () => {
    const { networks } = parseTrustedNetworks("10.20.0.0/16,2001:db8::/32");
    expect(ipInNetworks(parseIp("10.20.255.1"), networks)).toBe(true);
    expect(ipInNetworks(parseIp("::ffff:10.20.0.9"), networks)).toBe(true);
    expect(ipInNetworks(parseIp("10.21.0.1"), networks)).toBe(false);
    expect(ipInNetworks(parseIp("2001:db8:ffff::1"), networks)).toBe(true);
    expect(ipInNetworks(parseIp("2001:db9::1"), networks)).toBe(false);
    expect(ipInNetworks(null, networks)).toBe(false);
  });
});

describe("clientIp", () => {
  const h = (init: Record<string, string>) => new Headers(init);
  const prod = { NODE_ENV: "production" };
  const dev = { NODE_ENV: "development" };

  it("uses cf-connecting-ip first", () => {
    expect(
      clientIpKey(h({ "cf-connecting-ip": "1.2.3.4", "x-forwarded-for": "5.6.7.8" }), prod),
    ).toBe("1.2.3.4");
  });

  it("never reads x-real-ip", () => {
    expect(clientIpKey(h({ "x-real-ip": "9.9.9.9" }), dev)).toBe("unknown");
    expect(clientIpKey(h({ "x-real-ip": "9.9.9.9" }), prod)).toBe("unknown");
  });

  it("ignores x-forwarded-for in production, uses its first entry elsewhere", () => {
    expect(clientIp(h({ "x-forwarded-for": "5.6.7.8, 1.1.1.1" }), prod)).toBeNull();
    expect(clientIpKey(h({ "x-forwarded-for": "5.6.7.8, 1.1.1.1" }), dev)).toBe("5.6.7.8");
  });

  it("treats a malformed header as unknown", () => {
    expect(clientIpKey(h({ "cf-connecting-ip": "not-an-ip" }), prod)).toBe("unknown");
  });
});

describe("rateLimitIpKey (M2: IPv6 /64 subjects)", () => {
  const key = (text: string) => rateLimitIpKey(parseIp(text)!);
  const SECRET = "k".repeat(40);
  const subject = (text: string) => rateLimitSubject(SECRET, "help-desk", key(text));

  it("keys IPv6 by its /64 network", () => {
    expect(key("2001:db8:1:2:aaaa:bbbb:cccc:dddd")).toBe("2001:0db8:0001:0002::/64");
    expect(key("2001:db8:1:2::1")).toBe("2001:0db8:0001:0002::/64");
    expect(key("::1")).toBe("0000:0000:0000:0000::/64");
  });

  it("different addresses inside one /64 produce the same subject", async () => {
    const a = await subject("2001:db8:1:2::1");
    expect(await subject("2001:db8:1:2:ffff:ffff:ffff:ffff")).toBe(a);
    expect(await subject("2001:DB8:1:2:0:0:0:1")).toBe(a);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });

  it("different /64 networks produce different subjects", async () => {
    const a = await subject("2001:db8:1:2::1");
    expect(await subject("2001:db8:1:3::1")).not.toBe(a);
    expect(await subject("2001:db8:2:2::1")).not.toBe(a);
    expect(await subject("2001:db9:1:2::1")).not.toBe(a);
  });

  it("IPv4 is unchanged: the full address, one subject per address", async () => {
    expect(key("203.0.113.9")).toBe("203.0.113.9");
    expect(key("203.0.113.9")).toBe(canonicalIp(parseIp("203.0.113.9")!));
    expect(await subject("203.0.113.9")).not.toBe(await subject("203.0.113.10"));
    expect(await subject("203.0.113.9")).toBe(
      await rateLimitSubject(SECRET, "help-desk", "203.0.113.9"),
    );
  });

  it("IPv4-mapped IPv6 is keyed as its IPv4 address, not as a /64", async () => {
    expect(key("::ffff:203.0.113.9")).toBe("203.0.113.9");
    expect(await subject("::ffff:203.0.113.9")).toBe(await subject("203.0.113.9"));
    expect(await subject("::ffff:203.0.113.10")).not.toBe(await subject("203.0.113.9"));
  });

  it("clientIpKey uses the same keys (admin sign-in throttle)", () => {
    const prod = { NODE_ENV: "production" };
    expect(clientIpKey(new Headers({ "cf-connecting-ip": "2001:db8:1:2::77" }), prod)).toBe(
      "2001:0db8:0001:0002::/64",
    );
    expect(clientIpKey(new Headers({ "cf-connecting-ip": "198.51.100.7" }), prod)).toBe(
      "198.51.100.7",
    );
  });

  it("does not change trusted CIDR semantics (full address matching)", () => {
    const { networks } = parseTrustedNetworks("2001:db8:1:2::/80");
    expect(ipInNetworks(parseIp("2001:db8:1:2::1"), networks)).toBe(true);
    expect(ipInNetworks(parseIp("2001:db8:1:2:1::1"), networks)).toBe(false); // same /64, outside /80
  });
});
