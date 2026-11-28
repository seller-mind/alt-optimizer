import { json } from "@remix-run/node";
import { useLoaderData } from "@remix-run/react";

/**
 * Public pricing page.
 *
 * Exists so that directory listings (SaaShub and others) have a pricing URL on
 * the same domain as the product. Amounts and quotas must stay identical to
 * `app/constants.ts` and `app/billing-plans.ts` — those two files are what
 * Shopify actually charges against.
 */

export const meta = () => [
  { title: "Pricing — AltOptimizer | Free, then $9 / $19 / $49" },
  {
    name: "description",
    content:
      "AltOptimizer pricing: start free with 50 AI generations per month. Starter $9, Professional $19, Business $49.",
  },
];

// The canonical matters here more than on /scanner: this page exists to be
// linked from directory listings, and those listings routinely append tracking
// parameters. Without a canonical, every ?utm_source= variant counts as a
// separate URL and the page's signals get split across them.
export const links = () => [
  { rel: "canonical", href: "https://altoptimizer.podcrisp.com/pricing" },
];

type Plan = {
  key: string;
  name: string;
  price: number;
  quota: number;
  tagline: string;
};

// Structured data for the pricing page (2026-11-28).
//
// /scanner has carried SoftwareApplication + FAQPage since launch; this page,
// which is where a directory visitor actually decides whether to install, had
// none. The offers are built from the same `plans` array the page renders, and
// that array mirrors app/constants.ts -- the file Shopify actually bills
// against. Deriving them instead of hard-coding a second copy means the markup
// cannot drift away from the prices a visitor sees.
const structuredData = (plans: Plan[]) => ({
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  name: "AltOptimizer",
  applicationCategory: "BusinessApplication",
  applicationSubCategory: "SEO Audit Tool",
  operatingSystem: "Shopify",
  url: "https://altoptimizer.podcrisp.com/pricing",
  description:
    "Shopify app that scans a catalogue for images AI search and screen readers cannot read, then writes per-image and per-variant alt text, with review before writing and one-step rollback.",
  offers: plans.map((plan) => ({
    "@type": "Offer",
    name: plan.name,
    price: String(plan.price),
    priceCurrency: "USD",
    description: `${plan.quota.toLocaleString("en-US")} AI generations per month`,
  })),
});

export const loader = async () => {
  const plans: Plan[] = [
    {
      key: "free",
      name: "Free",
      price: 0,
      quota: 50,
      tagline: "Perfect for trying out AltOptimizer",
    },
    {
      key: "starter",
      name: "Starter",
      price: 9,
      quota: 300,
      tagline: "For small stores getting started",
    },
    {
      key: "professional",
      name: "Professional",
      price: 19,
      quota: 1000,
      tagline: "For growing businesses",
    },
    {
      key: "business",
      name: "Business",
      price: 49,
      quota: 5000,
      tagline: "For high-volume stores",
    },
  ];

  return json({ plans, lastUpdated: "2026-11-17" });
};

const s = {
  page: {
    maxWidth: 1000,
    margin: "0 auto",
    padding: "48px 20px 64px",
    fontFamily:
      "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
    color: "#202223",
  } as React.CSSProperties,
  h1: { fontSize: 32, fontWeight: 600, marginBottom: 8 } as React.CSSProperties,
  sub: {
    color: "#666",
    fontSize: 15,
    lineHeight: 1.6,
    marginBottom: 36,
    maxWidth: 620,
  } as React.CSSProperties,
  grid: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
    gap: 16,
    marginBottom: 40,
  } as React.CSSProperties,
  card: {
    background: "#fff",
    border: "1px solid #e1e3e5",
    borderRadius: 10,
    padding: 24,
    display: "flex",
    flexDirection: "column",
  } as React.CSSProperties,
  cardFeatured: {
    background: "#fff",
    border: "2px solid #008060",
    borderRadius: 10,
    padding: 24,
    display: "flex",
    flexDirection: "column",
  } as React.CSSProperties,
  planName: {
    fontSize: 15,
    fontWeight: 600,
    letterSpacing: 0.3,
    textTransform: "uppercase",
    color: "#6d7175",
    marginBottom: 12,
  } as React.CSSProperties,
  price: {
    fontSize: 34,
    fontWeight: 700,
    lineHeight: 1.1,
    marginBottom: 4,
  } as React.CSSProperties,
  per: {
    fontSize: 13,
    color: "#6d7175",
    marginBottom: 16,
  } as React.CSSProperties,
  quota: {
    fontSize: 15,
    fontWeight: 600,
    marginBottom: 6,
  } as React.CSSProperties,
  tagline: {
    fontSize: 13,
    color: "#6d7175",
    lineHeight: 1.5,
    marginBottom: 0,
  } as React.CSSProperties,
  section: { marginBottom: 32 } as React.CSSProperties,
  h2: { fontSize: 20, fontWeight: 600, marginBottom: 12 } as React.CSSProperties,
  p: {
    fontSize: 14,
    lineHeight: 1.7,
    color: "#444",
    marginBottom: 10,
  } as React.CSSProperties,
  ul: {
    fontSize: 14,
    lineHeight: 1.8,
    color: "#444",
    paddingLeft: 20,
    marginBottom: 10,
  } as React.CSSProperties,
  note: {
    fontSize: 13,
    color: "#6d7175",
    lineHeight: 1.7,
    borderTop: "1px solid #e1e3e5",
    paddingTop: 20,
  } as React.CSSProperties,
  a: { color: "#008060" } as React.CSSProperties,
};

