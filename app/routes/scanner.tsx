import { json } from "@remix-run/node";
import type { LoaderFunctionArgs, MetaFunction } from "@remix-run/node";
import { Form, useLoaderData, useNavigation } from "@remix-run/react";
import { useState } from "react";
import {
  Page,
  Card,
  BlockStack,
  InlineStack,
  Text,
  Button,
  Banner,
  Badge,
  Divider,
  Box,
} from "@shopify/polaris";
import { runScan } from "~/lib/scanner.server";
import type { ScanReport } from "~/lib/scanner.server";

/**
 * /scanner — the free public alt-text audit.
 *
 * This is the top of the funnel: a store owner types their domain, waits a few
 * seconds, and gets a number. No install, no OAuth, no signup. The only thing
 * it asks for is a domain name that is already public.
 *
 * The scan itself lives in app/lib/scanner.server.ts, which documents the
 * robots.txt gate, the request caps and the no-persistence rule.
 */

const SITE = "https://altoptimizer.podcrisp.com";
const PAGE_URL = `${SITE}/scanner`;
const PAGE_TITLE = "Free Alt Text Scanner for Shopify Stores — AltOptimizer";
const PAGE_DESC =
  "Scan any Shopify store in seconds and see how many product images are missing alt text. Free, no install, no signup, no login.";

export const meta: MetaFunction = () => [
  { title: PAGE_TITLE },
  { name: "description", content: PAGE_DESC },
  { name: "robots", content: "index, follow" },
  { tagName: "link", rel: "canonical", href: PAGE_URL },

  // Without these, pasting the scanner URL into Slack, X or a Discord server
  // renders a bare link with no title and no description. The page is meant to
  // be shared; a naked link is the difference between a click and a scroll-past.
  { property: "og:type", content: "website" },
  { property: "og:site_name", content: "AltOptimizer" },
  { property: "og:title", content: PAGE_TITLE },
  { property: "og:description", content: PAGE_DESC },
  { property: "og:url", content: PAGE_URL },
  { name: "twitter:card", content: "summary" },
  { name: "twitter:title", content: PAGE_TITLE },
  { name: "twitter:description", content: PAGE_DESC },

  {
    "script:ld+json": {
      "@context": "https://schema.org",
      "@type": "SoftwareApplication",
      name: "AltOptimizer Free Alt Text Scanner",
      applicationCategory: "BusinessApplication",
      applicationSubCategory: "SEO Audit Tool",
      operatingSystem: "Web browser",
      url: PAGE_URL,
      description: PAGE_DESC,
      isAccessibleForFree: true,
      offers: {
        "@type": "Offer",
        price: "0",
        priceCurrency: "USD",
      },
    },
  },

  {
    "script:ld+json": {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: [
        {
          "@type": "Question",
          name: "Is the Shopify alt text scan really free?",
          acceptedAnswer: {
            "@type": "Answer",
            text: "Yes. The scan runs without an account, without installing the app, and without an email address. There is no paid tier of the scan itself.",
          },
        },
        {
          "@type": "Question",
          name: "Do I need to install anything or log in?",
          acceptedAnswer: {
            "@type": "Answer",
            text: "No. You type a store domain and the report is built from pages that are already publicly accessible. Nothing is written to the store.",
          },
        },
        {
          "@type": "Question",
          name: "What counts as missing alt text?",
          acceptedAnswer: {
            "@type": "Answer",
            text: "Images are sorted into four buckets: no alt text at all, alt text copied from the product title, alt text too short to describe the image, and alt text that actually describes it.",
          },
        },
        {
          "@type": "Question",
          name: "Does it work on every Shopify store?",
          acceptedAnswer: {
            "@type": "Answer",
            text: "It works on stores that allow public product pages and do not block the scanner in robots.txt. If the product JSON feed is disabled, the scanner falls back to sampling product pages from the sitemap and labels the result as sampled rather than exact.",
          },
        },
        {
          "@type": "Question",
          name: "Is the scanned store's data stored?",
          acceptedAnswer: {
            "@type": "Answer",
            text: "No. The scan reads public pages and returns a report; nothing about the scanned store is persisted.",
          },
        },
      ],
    },
  },
];

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const url = new URL(request.url);
  const domain = (url.searchParams.get("domain") || "").trim();

  // Printed at the foot of the page. Without a build stamp there is no way to
  // tell "the fix didn't work" from "the browser is still running yesterday's
  // bundle" — and that ambiguity has already cost more time on this page than
  // the bugs did.
  const build = (process.env.VERCEL_DEPLOYMENT_ID || "dev").slice(-9);

  if (!domain) {
    return json({ domain: "", result: null, build });
  }

  const result = await runScan(domain);
  return json({ domain, result, build });
};

