/**
 * Alt-text scanner: a read-only audit of a public Shopify storefront.
 *
 * This module is the whole product surface of /scanner. It answers one
 * question for a store owner who has never heard of us: "how many of my
 * product images does a screen reader or a crawler fail to understand?"
 *
 * ## Legal / ethical constraints baked into this file — do not remove
 *
 * 1. robots.txt is fetched and honoured *before* any store data is requested.
 *    If the store disallows crawling, we stop and say so. This is the single
 *    most important guard: it converts "scraping" into "crawling with consent".
 *
 * 2. Only public endpoints are touched: /robots.txt, /products.json and
 *    /products/:handle. No authentication, no Admin API, no private data,
 *    no customer information of any kind.
 *
 * 3. Nothing about the scanned store is persisted. A report lives in memory
 *    for the duration of one request, plus a short-lived in-memory cache keyed
 *    by domain so a refresh doesn't re-crawl the store.
 *
 * 4. Requests carry an identifying User-Agent with a contact URL, so a store
 *    owner reading their access log can see exactly who we are and why.
 *
 * 5. Hard caps keep a single scan to roughly 14 requests: at most 250 products
 *    enumerated, at most 12 product pages sampled, 5.5s total budget. The goal
 *    is to answer "roughly how bad is it", not to mirror the catalogue. The
 *    budget is deliberately below Vercel's function timeout so a slow store
 *    degrades to a partial report instead of a dead request.
 *
 * ## Why we sample product pages instead of trusting products.json
 *
 * /products.json exposes `images[].alt`, but that field is unreliable: on
 * 2026-11-10 the store haimo-dev.myshopify.com returned `alt: null` for
 * /products/test-product while the rendered page carried
 * `<img alt="White wireless earbuds product photo">`. Reporting the JSON value
 * would have flagged a perfectly fine image as broken, and a single false
 * positive destroys trust in the whole report.
 *
 * So: products.json gives us the *counts* (products, images) cheaply and
 * accurately, and a sample of rendered product pages gives us the *ratio*.
 * The report labels the ratio as sampled, never as exact.
 */

export const SCANNER_USER_AGENT =
  "AltOptimizerScanner/1.0 (+https://altoptimizer.podcrisp.com/scanner; read-only alt-text audit)";

/** Requests time out fast so one slow store can't burn the whole budget. */
const REQUEST_TIMEOUT_MS = 4000;

/** Total wall-clock budget. Kept well under the function timeout (see vercel.json). */
const SCAN_BUDGET_MS = 5500;

/** Products enumerated from products.json. Shopify pages at 250. */
const MAX_PRODUCTS = 250;

/** Product pages actually fetched. Each one costs a request. */
const MAX_SAMPLED_PAGES = 12;

/** Concurrent page fetches. Keeps us from looking like a flood. */
const SAMPLE_CONCURRENCY = 6;

/** In-memory cache so a page refresh doesn't re-crawl. Per-instance only. */
const CACHE_TTL_MS = 1000 * 60 * 60 * 6;
const cache = new Map<string, { at: number; report: ScanReport }>();

/**
 * What one image looks like. These are deliberately finer-grained than the
 * single "missing" bucket we shipped first: three different problems were being
 * counted as one, and each has a different fix.
 *
 *   absent     — no alt attribute at all. The theme never rendered one.
 *   empty      — alt="" is present. Either deliberately decorative, or a widget
 *                left it blank. Needs a human eye, not a bulk rewrite.
 *   dropped    — the product record HAS alt text, the rendered page does not.
 *                The merchant cannot fix this from the admin; the theme or an
 *                app is discarding the value on the way out.
 *   autofilled — alt is a copy of the product title.
 *   duplicate  — the same alt is reused across different images on the page, so
 *                at most one of them is actually described.
 *   filename   — the alt is a machine name (IMG_2041.jpg, Screenshot 2024-01-01
 *                at 10.30.45). Split out from too_short on purpose: the two
 *                need different fixes. A filename has to be replaced outright;
 *                a short phrase only has to be finished. Reporting them as one
 *                number left the owner with a count and no instruction.
 *   too_short  — present, not a title copy, not a machine name, but says
 *                nothing useful.
 *   ok
 */
export type AltIssue =
  | "absent"
  | "empty"
  | "dropped"
  | "autofilled"
  | "duplicate"
  | "filename"
  | "too_short"
  | "ok";

/**
 * Who most likely rendered the <img>. Inferred from markup fingerprints, not
 * authoritative — a widget with no recognisable class lands in "theme" by
 * default, which under-reports apps rather than inventing them.
 */
export type ImageOwner = "theme" | "app" | "unknown";

export type ScanExample = {
  handle: string;
  title: string;
  issue: AltIssue;
  /** First alt value found on the page, truncated for display. */
  sampleAlt: string | null;
  /** Who most likely rendered the worst image on this page. */
  owner: ImageOwner;
};

export type ScanReport = {
  domain: string;
  /** Products we actually saw in products.json (capped at MAX_PRODUCTS). */
  productsFound: number;
  /** True when products.json had more pages than we were willing to read. */
  productsCapped: boolean;
  /** Image count from products.json. Accurate within the products we read. */
  imagesFound: number;
  /** Product pages we actually fetched and parsed. */
  pagesSampled: number;
  /** 0-100. Share of sampled product photos whose alt actually describes the image. */
  coverageScore: number;
  /**
   * "product" when we could pick product photos out of the sampled pages, so
   * the headline numbers describe product images only. "page" when we could
   * not, and fell back to every <img> on the page. The two numbers differ a lot
   * on a banner-heavy theme, so the report always says which one it printed.
   */
  scope: "product" | "page";
  /** Sampled pages whose product photos we could identify. */
  scopedPages: number;
  /** Images that are not product photos: banners, promo tiles, collection cards. Not in breakdown. */
  pageChrome: number;
  /**
   * Of `pageChrome`, how many have no alt text at all. Logos, icons and badges
   * are dropped before counting, so what remains is real page content — the
   * kind a screen reader announces and image search indexes. It lives in the
   * theme, not on a product record, so the fix is in the theme editor.
   */
  pageChromeMissing: number;
  breakdown: {
    /** No alt attribute at all. */
    absent: number;
    /** alt="" present but empty. */
    empty: number;
    /** Stored alt exists on the product record, rendered alt does not. */
    dropped: number;
    autofilled: number;
    /** Same alt reused across different images on one page. */
    duplicate: number;
    /** Alt is a machine name (IMG_2041.jpg) — nothing a screen reader can use. */
    filename: number;
    tooShort: number;
    ok: number;
    /** absent + empty + dropped — the headline "nothing usable" figure. */
    missing: number;
    /** Total product photos counted across sampled pages. */
    total: number;
  };
  /**
   * Split of the images we could attribute, by who renders them. A merchant
   * who sees "180 missing, 150 of them theme" knows to fix one snippet; the
   * same 180 split across three apps is three support tickets.
   */
  ownerBreakdown: {
    theme: number;
    app: number;
    unknown: number;
  };
  examples: ScanExample[];
  /** True when we hit a cap or a timeout; the report says so plainly. */
  partial: boolean;
  /**
   * True when Shopify throttled at least one request during the scan. Kept
   * apart from `partial` because the two mean different things to the owner:
   * a throttle is "wait a minute and rescan", a timeout is "your pages are
   * slow". Folding both into "some pages couldn't be loaded" makes a
   * throttled store look like a broken one.
   */
  rateLimited: boolean;
  /** Human-readable caveats rendered under the report. */
  notes: string[];
  scannedAt: string;
};

