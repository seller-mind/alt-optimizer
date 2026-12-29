import { json, redirect } from "@remix-run/node";
import type {
  ActionFunctionArgs,
  LoaderFunctionArgs,
  MetaFunction,
} from "@remix-run/node";
import { Form, useActionData, useLoaderData, useNavigation } from "@remix-run/react";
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
import { hasCachedReport, runScan } from "~/lib/scanner.server";
import type { ScanFailure, ScanReport } from "~/lib/scanner.server";
import { callerKey, checkScanLimit } from "~/lib/scanner-limit.server";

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
            text: "Images are sorted into: no alt attribute at all, an empty alt value, alt text saved on the product but never rendered on the page, alt text copied from the product title, the same alt reused across several images, alt text that is really a file name, alt text too short to describe the image, and alt text that actually describes it.",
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
    return json({
      domain: "",
      result: null,
      build,
      remaining: null,
      remainingDay: null,
    });
  }

  // Caller-side throttle, checked before runScan so an over-limit request never
  // reaches the target store. Every other limit in scanner.server.ts protects
  // the store being read; this one protects the next store, by making the page
  // useless as a way to walk a list of shops.
  //
  // A cached domain is exempt: refreshing a report sends nothing outward, so
  // charging for it would only punish the visitor who liked the result enough
  // to reload it.
  let remaining: number | null = null;
  let remainingDay: number | null = null;
  if (!hasCachedReport(domain)) {
    const verdict = checkScanLimit(callerKey(request));
    if (!verdict.allowed) {
      // The two windows get different sentences because they ask for different
      // things: an hourly cap says "come back soon", a daily one says "that is
      // enough for today".
      const message =
        verdict.scope === "day"
          ? `You've used all 50 free scans for today. The cap is per visitor rather than per store — it's what stops the scanner from being used to crawl shops in bulk. It resets in about ${Math.max(1, Math.ceil(verdict.retryAfterSec / 3600))} hour${Math.max(1, Math.ceil(verdict.retryAfterSec / 3600)) === 1 ? "" : "s"}, or install the app to run it over your own catalogue with no cap.`
          : `You've used all 10 free scans for this hour. The cap is per visitor rather than per store — it's what stops the scanner from being used to crawl shops in bulk. Try again in about ${Math.max(1, Math.ceil(verdict.retryAfterSec / 60))} minute${Math.max(1, Math.ceil(verdict.retryAfterSec / 60)) === 1 ? "" : "s"}, or install the app to run it over your own catalogue with no cap.`;
      const result: ScanFailure = {
        ok: false,
        reason: "scan_limit",
        message,
      };
      return json(
        { domain, result, build, remaining: 0, remainingDay: 0 },
        {
          status: 429,
          headers: {
            "Retry-After": String(verdict.retryAfterSec),
            "X-Scan-Remaining": "0",
          },
        },
      );
    }
    remaining = verdict.remainingHour;
    remainingDay = verdict.remainingDay;
  }

  const result = await runScan(domain);
  // Exposed so a visitor can see the allowance ticking down before they hit it,
  // rather than discovering the cap only when it stops them. It carries no
  // identity — a count, not a caller.
  if (remaining === null) {
    return json({ domain, result, build, remaining: null, remainingDay: null });
  }
  return json(
    { domain, result, build, remaining, remainingDay },
    { headers: { "X-Scan-Remaining": String(remaining) } },
  );
};

/**
 * The ownership claim is checked here, not just in the browser.
 *
 * A `required` checkbox stops an honest visitor from skipping it and nothing
 * else — anyone can delete the attribute in devtools. Checking on the server
 * makes the claim something the page asserted rather than something it drew.
 *
 * The scan itself still runs in the loader, on the redirect target, so a shared
 * `?domain=` link keeps working for a crawler or a colleague. That is the
 * deliberate hole: an automated caller can GET the same URL and never see this
 * form. It cannot, however, get past the throttle, which is the control aimed
 * at it — a checkbox was never going to stop a script.
 */
export const action = async ({ request }: ActionFunctionArgs) => {
  const form = await request.formData();
  const domain = String(form.get("domain") || "").trim();
  const owns = form.get("owns");

  if (owns !== "yes") {
    return json(
      {
        error:
          "Tick the box to confirm you own or manage this store. The scanner is for looking at your own catalogue, not someone else's.",
      },
      { status: 400 },
    );
  }

  // Round-trip through the URL so the report stays a plain GET: shareable,
  // cacheable, and readable by anything that cannot submit a form.
  return redirect(
    `/scanner${domain ? `?domain=${encodeURIComponent(domain)}` : ""}`,
  );
};

/* ------------------------------------------------------------------ */
/* Presentation helpers                                                */
/* ------------------------------------------------------------------ */

const ISSUE_LABEL: Record<string, string> = {
  absent: "No alt attribute",
  empty: "Empty alt",
  dropped: "Saved but not shown",
  autofilled: "Copied from product title",
  duplicate: "Same alt on several images",
  filename: "A file name, not a description",
  too_short: "Too short to describe the image",
  ok: "Describes the image",
};