/* ------------------------------------------------------------------ */
/* Presentation helpers                                                */
/* ------------------------------------------------------------------ */

const ISSUE_LABEL: Record<string, string> = {
  missing: "No alt text",
  autofilled: "Copied from product title",
  too_short: "Too short to describe the image",
  ok: "Describes the image",
};

const ISSUE_TONE: Record<string, "critical" | "warning" | "attention" | "success"> = {
  missing: "critical",
  autofilled: "warning",
  too_short: "attention",
  ok: "success",
};

function scoreTone(score: number): "critical" | "warning" | "success" {
  if (score < 40) return "critical";
  if (score < 70) return "warning";
  return "success";
}

/**
 * Count a CTA click without breaking the page.
 *
 * Reuses /api/track, which already swallows every failure and writes only a
 * path — no shop domain, no IP. The path prefix `/cta/` keeps these rows
 * separable from ordinary page arrivals, so the funnel can be read as
 * "scanned" -> "clicked install" instead of one undifferentiated visit count.
 */
function trackCta(where: string) {
  try {
    const body = JSON.stringify({ path: `/cta/${where}`, ref: "" });
    if (typeof navigator !== "undefined" && navigator.sendBeacon) {
      navigator.sendBeacon(
        "/api/track",
        new Blob([body], { type: "application/json" })
      );
    } else {
      fetch("/api/track", {
        method: "POST",
        body,
        headers: { "Content-Type": "application/json" },
        keepalive: true,
      }).catch(() => {});
    }
  } catch {
    /* instrumentation must never be the reason a page fails */
  }
}

function Bar({
  label,
  count,
  total,
  color,
}: {
  label: string;
  count: number;
  total: number;
  color: string;
}) {
  const pct = total > 0 ? Math.round((count / total) * 100) : 0;
  return (
    <div style={{ marginBottom: 14 }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          fontSize: 14,
          marginBottom: 6,
        }}
      >
        <span style={{ color: "#202223" }}>{label}</span>
        <span style={{ color: "#6d7175", fontVariantNumeric: "tabular-nums" }}>
          {count} &nbsp;·&nbsp; {pct}%
        </span>
      </div>
      <div
        style={{
          height: 8,
          background: "#f1f2f3",
          borderRadius: 4,
          overflow: "hidden",
        }}
      >
        <div
          style={{
            width: `${pct}%`,
            height: "100%",
            background: color,
            borderRadius: 4,
          }}
        />
      </div>
    </div>
  );
}