export type ScanFailure = {
  ok: false;
  reason:
    | "invalid_domain"
    | "blocked_host"
    | "robots_disallow"
    | "unreachable"
    | "not_shopify"
    | "no_products"
    | "feed_unavailable"
    | "ratelimited"
    /** The caller, not the store, has used up its hourly scans. */
    | "scan_limit";
  message: string;
};

export type ScanSuccess = { ok: true; report: ScanReport };
export type ScanResult = ScanSuccess | ScanFailure;

/* ------------------------------------------------------------------ */
/* Domain handling                                                     */
/* ------------------------------------------------------------------ */

/**
 * Hosts we refuse to touch. Without this the scanner is an SSRF gadget: an
 * attacker could point it at 169.254.169.254 and read cloud metadata, or at
 * an internal service that isn't meant to be public.
 */
const BLOCKED_HOST_PATTERNS: RegExp[] = [
  /^localhost$/i,
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^169\.254\./,
  /^0\./,
  /^\[?::1\]?$/,
  /^metadata\./i,
  /\.local$/i,
  /\.internal$/i,
];

const HOSTNAME_RE =
  /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/;

/**
 * Turns whatever the user typed into a bare hostname, or null if it can't be
 * one. Accepts "shop.com", "https://shop.com/products", "shop.com/".
 */
