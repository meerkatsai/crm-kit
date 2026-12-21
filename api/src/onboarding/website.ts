import { lookup as dnsLookup } from "node:dns/promises";
import { request } from "node:https";
import { BlockList, isIP } from "node:net";

// Looks up a new org's company website from the domain in its owner's email, so Tayra can open
// the call already knowing what the company does. The domain comes from a user, so this only
// ever reaches public addresses: every hop is resolved first, private and reserved ranges are
// refused, and the connection is pinned to the address that was checked.

/** Email providers anyone can use: their domain says nothing about the company. */
const FREE_MAIL = new Set(["gmail.com", "googlemail.com", "yahoo.com", "yahoo.co.in", "yahoo.co.uk", "hotmail.com", "outlook.com",
  "live.com", "msn.com", "icloud.com", "me.com", "aol.com", "proton.me", "protonmail.com", "zoho.com", "zohomail.in", "rediffmail.com",
  "gmx.com", "mail.com", "yandex.com", "example.com", "example.org", "example.net"]);

// Two lists: Node's BlockList matches IPv4 addresses against IPv4-mapped IPv6 ranges, so one
// list with ::ffff:0:0/96 would block every IPv4 address.
const v4 = new BlockList(), v6 = new BlockList();
for (const [net, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24],
  ["224.0.0.0", 4], ["240.0.0.0", 4]] as const) v4.addSubnet(net, bits, "ipv4");
for (const [net, bits] of [["::", 127], ["64:ff9b::", 96], ["100::", 64], ["2001:db8::", 32], ["fc00::", 7],
  ["fe80::", 10], ["ff00::", 8]] as const) v6.addSubnet(net, bits, "ipv6");

export const isPublicAddress = (ip: string): boolean => {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1];
  if (mapped) return isPublicAddress(mapped);
  if (/^::ffff:/i.test(ip)) return false;
  const v = isIP(ip);
  return v === 4 ? !v4.check(ip, "ipv4") : v === 6 ? !v6.check(ip, "ipv6") : false;
};

export function companyDomain(email: string): string | null {
  const d = email.split("@")[1]?.toLowerCase().trim();
  if (!d || FREE_MAIL.has(d) || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d)) return null;
  return d;
}

export interface Website { url: string; title: string | null; description: string | null }

const MAX_BYTES = 400_000;

/** The homepage's title and description, or null if there's no reachable public site. Never throws. */
export async function lookUpWebsite(domain: string, timeoutMs = 5000): Promise<Website | null> {
  const deadline = Date.now() + timeoutMs;
  let url = new URL(`https://${domain}/`);
  try {
    for (let hop = 0; hop < 4; hop++) {
      const page = await fetchPinned(url, deadline);
      if (page.location) {
        const next = new URL(page.location, url);
        if (next.protocol !== "https:") return null;
        url = next;
        continue;
      }
      if (page.status !== 200) return null;
      return { url: url.toString(), ...readMeta(page.body) };
    }
  } catch {
    return null;
  }
  return null;
}

async function fetchPinned(url: URL, deadline: number): Promise<{ status: number; location?: string; body: string }> {
  const addresses = await dnsLookup(url.hostname, { all: true, verbatim: true });
  const ok = addresses.find((a) => isPublicAddress(a.address));
  if (!ok || addresses.some((a) => !isPublicAddress(a.address))) throw new Error("not a public address");
  return new Promise((resolve, reject) => {
    const req = request(url, {
      method: "GET",
      headers: { "user-agent": "Mozilla/5.0 (compatible; FieldCRM-Onboarding/1.0)", accept: "text/html" },
      // Connect to the address checked above, whatever DNS says a moment later.
      lookup: (_host, opts, cb) => (opts as { all?: boolean }).all
        ? (cb as unknown as (e: null, a: { address: string; family: number }[]) => void)(null, [{ address: ok.address, family: ok.family }])
        : cb(null, ok.address, ok.family),
      timeout: Math.max(1, deadline - Date.now()),
    }, (res) => {
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400 && res.headers.location) { res.resume(); return resolve({ status, location: res.headers.location, body: "" }); }
      if (!/html/i.test(String(res.headers["content-type"] ?? ""))) { res.resume(); return resolve({ status: 415, body: "" }); }
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => { body += chunk; if (body.length > MAX_BYTES) res.destroy(); });
      res.on("close", () => resolve({ status, body: body.slice(0, MAX_BYTES) }));
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
    req.end();
  });
}

const decode = (s: string) => s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"")
  .replace(/&#0?39;|&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/\s+/g, " ").trim();

export function readMeta(html: string): { title: string | null; description: string | null } {
  const meta = (name: string) => {
    const re = new RegExp(`<meta[^>]+(?:name|property)=["']${name}["'][^>]*>`, "i");
    const tag = html.match(re)?.[0];
    return tag?.match(/content=["']([^"']*)["']/i)?.[1];
  };
  const title = meta("og:site_name") || html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || meta("og:title");
  const description = meta("description") || meta("og:description");
  const clip = (s: string | undefined, n: number) => (s ? decode(s).slice(0, n) || null : null);
  return { title: clip(title, 200), description: clip(description, 600) };
}