const ISSUE_TONE: Record<string, "critical" | "warning" | "attention" | "success"> = {
  absent: "critical",
  empty: "critical",
  dropped: "critical",
  autofilled: "warning",
  duplicate: "attention",
  filename: "attention",
  too_short: "attention",
  ok: "success",
};

/**
 * One sentence per issue, in the owner's language rather than ours.
 *
 * "Empty alt" and "no alt attribute" used to share the label "No alt text",
 * which hid the fact that they need different fixes: an empty alt may be a
 * deliberate decoration marker, a missing attribute never is. "Dropped" is
 * called out separately because it is the one case where rewriting the alt
 * text changes nothing — the value is already saved and being thrown away.
 */
function explainIssue(issue: string, sampleAlt: string | null): string {
  const shown = sampleAlt ? `alt="${sampleAlt}"` : "";
  switch (issue) {
    case "absent":
      return "No alt attribute at all — a screen reader and a crawler both get nothing.";
    case "empty":
      return 'alt="" is present but empty. Correct for decoration, a gap for a product photo.';
    case "dropped":
      return shown
        ? `${shown} is saved on the product, but the page renders without it. The theme or an app is discarding it.`
        : "Alt text is saved on the product, but the page renders without it. The theme or an app is discarding it.";
    case "autofilled":
      return shown
        ? `${shown} — the product title repeated.`
        : "The alt is a copy of the product title.";
    case "duplicate":
      return shown
        ? `${shown} — the same words on more than one image here.`
        : "The same alt is reused across several images on this page.";
    case "filename":
      return shown
        ? `${shown} is a file name. It has to be replaced, not extended — nothing in it says what the photo shows.`
        : "The alt is a file name rather than a description, so it has to be replaced outright.";
    case "too_short":
      return shown
        ? `${shown} — too short to say what the photo shows. Finish the sentence.`
        : "Too short to describe the image. Extend it into a real sentence.";
    default:
      return shown || "Looks fine.";
  }
}