export function normalizeDomain(raw: string): string | null {
  if (!raw) return null;

  let s = raw.trim().toLowerCase();
  s = s.replace(/^[a-z]+:\/\//, "");
  s = s.split(/[/?#]/)[0];
  s = s.replace(/:\d+$/, ""); // drop an explicit port
  s = s.replace(/\.$/, ""); // trailing dot form of an FQDN

  if (!s || s.length > 253) return null;
  if (!HOSTNAME_RE.test(s)) return null;
  if (!s.includes(".")) return null;
  if (BLOCKED_HOST_PATTERNS.some((re) => re.test(s))) return null;

  return s;
}

export function isBlockedHost(host: string): boolean {
  return BLOCKED_HOST_PATTERNS.some((re) => re.test(host));
}

/* ------------------------------------------------------------------ */
/* Fetch helper                                                        */
/* ------------------------------------------------------------------ */

type FetchResult = { status: number; ok: boolean; body: string };

/** Cap on how much of a page we keep. Product markup is at the top; a 5 MB
 *  page would otherwise sit in the function's memory for no benefit. */
const MAX_BODY_CHARS = 800_000;

async function timedFetch(
  url: string,
  budgetEnd: number,
): Promise<FetchResult | null> {
  // Every request is bounded by whatever is left of the scan budget, not by a
  // fixed timeout. Without this a scan that hit its deadline could still be
  // waiting on 12 in-flight requests, and the caller would see a dead request
  // instead of the partial report we promised.
  const remaining = budgetEnd - Date.now();
  if (remaining <= 250) return null;
  const timeoutMs = Math.min(REQUEST_TIMEOUT_MS, remaining);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      redirect: "follow",
      headers: {
        "User-Agent": SCANNER_USER_AGENT,
        Accept: "text/html,application/json;q=0.9,*/*;q=0.8",
      },
    });
    // The body is read here, while the abort timer is still armed. Returning
    // the Response itself would clear the timer as soon as headers arrive and
    // leave `res.text()` unbounded — which is how a single large product page
    // used to stretch a 5.5s scan past the gateway timeout.
    const body = await res.text();
    return { status: res.status, ok: res.ok, body: body.slice(0, MAX_BODY_CHARS) };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/* ------------------------------------------------------------------ */
/* robots.txt                                                          */
/* ------------------------------------------------------------------ */

type RobotsPolicy = {
  /** No robots.txt at all — treated as "allowed". */
  missing: boolean;
  /** `Disallow: /` for everyone. We stop entirely. */
  disallowAll: boolean;
  /** A rule matching /products.json. */
  disallowProductJson: boolean;
  /** A rule matching /products/ paths. */
  disallowProductPages: boolean;
};

/**
 * Parses the `User-agent: *` group of a robots.txt. We deliberately ignore
 * groups aimed at specific bots: our UA is not a well-known crawler, so the
 * conservative reading is that the wildcard group governs us.
 *
 * This is a simplified parser, not a spec-complete one. It errs toward
 * "blocked" — a false block costs us one scan, a false allow costs us the
 * store owner's trust.
 */
export function parseRobots(txt: string): RobotsPolicy {
  const policy: RobotsPolicy = {
    missing: false,
    disallowAll: false,
    disallowProductJson: false,
    disallowProductPages: false,
  };

  // robots.txt is a sequence of groups separated by blank lines. Splitting on
  // blank lines first is what keeps a `User-agent: Googlebot` group from being
  // misread as applying to us — a single-pass parser gets this wrong whenever
  // the file has more than one group.
  const groups: string[][] = [];
  let current: string[] = [];

  for (const rawLine of txt.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) {
      if (current.length > 0) {
        groups.push(current);
        current = [];
      }
      continue;
    }
    current.push(line);
  }
  if (current.length > 0) groups.push(current);

  for (const group of groups) {
    const agents: string[] = [];
    const rules: string[] = [];

    for (const line of group) {
      const idx = line.indexOf(":");
      if (idx === -1) continue;
      const field = line.slice(0, idx).trim().toLowerCase();
      const value = line.slice(idx + 1).trim();

      if (field === "user-agent") agents.push(value.toLowerCase());
      else if (field === "disallow") rules.push(value);
    }

    // Our User-Agent is not a well-known crawler, so only the wildcard group
    // governs us. Anything addressed to a specific bot does not apply.
    if (!agents.includes("*")) continue;

    for (const value of rules) {
      if (value === "/") {
        policy.disallowAll = true;
      } else if (value.startsWith("/products.json")) {
        policy.disallowProductJson = true;
      } else if (value === "/products" || value.startsWith("/products/")) {
        policy.disallowProductPages = true;
      }
    }
  }

  return policy;
}

async function readRobots(
  domain: string,
  budgetEnd: number,
): Promise<RobotsPolicy | null> {
  const res = await timedFetch(`https://${domain}/robots.txt`, budgetEnd);
  if (!res) return null;
  if (res.status === 404) {
    return {
      missing: true,
      disallowAll: false,
      disallowProductJson: false,
      disallowProductPages: false,
    };
  }
  if (!res.ok) return null;
  const txt = res.body;
  return parseRobots(txt);
}

/* ------------------------------------------------------------------ */
/* products.json                                                       */
/* ------------------------------------------------------------------ */

type JsonImage = { src?: string; alt?: string | null };
type JsonProduct = { handle?: string; title?: string; images?: JsonImage[] };

type JsonFeedResult =
  | { status: "ok"; products: JsonProduct[]; capped: boolean }
  | { status: "ratelimited" }
  | { status: "unavailable" };

/**
 * Shopify throttles two ways: a 429, and a 200 whose entire body is the plain
 * string "local_rate_limited". The second has no status code to check, so a
 * caller that only looks at `status` reads it as an empty page or a missing
 * feed — which is exactly the wrong thing to tell the owner.
 */
export function isRateLimitBody(body: string): boolean {
  const t = body.trim();
  return t.length < 64 && t.startsWith("local_rate_limited");
}

/**
 * Whether a page's markup points at Shopify. Used only when /products.json
 * didn't answer: a sitemap is not evidence of platform, because any store can
 * expose /products/ URLs, and auditing those pages would produce a confident
 * report about a catalogue we can't reason about.
 */
export function hasShopifyMarkers(html: string): boolean {
  return /cdn\.shopify\.com|shopify-section|myshopify\.com|\/cdn\/shop\/|Shopify\.theme/i.test(
    html,
  );
}

/**
 * Reads the homepage and decides whether the store is Shopify. "unknown" is a
 * real answer — the page may have timed out or been throttled — and callers
 * must not turn it into a "not Shopify" verdict.
 */
async function detectShopify(
  domain: string,
  budgetEnd: number,
): Promise<"yes" | "no" | "unknown"> {
  const res = await timedFetch(`https://${domain}/`, budgetEnd);
  if (!res || !res.ok) return "unknown";
  if (isRateLimitBody(res.body)) return "unknown";
  return hasShopifyMarkers(res.body) ? "yes" : "no";
}

async function readProductsJson(
  domain: string,
  budgetEnd: number,
): Promise<JsonFeedResult> {
  if (Date.now() > budgetEnd) return { status: "unavailable" };

  // Shopify caps `limit` at 250. One page is enough to size the catalogue;
  // reading every page would turn a scan into a mirror job and blow the budget.
  const res = await timedFetch(
    `https://${domain}/products.json?limit=250&page=1`,
    budgetEnd,
  );
  if (!res) return { status: "unavailable" };

  // 429 is a first-class outcome, not a generic failure. Shopify rate-limits
  // /products.json per IP with a Retry-After header, and on Vercel the egress
  // IP is shared with every other function invocation, so a busy store can hit
  // this without us doing anything wrong. Reporting it as "not a Shopify store"
  // would be actively misleading.
  if (res.status === 429) return { status: "ratelimited" };
  if (!res.ok) return { status: "unavailable" };
  // The 200-with-plain-text throttle would otherwise fail the parse below and
  // be reported as "no public feed", sending the owner to fix nothing.
  if (isRateLimitBody(res.body)) return { status: "ratelimited" };

  let body: { products?: JsonProduct[] } | null = null;
  try {
    body = JSON.parse(res.body) as { products?: JsonProduct[] };
  } catch {
    return { status: "unavailable" };
  }
  if (!body || !Array.isArray(body.products)) return { status: "unavailable" };

  return {
    status: "ok",
    products: body.products.slice(0, MAX_PRODUCTS),
    capped: body.products.length >= 250,
  };
}

/* ------------------------------------------------------------------ */
/* Product page parsing                                                */
/* ------------------------------------------------------------------ */

/** One tally of images by issue. Used twice per page: product photos, and the rest. */
export type AltTally = {
  total: number;
  absent: number;
  empty: number;
  dropped: number;
  autofilled: number;
  duplicate: number;
  /** Alt is a machine name — replace it, don't extend it. */
  filename: number;
  tooShort: number;
  ok: number;
  /** absent + empty + dropped. */
  missing: number;
};

type PageAltStats = {
  total: number;
  absent: number;
  empty: number;
  dropped: number;
  autofilled: number;
  duplicate: number;
  filename: number;
  tooShort: number;
  ok: number;
  /** absent + empty + dropped, kept precomputed so the aggregator can't drift. */
  missing: number;
  byOwner: { theme: number; app: number; unknown: number };
  sampleAlt: string | null;
  /** Worst issue found on the page, used to pick report examples. */
  worst: AltIssue;
  /** Owner of the image that produced `worst`. */
  worstOwner: ImageOwner;
  /**
   * The alt of the image that produced `worst` — not the first alt on the page.
   * An example that quotes an unrelated image's alt reads as a bug to the one
   * person who checks it, which is the only person who matters.
   */
  worstAlt: string | null;
  /**
   * The same tally, restricted to product photos. This is what the report
   * leads with: a merchant reading "44 images have no alt text" opens the page,
   * sees banners, and stops believing the number. Product photos are the part
   * they can actually act on.
   */
  product: AltTally;
  /** Images on the page that were not product photos. */
  otherTotal: number;
  /** Of `otherTotal`, how many carry no alt text at all. */
  otherMissing: number;
  /**
   * "page" when no product photo could be identified on this page — the
   * gallery container wasn't recognisable and the product record was
   * unreachable. The caller must not present product-only numbers then.
   */
  scope: "product" | "page";
};

/** Images that are decoration, not content. Excluded from the audit. */
const DECORATIVE_RE = /(logo|icon|sprite|avatar|badge|payment|flag|spinner|placeholder)/i;

/**
 * Markup fingerprints of image-rendering apps. Matched against the <img> tag's
 * own class/id first, because a widget almost always tags its own markup.
 * Kept lowercase; the tag is lowercased before matching.
 */
const APP_FINGERPRINT_RE =
  /(jdgm|judge-?me|yotpo|stamped|okendo|loox|growave|vitals|rebuy|klaviyo|social-?proof|foursixty|instafeed|swym|searchanise|algolia|globo|bold-?apps|shopify-block|shopify-app-block|data-shopify-editor-block)/i;

/**
 * Looks like a machine name rather than a description: a filename with an
 * image extension, a camera/download/OS prefix plus a counter, a bare number, a
 * hash, or a default name from a non-Latin camera app. These pass a length test
 * (IMG_20261201_001.jpg is 21 characters) while telling a screen reader
 * nothing, so they have to be caught by shape.
 *
 * 2026-12-18: six shapes raised in a community thread were slipping through —
 * `image (3)`, a bare `download`, `SKU_01`, `WhatsApp Image ...` without an
 * extension, `hero-1`, and non-Latin defaults. Splitting the anchored rule from
 * the loose one fixed them without catching real descriptions that merely begin
 * with the same words.
 */
const FILENAME_RE = /\.(jpe?g|png|webp|gif|heic|heif|avif|bmp|tiff?|svg)$/i;
// Anchored: the whole alt is a machine word, optionally followed by a counter in
// any of the forms the operating systems produce — `Untitled-1`, `photo (2)`,
// a bare `download`, `SKU_01`, `hero-1`. Anchoring to the end is what keeps a
// real description that merely opens with one of these words ("Product photo of
// a linen shirt on a hanger") out of the list.
const FILE_PREFIX_RE =
  /^(img|image|photo|pic|pics|picture|dsc|dscn|dscf|pxl|screenshot|screen[ _-]?shot|sku|untitled|download|file|asset|media|product|default|hero|thumbnail|unnamed|banner|alt)(?:[\s_-]*\d[\d\s_.:-]*|[\s_(-]*\(\d+\))?$/i;
// Not anchored: these prefixes never open a real description, so a digit
// anywhere after them is enough. Covers `Screenshot 2024-01-01 at 10.30.45` and
// `WhatsApp Image 2024-01-01 at 10.30.45`, which carry a full date and time.
const FILE_PREFIX_LOOSE_RE =
  /^(img|dsc|dscn|dscf|pxl|screenshot|screen[ _-]?shot|whatsapp[\s_-]*image|wechat[\s_-]*img)[\s_-]*\d/i;
// `Product photo` / `Product image` as the entire alt. Anchored so the same
// words opening a real description stay clean.
const PRODUCT_PAIRED_RE = /^product[\s_-]+(image|photo)$/i;
// Default names from non-Latin camera apps. A vocabulary can never be complete
// here — these are the four that show up in practice.
const NATIVE_PREFIX_RE = /^(微信图片|微信截图|スクリーンショット|스크린샷)/i;
const BARE_NUMBER_RE = /^[\s\d\-_.:/()]+$/;
const HASH_RE = /^[a-f0-9]{16,}$/i;

/**
 * Normalises an image URL to a key that survives the round trip between
 * /products.json, /products/{handle}.js and the rendered page. The three
 * sources disagree on host, query string and the size suffix Shopify injects
 * into CDN filenames, so all of that is stripped before comparison.
 */
function normalizeImageKey(raw: string): string {
  if (!raw) return "";
  let p = raw.trim();
  p = p.replace(/^(?:https?:)?\/\/[^/]+/i, "");
  p = p.replace(/[?#].*$/, "");
  p = p.replace(/_\d+x\d*(?=\.[a-z]{2,5}$)/i, "");
  p = p.replace(
    /_(pico|icon|thumb|small|compact|medium|large|grande|1024x1024|2048x2048|master)(?=\.[a-z]{2,5}$)/i,
    "",
  );
  // Shopify serves the same file under two path shapes depending on era:
  // /s/files/... (classic) and /cdn/shop/files/... (current). Flattening both
  // to /files/... is what lets a page URL match a record URL at all.
  p = p.replace(/^\/cdn\/shop\//i, "/");
  p = p.replace(/^\/s\//i, "/");
  return p.toLowerCase();
}

/**
 * Reads /products/{handle}.js and returns image key -> stored alt.
 *
 * `media[]` is the array that carries alt text; `images[]` is bare URL strings
 * with no alt at all, which is why the scanner never trusted /products.json for
 * this. A null value here means "the record genuinely has no alt", which is a
 * different diagnosis from "we couldn't read the record" — hence the null
 * return for a parse failure.
 */
function parseStoredAltMap(body: string): Map<string, string | null> | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const product = parsed as {
    media?: Array<{ src?: unknown; alt?: unknown }>;
    featured_image?: unknown;
  };

  const map = new Map<string, string | null>();
  const media = Array.isArray(product.media) ? product.media : [];
  for (const m of media) {
    if (!m || typeof m !== "object") continue;
    const src = typeof m.src === "string" ? m.src : "";
    const key = normalizeImageKey(src);
    if (!key) continue;
    const alt = typeof m.alt === "string" ? m.alt : null;
    if (!map.has(key)) map.set(key, alt);
  }
  return map;
}

/**
 * Attributes an <img> to the theme or an app. Two signals only, both cheap and
 * both from the markup itself: the tag's own class/id, and a Shopify block
 * marker immediately before it. Anything unrecognised is called "theme",
 * because on a product page the theme renders the overwhelming majority of
 * images — guessing "app" there would send owners to the wrong support desk.
 */
function classifyOwner(tag: string, preceding: string): ImageOwner {
  const lower = tag.toLowerCase();
  if (APP_FINGERPRINT_RE.test(lower)) return "app";

  // A widget wraps its markup in <div id="shopify-block-...">. Look back a short
  // window for that marker, but stop at the previous section close so an app
  // block earlier in the page can't claim images that belong to the theme.
  const window = preceding.slice(-600);
  const lastSectionClose = window.lastIndexOf("</section>");
  const tail = lastSectionClose >= 0 ? window.slice(lastSectionClose) : window;
  if (/shopify-block|shopify-app-block/i.test(tail)) return "app";

  return "theme";
}

/** Decodes the handful of entities that show up inside alt attributes. */
function decodeEntities(s: string): string {
  return s
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ");
}

function classifyAlt(
  alt: string | null,
  ctx: { title: string; storedAlt?: string | null },
): AltIssue {
  // A stored value that never reached the page is the one diagnosis a merchant
  // cannot act on alone, so it outranks everything else. Checked first because
  // it also decides how "no alt" should be labelled below.
  const hasStored =
    typeof ctx.storedAlt === "string" && ctx.storedAlt.trim().length > 0;

  if (alt === null) return hasStored ? "dropped" : "absent";

  const a = alt.trim();
  if (!a) return hasStored ? "dropped" : "empty";

  // Title match is checked before length and before the shape test on purpose.
  // Many product titles are short ("Mug", "Linen Shirt"), so a title-copied alt
  // would otherwise be misfiled as "too short". "Auto-filled from the title" is
  // the more useful diagnosis: it tells the owner exactly what happened.
  const title = ctx.title;
  if (title) {
    const norm = (x: string) => x.toLowerCase().replace(/\s+/g, " ").trim();
    const na = norm(a);
    const nt = norm(title);
    if (na === nt) return "autofilled";
    // Titles with a trailing size/colour suffix still count as auto-filled.
    if (na.startsWith(nt) && a.length <= title.length + 12) {
      return "autofilled";
    }
  }

  // Shape before length. A filename is usually long enough to pass a character
  // count while telling a screen reader nothing, so length alone under-reports.
  // These return "filename" rather than "too_short" because the fix differs:
  // a machine name is deleted and rewritten, a short phrase is completed.
  if (
    FILENAME_RE.test(a) ||
    FILE_PREFIX_RE.test(a) ||
    FILE_PREFIX_LOOSE_RE.test(a) ||
    PRODUCT_PAIRED_RE.test(a) ||
    NATIVE_PREFIX_RE.test(a) ||
    BARE_NUMBER_RE.test(a) ||
    HASH_RE.test(a)
  ) {
    return "filename";
  }

  if (a.length < 15) return "too_short";
  return "ok";
}

/**
 * Pulls <img> tags out of a product page and classifies their alt text.
 *
 * Regex instead of a DOM parser on purpose: we only need the alt attribute of
 * a handful of tags, and pulling in cheerio/jsdom for that would add a build
 * dependency for no accuracy gain. The pattern tolerates attribute order,
 * single/double quotes and self-closing tags.
 */
/**
 * Product photos are identified by three signals, strongest first:
 *
 *   1. the image key appears in the product record's media list
 *   2. the <img> carries data-media-id, which Shopify's own media markup sets
 *   3. the nearest unclosed container before it is a product gallery
 *
 * Deliberately not using the URL path: on current Shopify stores every file —
 * product photo or promo banner — sits under /s/files/1/<shop>/files/, so the
 * path says nothing. Verified against two stores before writing this.
 */
const PRODUCT_MEDIA_ATTR_RE = /\bdata-media-?id\s*=/i;
const PRODUCT_CONTAINER_RE =
  /(product[-_]?(gallery|media|image|photo|slider|thumbnail)|featured[-_]?(image|media|product)|main[-_]?product[-_]?image|product__media|product-single__photo|product-image-container|product__photo)/i;

function isProductPhoto(tag: string, preceding: string): boolean {
  if (PRODUCT_MEDIA_ATTR_RE.test(tag)) return true;
  // Cut at the last container close, so a banner that merely follows the
  // gallery on the page doesn't inherit the gallery's class.
  const window = preceding.slice(-1200);
  const lastClose = Math.max(
    window.lastIndexOf("</div>"),
    window.lastIndexOf("</section>"),
    window.lastIndexOf("</li>"),
    window.lastIndexOf("</ul>"),
  );
  const tail = lastClose >= 0 ? window.slice(lastClose) : window;
  return PRODUCT_CONTAINER_RE.test(tail);
}

export function auditProductHtml(
  html: string,
  productTitle: string,
  storedAltByImage: Map<string, string | null> | null = null,
): PageAltStats {
  const stats: PageAltStats = {
    total: 0,
    absent: 0,
    empty: 0,
    dropped: 0,
    autofilled: 0,
    duplicate: 0,
    filename: 0,
    tooShort: 0,
    ok: 0,
    missing: 0,
    byOwner: { theme: 0, app: 0, unknown: 0 },
    sampleAlt: null,
    worst: "ok",
    worstOwner: "unknown",
    worstAlt: null,
    product: {
      total: 0,
      absent: 0,
      empty: 0,
      dropped: 0,
      autofilled: 0,
      duplicate: 0,
      filename: 0,
      tooShort: 0,
      ok: 0,
      missing: 0,
    },
    otherTotal: 0,
    otherMissing: 0,
    scope: "page",
  };

  const imgRe = /<img\b[^>]*>/gi;
  const altRe = /\balt\s*=\s*(?:"([^"]*)"|'([^']*)')/i;
  const srcRe = /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)')/i;
  const dataSrcRe = /\bdata-src\s*=\s*(?:"([^"]*)"|'([^']*)')/i;
  const srcsetRe = /\b(?:data-srcset|srcset)\s*=\s*(?:"([^"]*)"|'([^']*)')/i;
  const classRe = /\bclass\s*=\s*(?:"([^"]*)"|'([^']*)')/i;

  // A blank pixel or SVG stub in `src` means the tag is a lazy-load shell.
  const PLACEHOLDER_RE =
    /(placeholder|blank\.(?:gif|png|svg)|spacer|transparent\.(?:gif|png)|1x1|pixel\.(?:gif|png))/i;

  const rank: Record<AltIssue, number> = {
    dropped: 7,
    absent: 6,
    empty: 5,
    autofilled: 4,
    // A machine name carries no information at all, so it outranks a repeated
    // alt: the duplicate at least describes one image correctly.
    filename: 3,
    duplicate: 2,
    too_short: 1,
    ok: 0,
  };

  const pick = (m: RegExpMatchArray | null) => (m ? (m[1] ?? m[2] ?? "") : "");

  type Candidate = {
    key: string;
    alt: string | null;
    owner: ImageOwner;
    /** Product photo rather than page chrome. Decides which tally it lands in. */
    isProduct: boolean;
  };
  const candidates: Candidate[] = [];
  const seenKeys = new Set<string>();

  // Two passes instead of one: the duplicate check needs every alt on the page
  // before any single image can be judged, so the first pass only collects.
  for (const m of html.matchAll(imgRe)) {
    const tag = m[0];
    const at = m.index ?? 0;

    const srcRaw = pick(tag.match(srcRe));
    const dataSrc = pick(tag.match(dataSrcRe));
    const srcset = pick(tag.match(srcsetRe));
    const cls = pick(tag.match(classRe));

    // Lazy-loading themes park a blank pixel in `src` and put the real file in
    // `data-src` or `srcset`. Reading only `src` would classify those images by
    // their placeholder and report a well-described photo as missing — a false
    // positive that costs us the store owner's trust the moment they check.
    const srcsetFirst = (srcset.split(",")[0] ?? "").trim().split(/\s+/)[0] ?? "";
    const src =
      [dataSrc, srcsetFirst, srcRaw].find(
        (c) => c && !c.startsWith("data:") && !PLACEHOLDER_RE.test(c),
      ) ?? "";

    // Skip chrome: logos, icons, payment badges, spacers, inline data URIs.
    if (DECORATIVE_RE.test(src) || DECORATIVE_RE.test(cls)) continue;
    if (!src) continue;
    // Only count images that actually load from a CDN or the store itself.
    if (!(src.startsWith("http") || src.startsWith("//") || src.startsWith("/"))) {
      continue;
    }

    // Slider themes clone their slides: the same file ships twice, once hidden.
    // Counting it twice inflates both the image total and the duplicate signal.
    const key = normalizeImageKey(src);
    if (key && seenKeys.has(key)) continue;
    if (key) seenKeys.add(key);

    const altM = tag.match(altRe);
    const alt = altM ? decodeEntities(altM[1] ?? altM[2] ?? "") : null;

    // A key present in the product record is the hardest possible signal: the
    // store itself says this file is a product image.
    const hasRecord = !!key && !!storedAltByImage && storedAltByImage.has(key);
    candidates.push({
      key,
      alt,
      owner: classifyOwner(tag, html.slice(0, at)),
      isProduct: hasRecord || isProductPhoto(tag, html.slice(0, at)),
    });
  }

  // Same alt on two different images means at most one of them is described.
  const altCounts = new Map<string, number>();
  const normAlt = (v: string | null) =>
    v ? v.trim().toLowerCase().replace(/\s+/g, " ") : "";
  for (const c of candidates) {
    const n = normAlt(c.alt);
    if (!n) continue;
    altCounts.set(n, (altCounts.get(n) ?? 0) + 1);
  }

  const bumpTally = (t: AltTally, issue: AltIssue) => {
    t.total += 1;
    switch (issue) {
      case "absent":
        t.absent += 1;
        break;
      case "empty":
        t.empty += 1;
        break;
      case "dropped":
        t.dropped += 1;
        break;
      case "autofilled":
        t.autofilled += 1;
        break;
      case "duplicate":
        t.duplicate += 1;
        break;
      case "filename":
        t.filename += 1;
        break;
      case "too_short":
        t.tooShort += 1;
        break;
      default:
        t.ok += 1;
    }
    t.missing = t.absent + t.empty + t.dropped;
  };

  const anyProduct = candidates.some((c) => c.isProduct);
  const firstProduct = candidates.find((c) => c.isProduct);
  if (firstProduct) stats.worstOwner = firstProduct.owner;
  else if (candidates.length > 0) stats.worstOwner = candidates[0].owner;

  for (const c of candidates) {
    // The owner breakdown explains the headline numbers, so it follows the
    // same scope as them: product photos only.
    if (c.isProduct) {
      stats.byOwner[c.owner] += 1;
    } else {
      stats.otherTotal += 1;
      // Logos, icons, badges and payment marks never reach this point — they
      // are filtered out before counting. Everything left is page content:
      // banners, promo tiles, collection cards. Count the ones with no alt so
      // the report can name a real gap instead of calling the lot decoration.
      if (c.alt === null || !c.alt.trim()) stats.otherMissing += 1;
    }

    if (stats.sampleAlt === null && c.alt && c.alt.trim()) {
      stats.sampleAlt = c.alt.trim().slice(0, 120);
    }

    // A missing key means we have no stored record for this image, so "dropped"
    // is unknowable here and the image falls back to absent/empty. That is the
    // honest answer when /products/{handle}.js didn't come back.
    const storedAlt =
      storedAltByImage && c.key ? (storedAltByImage.get(c.key) ?? null) : null;

    let issue = classifyAlt(c.alt, { title: productTitle, storedAlt });

    // Only a passing or merely-short alt gets upgraded to "duplicate". A title
    // copy, an empty value or a dropped value is already a more precise
    // diagnosis and shouldn't be masked by the repetition signal.
    if (issue === "ok" || issue === "too_short") {
      const n = normAlt(c.alt);
      if (n && (altCounts.get(n) ?? 0) > 1) issue = "duplicate";
    }

    bumpTally(stats, issue);
    if (c.isProduct) bumpTally(stats.product, issue);

    // The example a merchant reads should be a product photo. Page chrome is
    // already out of the headline numbers, so letting a banner win "worst"
    // would put a promo strip in the report.
    if ((c.isProduct || !anyProduct) && rank[issue] > rank[stats.worst]) {
      stats.worst = issue;
      stats.worstOwner = c.owner;
      // For a dropped image the interesting text is the one that never
      // rendered, so fall back to the stored value rather than to nothing.
      const shownAlt =
        c.alt && c.alt.trim()
          ? c.alt.trim()
          : storedAlt && storedAlt.trim()
            ? storedAlt.trim()
            : null;
      stats.worstAlt = shownAlt ? shownAlt.slice(0, 120) : null;
    }
  }

  stats.missing = stats.absent + stats.empty + stats.dropped;
  stats.scope = stats.product.total > 0 ? "product" : "page";
  return stats;
}