export default function PricingPage() {
  const { plans } = useLoaderData<typeof loader>();

  return (
    <div style={s.page}>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(structuredData(plans)),
        }}
      />
      <h1 style={s.h1}>Pricing</h1>
      <p style={s.sub}>
        Every plan includes the full app: catalogue scan, AI readability scoring,
        per-image alt text, review before writing, snapshot and rollback, product
        tags and JSON-LD. Plans differ only in how many AI generations you get
        each month. Start free — no credit card required.
      </p>

      <div style={s.grid}>
        {plans.map((plan) => {
          const featured = plan.key === "professional";
          return (
            <div key={plan.key} style={featured ? s.cardFeatured : s.card}>
              <div style={s.planName}>{plan.name}</div>
              <div style={s.price}>
                {plan.price === 0 ? "$0" : `$${plan.price}`}
              </div>
              <div style={s.per}>
                {plan.price === 0 ? "free forever" : "per month"}
              </div>
              <div style={s.quota}>
                {plan.quota.toLocaleString("en-US")} AI generations / month
              </div>
              <p style={s.tagline}>{plan.tagline}</p>
            </div>
          );
        })}
      </div>

      <div style={s.section}>
        <h2 style={s.h2}>What counts as a generation</h2>
        <p style={s.p}>
          One generation is one product image analysed and one alt text written
          for it. Each variant image counts separately, because each one gets its
          own description. Re-running a scan does not use a generation.
        </p>
      </div>

      <div style={s.section}>
        <h2 style={s.h2}>What every plan includes</h2>
        <ul style={s.ul}>
          <li>Scan the whole catalogue and score every image for AI readability</li>
          <li>Flag images with no alt text, title-copied alt text, or outdated alt text</li>
          <li>A separate, descriptive alt text for each image and each variant</li>
          <li>Side-by-side review — nothing is written until you approve it</li>
          <li>Full snapshot with one-step rollback of any batch</li>
          <li>Product tags and JSON-LD structured data</li>
          <li>No theme changes required</li>
        </ul>
      </div>

      <div style={s.section}>
        <h2 style={s.h2}>Billing</h2>
        <p style={s.p}>
          Paid plans are billed through Shopify and appear on your regular
          Shopify invoice. Change or cancel at any time from the app&apos;s
          settings page or your Shopify admin. Downgrading to Free keeps your
          existing alt text — nothing is reverted or deleted.
        </p>
      </div>

      <div style={s.section}>
        <h2 style={s.h2}>Just want to check your store?</h2>
        <p style={s.p}>
          The free scanner needs no install, no account and no login. Paste a
          store URL and get a readability score in about a minute.{" "}
          <a href="/scanner" style={s.a}>
            Open the free scanner
          </a>
          .
        </p>
      </div>

      <p style={s.note}>
        Prices in USD. All amounts exclude any taxes Shopify applies to your
        region. Questions about a plan?{" "}
        <a href="/terms" style={s.a}>
          Terms
        </a>{" "}
        and{" "}
        <a href="/privacy" style={s.a}>
          Privacy Policy
        </a>{" "}
        apply to all plans.
      </p>
    </div>
  );
}