function ReportView({ report }: { report: ScanReport }) {
  const { breakdown } = report;
  const tone = scoreTone(report.coverageScore);

  // What the visitor could actually fix by installing. "ok" is excluded on
  // purpose: promising to fix images that are already fine would be the first
  // thing a merchant checks and the last thing they'd forgive.
  const fixable = breakdown.missing + breakdown.autofilled + breakdown.tooShort;

  // Installing from the App Store listing is the only path that reliably counts
  // toward the merchant-install figure Shopify now gates new submissions on,
  // and it puts the screenshots, pricing and privacy policy in front of the
  // visitor before they hand over a store. A direct OAuth link skips all of
  // that — and skips the install record with it.
  const installHref = "https://apps.shopify.com/altoptimizer";

  const heroColor =
    tone === "critical" ? "#d72c0d" : tone === "warning" ? "#b98900" : "#008060";

  const catalogueLine =
    report.imagesFound > 0
      ? `A catalogue of ${report.productsFound} products and ${report.imagesFound} images${
          report.productsCapped ? " (first 250 products only)" : ""
        }.`
      : `A catalogue of ${report.productsFound} products.`;

  return (
    <BlockStack gap="500">
      {/* Score */}
      <Card>
        <BlockStack gap="300">
          <Text as="p" variant="bodySm" tone="subdued">
            {report.domain}
          </Text>
          <InlineStack gap="600" blockAlign="center" wrap={false}>
            <div>
              <div
                style={{
                  fontSize: 64,
                  fontWeight: 650,
                  lineHeight: 1,
                  color: heroColor,
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                {report.coverageScore}
                <span style={{ fontSize: 24, color: "#8c9196" }}>/100</span>
              </div>
              <Text as="p" variant="bodySm" tone="subdued">
                Alt text coverage score
              </Text>
            </div>
            <div style={{ flex: 1, minWidth: 220 }}>
              <Text as="p" variant="bodyMd">
                {catalogueLine}
              </Text>
              <Text as="p" variant="bodySm" tone="subdued">
                We opened {report.pagesSampled} product pages and looked at{" "}
                {breakdown.total} images on them.
              </Text>
            </div>
          </InlineStack>

          {/* The score is the moment the visitor decides whether this is their
              problem. The full CTA sits below the examples, which on a long
              catalogue can be several screens down — so the offer is repeated
              here, at the point of maximum attention, with the count of
              images that actually need fixing. */}
          {fixable > 0 && (
            <InlineStack gap="300" blockAlign="center">
              <Button
                variant="primary"
                url={installHref}
                external
                onClick={() => trackCta("hero")}
              >
                {`Fix ${fixable} images automatically`}
              </Button>
              <Text as="span" variant="bodySm" tone="subdued">
                Free for 50 images a month
              </Text>
            </InlineStack>
          )}
        </BlockStack>
      </Card>

      {/* Breakdown */}
      <Card>
        <BlockStack gap="300">
          <Text as="h2" variant="headingMd">
            What we found
          </Text>
          <Bar
            label="No alt text at all"
            count={breakdown.missing}
            total={breakdown.total}
            color="#d72c0d"
          />
          <Bar
            label="Copied from the product title"
            count={breakdown.autofilled}
            total={breakdown.total}
            color="#b98900"
          />
          <Bar
            label="Too short to describe anything"
            count={breakdown.tooShort}
            total={breakdown.total}
            color="#e0a800"
          />
          <Bar
            label="Actually describes the image"
            count={breakdown.ok}
            total={breakdown.total}
            color="#008060"
          />
        </BlockStack>
      </Card>

      {/* Examples */}
      {report.examples.length > 0 && (
        <Card>
          <BlockStack gap="300">
            <Text as="h2" variant="headingMd">
              Examples from your store
            </Text>
            <BlockStack gap="200">
              {report.examples.map((ex) => (
                <Box
                  key={`${ex.handle}-${ex.issue}`}
                  padding="300"
                  background="bg-surface-secondary"
                  borderRadius="200"
                >
                  <BlockStack gap="100">
                    <InlineStack gap="200" blockAlign="center">
                      <Text as="span" variant="bodyMd" fontWeight="semibold">
                        /products/{ex.handle}
                      </Text>
                      <Badge tone={ISSUE_TONE[ex.issue]}>
                        {ISSUE_LABEL[ex.issue]}
                      </Badge>
                    </InlineStack>
                    <Text as="p" variant="bodySm" tone="subdued">
                      {ex.issue === "missing"
                        ? "alt=\"\" — a screen reader and a crawler both get nothing."
                        : ex.sampleAlt
                          ? `alt="${ex.sampleAlt}"`
                          : "No alt attribute found on the images we read."}
                    </Text>
                  </BlockStack>
                </Box>
              ))}
            </BlockStack>
          </BlockStack>
        </Card>
      )}

      {/* CTA */}
      <Card>
        <BlockStack gap="300">
          <Text as="h2" variant="headingMd">
            {fixable > 0
              ? "Want these written for you?"
              : "Nothing to fix — the question is keeping it that way"}
          </Text>
          <Text as="p" variant="bodyMd">
            {fixable > 0
              ? "AltOptimizer looks at each image and writes alt text that describes what is actually in it — not a copy of the product title. You review before anything is applied, and every change can be rolled back."
              : "Every image we sampled carries alt text that actually describes it. That drifts with every new product added, because the theme falls back to the product title. AltOptimizer writes real alt text as products go up, so this score doesn't slide back."}
          </Text>
          <InlineStack gap="300" blockAlign="center">
            <Button
              variant="primary"
              url={installHref}
              external
              onClick={() => trackCta("footer")}
            >
              {fixable > 0
                ? `Fix ${fixable} images on Shopify`
                : "Keep it clean on Shopify"}
            </Button>
            <Text as="span" variant="bodySm" tone="subdued">
              Free for 50 images a month
            </Text>
          </InlineStack>
        </BlockStack>
      </Card>

      {/* Caveats — required reading, not fine print */}
      <Card>
        <BlockStack gap="200">
          <Text as="h3" variant="headingSm">
            How to read this
          </Text>
          {report.notes.map((n, i) => (
            <Text as="p" variant="bodySm" tone="subdued" key={i}>
              • {n}
            </Text>
          ))}
          <Divider />
          <Text as="p" variant="bodySm" tone="subdued">
            This tool only reads pages that are already public, and it honours
            your store&apos;s robots.txt. Nothing about your store is stored — the
            report exists only in your browser.
          </Text>
        </BlockStack>
      </Card>
    </BlockStack>
  );
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export default function ScannerPage() {
  const { domain, result, build } = useLoaderData<typeof loader>();
  const navigation = useNavigation();
  const isScanning = navigation.state === "loading";

  // Controlled, not defaultValue. Polaris' TextField writes through its own
  // onChange; a field that only receives defaultValue focuses and shows a
  // caret but swallows every keystroke once React hydrates. That is the exact
  // symptom of a dead input, and it looks like a browser bug rather than a
  // missing prop — which is why it survived until someone actually typed.
  const [domainInput, setDomainInput] = useState(domain);

  return (
    <Page>
      <BlockStack gap="600">
        {/* Hero */}
        <div style={{ paddingTop: 8 }}>
          <Text as="h1" variant="heading2xl">
            How many of your product images can AI actually read?
          </Text>
          <div style={{ marginTop: 8, maxWidth: 640 }}>
            <Text as="p" variant="bodyLg" tone="subdued">
              Enter your store address. In a few seconds you get a coverage
              score, a breakdown of what&apos;s missing, and real examples from
              your own catalogue.
            </Text>
          </div>
        </div>

        {/* Input */}
        <Card>
          <Form method="get">
            <BlockStack gap="300">
              <InlineStack gap="300" blockAlign="end" wrap={false}>
                <div style={{ flex: 1, minWidth: 240 }}>
                  {/* A plain <input>, not Polaris' TextField. Two reasons:
                      the field must stay typeable even if hydration never
                      finishes (a native input still accepts keystrokes and the
                      native GET submit still reaches the loader), and the
                      funnel's single most important control should not depend
                      on a component library's internal change plumbing. */}
                  <input
                    id="store-domain"
                    name="domain"
                    type="text"
                    value={domainInput}
                    onChange={(event) => setDomainInput(event.currentTarget.value)}
                    placeholder="yourstore.com or yourstore.myshopify.com"
                    autoComplete="off"
                    aria-label="Store domain"
                    style={{
                      boxSizing: "border-box",
                      width: "100%",
                      minHeight: 36,
                      padding: "6px 12px",
                      fontFamily: "inherit",
                      fontSize: 14,
                      lineHeight: "20px",
                      color: "#303030",
                      background: "#fdfdfd",
                      border: "1px solid #8a8a8a",
                      borderRadius: 8,
                      boxShadow: "inset 0 1px 0 rgba(26,26,26,0.07)",
                      outline: "none",
                    }}
                  />
                  <p
                    style={{
                      margin: "4px 0 0",
                      fontSize: 12,
                      lineHeight: "16px",
                      color: "#616161",
                    }}
                  >
                    No install, no login, no access to your Shopify admin. Just
                    the public storefront.
                  </p>
                </div>
                <Button submit variant="primary" loading={isScanning}>
                  {isScanning ? "Scanning…" : "Scan my store"}
                </Button>
              </InlineStack>
              {isScanning && (
                <Text as="p" variant="bodySm" tone="subdued">
                  Reading robots.txt, counting products, and sampling product
                  pages. This takes a few seconds.
                </Text>
              )}
            </BlockStack>
          </Form>
        </Card>

        {/* Results */}
        {result && !result.ok && (
          <Banner tone="warning" title="Couldn't scan that store">
            <p>{result.message}</p>
          </Banner>
        )}

        {result && result.ok && <ReportView report={result.report} />}

        {/* What this is, for people who land here cold */}
        {!result && (
          <Card>
            <BlockStack gap="300">
              <Text as="h2" variant="headingMd">
                Why alt text matters
              </Text>
              <Text as="p" variant="bodyMd">
                Alt text is the only thing a search engine, a screen reader, or
                an AI shopping assistant can read about an image. When it&apos;s
                missing or just a copy of the product title, the image is
                effectively invisible to them.
              </Text>
              <Text as="p" variant="bodyMd">
                Most Shopify stores have far more missing alt text than their
                owners expect. This scan tells you where you actually stand.
              </Text>
              <Text as="p" variant="bodySm" tone="subdued">
                This scanner only reads publicly accessible pages, respects
                robots.txt, and stores nothing about your store.
              </Text>
            </BlockStack>
          </Card>
        )}
        {/* Build stamp. Small, grey, and deliberately boring — it exists so a
            stale bundle is visible instead of being argued about. */}
        <p
          style={{
            margin: 0,
            fontSize: 11,
            lineHeight: "14px",
            color: "#8a8a8a",
            textAlign: "center",
          }}
        >
          {`build ${build}`}
        </p>
      </BlockStack>
    </Page>
  );
}