/* ------------------------------------------------------------------ */
/* Scan orchestration                                                  */
/* ------------------------------------------------------------------ */

async function samplePages(
  domain: string,
  products: JsonProduct[],
  budgetEnd: number,
): Promise<{
  pages: Array<{
    handle: string;
    title: string;
    stats: PageAltStats;
    /** True when /products/{handle}.js was read, so "dropped" was checkable. */
    recordRead: boolean;
  }>;
  partial: boolean;
  rateLimited: boolean;
}> {
  const targets = products
    .filter((p) => typeof p.handle === "string" && p.handle.length > 0)
    .slice(0, MAX_SAMPLED_PAGES)
    .map((p) => ({ handle: p.handle as string, title: (p.title ?? "").trim() }));

  const out: Array<{
    handle: string;
    title: string;
    stats: PageAltStats;
    /** True when /products/{handle}.js was read, so "dropped" was checkable. */
    recordRead: boolean;
  }> = [];
  let partial = false;
  let rateLimited = false;

  for (let i = 0; i < targets.length; i += SAMPLE_CONCURRENCY) {
    if (Date.now() > budgetEnd) {
      partial = true;
      break;
    }
    const batch = targets.slice(i, i + SAMPLE_CONCURRENCY);
    const results = await Promise.all(
      batch.map(async (t) => {
        const pageUrl = `https://${domain}/products/${encodeURIComponent(t.handle)}`;
        const recordUrl = `https://${domain}/products/${encodeURIComponent(t.handle)}.js`;

        // The rendered page and its .js record go out together. Sequentially
        // they would double the wall-clock time of every scan; fired in
        // parallel the extra cost is one same-origin request per sampled page,
        // which is why the budget above didn't need to move.
        //
        // The .js record is the only place the STORED alt text is readable —
        // /products.json returns alt: null even when the field is filled in.
        // Without it, "the merchant wrote alt text and the theme dropped it"
        // is indistinguishable from "the merchant never wrote any".
        const res = await timedFetch(pageUrl, budgetEnd);
        if (res && (res.status === 429 || isRateLimitBody(res.body))) rateLimited = true;
        if (!res || !res.ok) return null;
        // A throttled body is 200 and would otherwise be audited as HTML,
        // counting as a page with zero images.
        if (isRateLimitBody(res.body)) return null;

        // Fired only after the page came back: a page we couldn't read needs no
        // record, and holding the record to one round trip keeps the number of
        // simultaneous connections identical to what it was before this check
        // existed. Going parallel here pushed a sampled batch over the budget
        // and cost pages — coverage is worth more than one RTT.
        const recordRes = await timedFetch(recordUrl, budgetEnd);
        if (recordRes && (recordRes.status === 429 || isRateLimitBody(recordRes.body))) {
          rateLimited = true;
        }

        const stored =
          recordRes && recordRes.ok ? parseStoredAltMap(recordRes.body) : null;

        return {
          handle: t.handle,
          title: t.title,
          stats: auditProductHtml(res.body, t.title, stored),
          recordRead: stored !== null,
        };
      }),
    );
    for (const r of results) {
      if (r) out.push(r);
      else partial = true;
    }
    // If every page in the first batch was throttled, stop hammering the store.
    if (rateLimited && out.length === 0 && i === 0) break;
  }

  return { pages: out, partial, rateLimited };
}