function scoreTone(score: number): "critical" | "warning" | "success" {
  if (score < 40) return "critical";
  if (score < 70) return "warning";
  return "success";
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
  // "product" means the numbers below describe product photos only; "page"
  // means we couldn't separate them and counted every <img>. The label has to
  // match the number, because the same store reads very differently under each.
  const scopedToProducts = report.scope === "product";

  // What the visitor could actually fix by installing. "ok" is excluded on
  // purpose: promising to fix images that are already fine would be the first
  // thing a merchant checks and the last thing they'd forgive. "dropped" is
  // included because writing a better alt is the fix once the theme is patched.
  const fixable =
    breakdown.missing +
    breakdown.autofilled +
    breakdown.duplicate +
    breakdown.filename +
    breakdown.tooShort;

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
                {breakdown.total} {scopedToProducts ? "product photos" : "images"} on them.
                {scopedToProducts && report.pageChrome > 0
                  ? ` Another ${report.pageChrome} were banners, promo tiles or collection cards and are not counted${report.pageChromeMissing > 0 ? ` — ${report.pageChromeMissing} of those have no alt text at all` : ""}.`
                  : ""}
                {report.rateLimited
                  ? " Shopify was throttling automated requests while the scan ran, so this covers fewer pages than usual. Scanning again in a minute usually gets further."
                  : ""}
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
            {scopedToProducts ? "What we found in your product photos" : "What we found"}
          </Text>
          {!scopedToProducts && (
            <Text as="p" variant="bodySm" tone="subdued">
              We couldn&apos;t separate product photos from banners and navigation on
              these pages, so this counts every image. On a banner-heavy theme that
              overstates how many product photos are missing alt text.
            </Text>
          )}
          <Bar
            label="No alt attribute at all"
            count={breakdown.absent}
            total={breakdown.total}
            color="#d72c0d"
          />
          <Bar
            label='Empty alt (alt="")'
            count={breakdown.empty}
            total={breakdown.total}
            color="#d72c0d"
          />
          {/* Only shown when it happened. A permanent zero row would read as
              "we checked and it's fine" even on scans where the product record
              was unreachable and the check never ran. */}
          {breakdown.dropped > 0 && (
            <Bar
              label="Alt text saved but not rendered"
              count={breakdown.dropped}
              total={breakdown.total}
              color="#d72c0d"
            />
          )}
          <Bar
            label="Copied from the product title"
            count={breakdown.autofilled}
            total={breakdown.total}
            color="#b98900"
          />
          <Bar
            label="Same alt on several images"
            count={breakdown.duplicate}
            total={breakdown.total}
            color="#e0a800"
          />
          <Bar
            label="A file name, not a description"
            count={breakdown.filename}
            total={breakdown.total}
            color="#e0a800"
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
          <Divider />
          <Text as="p" variant="bodySm" tone="subdued">
            {breakdown.missing === 1
              ? "1 image has no usable alt text"
              : `${breakdown.missing} images have no usable alt text`}
            {breakdown.dropped > 0
              ? `, and ${breakdown.dropped} of those already have alt text saved that the page never shows.`
              : "."}
          </Text>
          {scopedToProducts && report.pageChrome > 0 && (
            <Text as="p" variant="bodySm" tone="subdued">
              {report.pageChrome} other images on the same pages — banners, promo tiles,
              collection cards — are left out of the score. They belong to your theme
              rather than to a product record, so the product form never reaches them.
              {report.pageChromeMissing > 0
                ? ` ${report.pageChromeMissing} of them have no alt text at all; the theme editor is where those get fixed.`
                : " All of them carry alt text already."}
            </Text>
          )}
        </BlockStack>
      </Card>

      {/* Who renders them. Only worth a card when an app is actually involved:
          "all theme" means one snippet fixes everything, which the CTA below
          already says. */}
      {report.ownerBreakdown.app > 0 && (
        <Card>
          <BlockStack gap="200">
            <Text as="h2" variant="headingMd">
              Who renders these images
            </Text>
            <Text as="p" variant="bodySm" tone="subdued">
              Read from the page markup. Images tagged by an app usually need a
              fix inside that app, not in your theme.
            </Text>
            <Bar
              label="Theme"
              count={report.ownerBreakdown.theme}
              total={
                report.ownerBreakdown.theme +
                report.ownerBreakdown.app +
                report.ownerBreakdown.unknown
              }
              color="#6d7175"
            />
            <Bar
              label="Apps"
              count={report.ownerBreakdown.app}
              total={
                report.ownerBreakdown.theme +
                report.ownerBreakdown.app +
                report.ownerBreakdown.unknown
              }
              color="#2c6ecb"
            />
          </BlockStack>
        </Card>
      )}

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
                      {ex.owner === "app" ? <Badge tone="info">App</Badge> : <Badge>Theme</Badge>}
                    </InlineStack>
                    <Text as="p" variant="bodySm" tone="subdued">
                      {explainIssue(ex.issue, ex.sampleAlt)}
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
  const { domain, result, build, remaining, remainingDay } =
    useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const navigation = useNavigation();
  // Submitting covers the POST that validates the checkbox; loading covers the
  // redirect that runs the scan. Both are "the page is working".
  const isScanning = navigation.state !== "idle";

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
          <Form method="post">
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
                    the public storefront — scan your own store, not someone
                    else&apos;s.
                  </p>
                </div>
                <Button submit variant="primary" loading={isScanning}>
                  {isScanning ? "Scanning…" : "Scan my store"}
                </Button>
              </InlineStack>
              {/* The claim is enforced by the browser's own validation, not by
                  the loader. The form is a GET, so a link with ?domain= still
                  renders a report without it — that is deliberate, because
                  shared links and crawlers would otherwise break. What this
                  buys is that a person has to state the relationship before a
                  scan runs, rather than reading it as a footnote. A script
                  never sees the checkbox, which is the throttle's job. */}
              <label
                style={{
                  display: "flex",
                  gap: 8,
                  alignItems: "flex-start",
                  fontSize: 13,
                  lineHeight: "18px",
                  color: "#303030",
                  cursor: "pointer",
                }}
              >
                <input
                  type="checkbox"
                  name="owns"
                  value="yes"
                  required
                  style={{ marginTop: 2, width: 16, height: 16, flex: "0 0 auto" }}
                />
                <span>
                  I own or manage this store, and I&apos;m authorised to have it
                  scanned.
                </span>
              </label>
              {/* Shown before the wall, not at it. A visitor who can see the
                  allowance has no reason to feel ambushed by the cap, and a
                  count is the whole story we keep about them. */}
              {typeof remaining === "number" && remaining > 0 && (
                <Text as="p" variant="bodySm" tone="subdued">
                  {remaining} of 10 free scans left this hour
                  {typeof remainingDay === "number"
                    ? `, ${remainingDay} of 50 today`
                    : ""}
                  .
                </Text>
              )}
              {isScanning && (
                <Text as="p" variant="bodySm" tone="subdued">
                  Reading robots.txt, counting products, and sampling product
                  pages. This takes a few seconds.
                </Text>
              )}
            </BlockStack>
          </Form>
        </Card>

        {/* The server rejected the claim, which only happens when something
            stripped the checkbox out of the page. Worth its own banner rather
            than a silent nothing. */}
        {actionData?.error && (
          <Banner tone="critical" title="Before we scan">
            <p>{actionData.error}</p>
          </Banner>
        )}

        {/* Results */}
        {result && !result.ok && (
          <Banner tone="warning" title="Couldn't scan that store">
            <p>{result.message}</p>
            {/* A store that blocks automated visits is the one failure the app
                actually solves, so the banner offers that route instead of
                leaving the visitor with a wall. The other failures (wrong
                domain, not Shopify, rate limit) have nothing to sell. */}
            {(result.reason === "feed_unavailable" ||
              result.reason === "unreachable") && (
              <p style={{ margin: "8px 0 0" }}>
                <a
                  href="https://apps.shopify.com/altoptimizer"
                  target="_blank"
                  rel="noreferrer"
                  style={{ color: "#005bd3" }}
                >
                  See how the app reads your products instead
                </a>
              </p>
            )}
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
                robots.txt, and stores nothing about your store. If a store
                blocks automated visits, we stop there rather than working
                around it.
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