/**
 * True when a scan of this domain would be served from the in-memory cache.
 *
 * The throttle in scanner-limit.server.ts uses this so that re-opening a
 * report — or refreshing it — costs the visitor nothing. Only a request that
 * would actually go out to a store counts against the hourly allowance, which
 * is also the only kind that could be aimed at a list of shops.
 */
export function hasCachedReport(rawDomain: string): boolean {
  const domain = normalizeDomain(rawDomain);
  if (!domain) return false;
  const cached = cache.get(domain);
  return !!cached && Date.now() - cached.at < CACHE_TTL_MS;
}

/**
 * Runs a full scan. Always resolves — failures come back as `{ ok: false }`
 * with a reason the UI can render as plain English.
 */
export async function runScan(rawDomain: string): Promise<ScanResult> {
  const started = Date.now();
  const budgetEnd = started + SCAN_BUDGET_MS;

  const domain = normalizeDomain(rawDomain);
  if (!domain) {
    return {
      ok: false,
      reason: "invalid_domain",
      message:
        "That doesn't look like a store address. Try something like yourstore.com or yourstore.myshopify.com.",
    };
  }
  if (isBlockedHost(domain)) {
    return {
      ok: false,
      reason: "blocked_host",
      message: "That address isn't a public store we can scan.",
    };
  }

  const cached = cache.get(domain);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
    return { ok: true, report: cached.report };
  }

  // Step 1 — ask permission.
  const robots = await readRobots(domain, budgetEnd);
  if (!robots) {
    return {
      ok: false,
      reason: "unreachable",
      message:
        "We couldn't reach that store. Check the address, or the site may be down or blocking automated requests.",
    };
  }
  if (robots.disallowAll) {
    return {
      ok: false,
      reason: "robots_disallow",
      message:
        "That store's robots.txt asks automated tools not to scan it. We respect that and stop here.",
    };
  }
  if (robots.disallowProductJson && robots.disallowProductPages) {
    return {
      ok: false,
      reason: "robots_disallow",
      message:
        "That store's robots.txt blocks automated reading of product data. We respect that and stop here.",
    };
  }

  // Step 2 — size the catalogue.
  let products: JsonProduct[] = [];
  let productsCapped = false;
  let rateLimited = false;
  /** Set only when we had to ask. A successful /products.json already proves it. */
  let shopifySignal: "yes" | "no" | "unknown" | null = null;

  if (!robots.disallowProductJson) {
    const feed = await readProductsJson(domain, budgetEnd);
    if (feed.status === "ok") {
      products = feed.products;
      productsCapped = feed.capped;
    } else if (feed.status === "ratelimited") {
      rateLimited = true;
    }
  }

  // Asked here rather than at the sitemap stage: by then the budget is usually
  // spent, the homepage request returns nothing, and "unknown" would be
  // reported as a slow store instead of the verdict it actually is.
  if (products.length === 0 && !robots.disallowProductPages) {
    shopifySignal = await detectShopify(domain, budgetEnd);
  }

  const notes: string[] = [];

  // Step 3 — sample rendered product pages, which is where the truth lives.
  let pages: Array<{
    handle: string;
    title: string;
    stats: PageAltStats;
    /** True when /products/{handle}.js was read, so "dropped" was checkable. */
    recordRead: boolean;
  }> = [];
  let partial = false;

  if (!robots.disallowProductPages && products.length > 0) {
    const sampled = await samplePages(domain, products, budgetEnd);
    pages = sampled.pages;
    partial = partial || sampled.partial;
    rateLimited = rateLimited || sampled.rateLimited;
  }

  // Fallback: no products.json (blocked, disabled or throttled) — try the
  // sitemap so the scan still produces something instead of a dead end.
  //
  // A sitemap is not evidence of platform: any store can expose /products/
  // URLs. Auditing them without checking would hand a confident-looking report
  // to someone who isn't even on Shopify, so the storefront is identified
  // first and the fallback only runs when the answer is yes.
  if (pages.length === 0 && !robots.disallowProductPages && products.length === 0) {
    if (shopifySignal === "yes") {
      const sitemap = await sampleFromSitemap(domain, budgetEnd);
      rateLimited = rateLimited || sitemap.rateLimited;
      if (sitemap.pages.length > 0) {
        pages = sitemap.pages;
        partial = true;
        notes.push(
          "This store's public product feed wasn't available, so the audit used its sitemap instead. Coverage is smaller but the ratio still holds.",
        );
      }
    }
  }

  if (pages.length === 0) {
    // Throttling is reported as itself. Calling it "not a Shopify store" would
    // send the owner looking for a problem that doesn't exist.
    if (rateLimited) {
      return {
        ok: false,
        reason: "ratelimited",
        message:
          "Shopify is temporarily rate-limiting automated requests to this store (HTTP 429). This isn't a problem with your store — wait a minute and try again.",
      };
    }
    if (products.length === 0 && shopifySignal === "yes") {
      return {
        ok: false,
        reason: "feed_unavailable",
        message:
          "This store doesn't allow automated visitors to read its product pages, so there's nothing here we can measure. That's a deliberate store setting rather than a problem with your address — and it's exactly why the app exists: with your permission it reads your products through Shopify's own API, which storefront blocking never touches.",
      };
    }
    if (products.length === 0 && shopifySignal === "unknown") {
      return {
        ok: false,
        reason: "unreachable",
        message:
          "We couldn't read this store's homepage or its product data in time. That's usually a slow or protected storefront rather than a wrong address — try again in a minute. If it keeps happening, the app takes a different route: with your permission it reads your products through Shopify's own API instead of your public pages.",
      };
    }
    if (products.length === 0) {
      return {
        ok: false,
        reason: "not_shopify",
        message:
          "That address doesn't look like a Shopify store — nothing on the homepage points at Shopify, and there's no public product feed. This scanner only reads Shopify storefronts.",
      };
    }
    return {
      ok: false,
      reason: "unreachable",
      message:
        "We found this store's products but couldn't load a single product page to check its images — the store is blocking automated visits to them. That's a store setting, not a fault in your catalogue. The app reads the same images through Shopify's own API instead, so it never hits this wall.",
    };
  }

  // Step 4 — aggregate.
  //
  // Two tallies, because the headline has to be product photos. When no page
  // could be scoped, the product tally is empty and we fall back to the
  // whole-page numbers rather than printing a report full of zeros.
  const scopedPages = pages.filter((p) => p.stats.scope === "product").length;
  const scope: "product" | "page" = scopedPages > 0 ? "product" : "page";

  const totals = pages.reduce(
    (acc, p) => {
      const t = scope === "page" ? p.stats : p.stats.product;
      acc.total += t.total;
      acc.absent += t.absent;
      acc.empty += t.empty;
      acc.dropped += t.dropped;
      acc.autofilled += t.autofilled;
      acc.duplicate += t.duplicate;
      acc.filename += t.filename;
      acc.tooShort += t.tooShort;
      acc.ok += t.ok;
      acc.theme += p.stats.byOwner.theme;
      acc.app += p.stats.byOwner.app;
      acc.unknown += p.stats.byOwner.unknown;
      acc.pageChrome += p.stats.otherTotal;
      acc.pageChromeMissing += p.stats.otherMissing;
      return acc;
    },
    {
      total: 0,
      absent: 0,
      empty: 0,
      dropped: 0,
      autofilled: 0,
      duplicate: 0,
      filename: 0,
      tooShort: 0,
      ok: 0,
      theme: 0,
      app: 0,
      unknown: 0,
      pageChrome: 0,
      pageChromeMissing: 0,
    },
  );

  const missing = totals.absent + totals.empty + totals.dropped;

  const imagesFound = products.reduce(
    (n, p) => n + (Array.isArray(p.images) ? p.images.length : 0),
    0,
  );

  const coverageScore =
    totals.total > 0 ? Math.round((totals.ok / totals.total) * 100) : 0;

  // Examples: prefer the worst offenders, then a clean one for contrast.
  const sorted = [...pages].sort((a, b) => {
    const order: Record<AltIssue, number> = {
      dropped: 0,
      absent: 1,
      empty: 2,
      autofilled: 3,
      filename: 4,
      duplicate: 5,
      too_short: 6,
      ok: 7,
    };
    return order[a.stats.worst] - order[b.stats.worst];
  });

  const examples: ScanExample[] = sorted.slice(0, 3).map((p) => ({
    handle: p.handle,
    title: p.title,
    issue: p.stats.worst,
    sampleAlt: p.stats.worstAlt ?? p.stats.sampleAlt,
    owner: p.stats.worstOwner,
  }));

  const clean = sorted.find((p) => p.stats.worst === "ok" && p.stats.total > 0);
  if (clean && examples.length < 4) {
    examples.push({
      handle: clean.handle,
      title: clean.title,
      issue: "ok",
      sampleAlt: clean.stats.sampleAlt,
      owner: clean.stats.worstOwner,
    });
  }

  if (rateLimited) {
    notes.push(
      "Shopify throttled some of our requests to this store while the scan ran, so fewer pages were read than planned. That is a limit on automated traffic, not a problem with your store — scanning again in a minute usually gets further.",
    );
  }
  if (partial) {
    notes.push(
      "Some product pages couldn't be loaded in time, so the numbers are based on the pages we did read.",
    );
  }
  if (productsCapped) {
    notes.push(
      `This store has more than ${MAX_PRODUCTS} products. We read the first ${MAX_PRODUCTS} and sampled ${pages.length} product pages.`,
    );
  }
  const recordsRead = pages.filter((p) => p.recordRead).length;

  notes.push(
    scope === "product"
      ? "The coverage score is the share of sampled product photos whose alt text actually describes the image. Missing, empty, dropped, title-copied, duplicated, file-name and too-short alt text all count against it."
      : "The coverage score is the share of all sampled images whose alt text actually describes the image. Missing, empty, dropped, title-copied, duplicated, file-name and too-short alt text all count against it.",
  );
  if (scope === "product") {
    notes.push(
      totals.pageChrome > 0
        ? totals.pageChromeMissing > 0
          ? `These numbers cover product photos only. The same pages also rendered ${totals.pageChrome} other images — banners, promo tiles, collection cards — and ${totals.pageChromeMissing} of them have no alt text at all. They belong to your theme rather than to a product record, so nothing here fills them in; the theme editor is where they get fixed.`
          : `These numbers cover product photos only. The same pages also rendered ${totals.pageChrome} other images — banners, promo tiles, collection cards — and every one of them has alt text. They belong to your theme, not to a product record, so they stay out of the score.`
        : "These numbers cover product photos only.",
    );
  } else {
    notes.push(
      "We couldn't tell which images on these pages are product photos, so the numbers count every image on the page. On a banner-heavy theme that overstates how many product images are missing alt text.",
    );
  }
  if (totals.dropped > 0) {
    notes.push(
      `${totals.dropped} image${totals.dropped === 1 ? "" : "s"} have alt text saved on the product but none on the page. That's not an editing job — the theme or an app is discarding the value, and rewriting the alt text won't change anything until that's fixed.`,
    );
  }
  if (recordsRead === 0) {
    notes.push(
      "We couldn't read this store's product records, so we can't tell you whether any alt text is being dropped between the admin and the page. Missing and empty alt text is still accurate.",
    );
  } else if (recordsRead < pages.length) {
    notes.push(
      `We could read product records for ${recordsRead} of ${pages.length} sampled pages, so the dropped-alt count is a partial picture.`,
    );
  }
  notes.push(
    "This is an automated sample of publicly accessible pages, not a guaranteed audit. Figures are indicative, not exact, and are not a promise of any SEO or ranking outcome.",
  );

  const report: ScanReport = {
    domain,
    productsFound: products.length,
    productsCapped,
    imagesFound,
    pagesSampled: pages.length,
    coverageScore,
    scope,
    scopedPages,
    pageChrome: totals.pageChrome,
    pageChromeMissing: totals.pageChromeMissing,
    breakdown: {
      absent: totals.absent,
      empty: totals.empty,
      dropped: totals.dropped,
      autofilled: totals.autofilled,
      duplicate: totals.duplicate,
      filename: totals.filename,
      tooShort: totals.tooShort,
      ok: totals.ok,
      missing,
      total: totals.total,
    },
    ownerBreakdown: {
      theme: totals.theme,
      app: totals.app,
      unknown: totals.unknown,
    },
    examples,
    partial,
    rateLimited,
    notes,
    scannedAt: new Date().toISOString(),
  };

  cache.set(domain, { at: Date.now(), report });
  if (cache.size > 200) {
    // Cheap eviction: drop the oldest entry.
    const oldest = [...cache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
    if (oldest) cache.delete(oldest[0]);
  }

  return { ok: true, report };
}

/**
 * Last-resort fallback when products.json is unavailable: read the product
 * sitemap, take the first few product URLs, and audit those pages directly.
 * Deliberately capped so a huge sitemap can't blow the time budget.
 */
async function sampleFromSitemap(
  domain: string,
  budgetEnd: number,
): Promise<{
  pages: Array<{
    handle: string;
    title: string;
    stats: PageAltStats;
    /** True when /products/{handle}.js was read, so "dropped" was checkable. */
    recordRead: boolean;
  }>;
  rateLimited: boolean;
}> {
  const out: Array<{
    handle: string;
    title: string;
    stats: PageAltStats;
    /** True when /products/{handle}.js was read, so "dropped" was checkable. */
    recordRead: boolean;
  }> = [];
  let rateLimited = false;

  for (const path of ["/sitemap_products_1.xml", "/sitemap.xml"]) {
    if (Date.now() > budgetEnd) break;
    const res = await timedFetch(`https://${domain}${path}`, budgetEnd);
    if (res && (res.status === 429 || isRateLimitBody(res.body))) rateLimited = true;
    if (!res || !res.ok) continue;

    const xml = res.body;
    const locs = [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)]
      .map((m) => m[1])
      .filter((u) => /\/products\//i.test(u))
      .slice(0, MAX_SAMPLED_PAGES);

    if (locs.length === 0) continue;

    for (let i = 0; i < locs.length; i += SAMPLE_CONCURRENCY) {
      if (Date.now() > budgetEnd) break;
      const batch = locs.slice(i, i + SAMPLE_CONCURRENCY);
      const results = await Promise.all(
        batch.map(async (url) => {
          const r = await timedFetch(url, budgetEnd);
          if (r && (r.status === 429 || isRateLimitBody(r.body))) rateLimited = true;
          if (!r || !r.ok) return null;
          if (isRateLimitBody(r.body)) return null;
          // timedFetch already decoded the body; there is no .text() on it.
          const html = r.body;
          const handle =
            url.replace(/[?#].*$/, "").split("/products/")[1]?.replace(/\/$/, "") ?? url;
          // The sitemap path never reads a product record, so "dropped" cannot
          // be detected here and the report must say so rather than print a
          // confident zero.
          return {
            handle,
            title: "",
            stats: auditProductHtml(html, ""),
            recordRead: false,
          };
        }),
      );
      for (const r of results) if (r) out.push(r);
    }
    if (out.length > 0) break;
  }

  return { pages: out, rateLimited };
}

/** Exposed for the settings page footer / debugging. */
export function scannerLimits() {
  return {
    maxProducts: MAX_PRODUCTS,
    maxSampledPages: MAX_SAMPLED_PAGES,
    budgetMs: SCAN_BUDGET_MS,
  };
}
