/**
 * Blog content for the public marketing site.
 *
 * Kept as structured data rather than markdown on purpose: this Remix app has
 * no markdown pipeline, and adding one for a handful of pages would mean a new
 * dependency plus a build step. Sections render through a single component in
 * `app/routes/blog.$slug.tsx`, so a new post is one object here and nothing
 * else.
 *
 * Every number in this file was read off the vendor's own pricing or Shopify
 * App Store listing in December 2026. Prices change — if you edit a figure,
 * re-read the source page rather than adjusting it by feel.
 */

export type BlogBlock =
  | { type: "p"; text: string }
  | { type: "h2"; text: string }
  | { type: "h3"; text: string }
  | { type: "ul"; items: string[] }
  | { type: "table"; head: string[]; rows: string[][] }
  | { type: "link"; text: string; href: string }
  | { type: "callout"; text: string };

export type BlogPost = {
  slug: string;
  title: string;
  h1: string;
  description: string;
  date: string;
  updated?: string;
  author: string;
  blocks: BlogBlock[];
};

const altTextAlternatives: BlogPost = {
  slug: "best-alttext-ai-alternatives-2026",
  title:
    "Best AltText.ai Alternatives in 2026: 7 Options Compared for Shopify | AltOptimizer",
  h1: "Best AltText.ai Alternatives in 2026",
  description:
    "Seven real alternatives to AltText.ai, compared on price per image, platform support, language coverage and what each one does about review and rollback. Every figure comes from the vendor's own pricing page.",
  date: "2026-12-22",
  // 2026-12-24: added the per-vendor outbound links. Bumped so the sitemap
  // lastmod and article:modified_time actually move — a silent edit reads to
  // a crawler as "nothing changed here".
  // 2026-12-29: added the per-tool watch-out list and a five-question FAQ.
  // The product selection and every published figure stay untouched, so the
  // page keeps the rankings it already earned on this slug.
  updated: "2026-12-29",
  author: "Haimo",
  blocks: [
    {
      type: "p",
      text: "AltText.ai is a good product with a real problem for small stores: it charges per image, and every extra language costs another credit. On a 400-SKU Shopify catalogue in three languages that adds up fast. Below are seven alternatives that solve the same job — getting readable alt text onto product images — priced and scoped differently. Six are established tools. The seventh is ours, and it is the newest thing on the list, which we say plainly rather than hiding in the footer.",
    },
    {
      type: "h2",
      text: "First, what AltText.ai actually costs",
    },
    {
      type: "p",
      text: "It is worth being precise, because most comparison posts quote the headline and stop. AltText.ai's Shopify listing is free to install with pay-as-you-go at $3 per 50 images, and the first 25 images are free. Its own pricing page starts at $5 a month for 100 credits, rising through $19, $59, $119 and $229 for 1,000, 3,000, 6,000 and 12,000 credits. Annual billing runs $49, $189, $489, $1,179 and $2,199.",
    },
    {
      type: "p",
      text: "One credit is one image in a standard format. Advanced formats — AVIF, HEIC, SVG, TIFF — cost two credits and need a paid plan. Each additional language costs another credit, so a three-language catalogue burns three credits per image. That multiplier, not the headline rate, is usually why people start looking for an alternative.",
    },
    {
      type: "h2",
      text: "The seven alternatives",
    },
    {
      type: "h3",
      text: "1. AltOptimizer — free tier, review before anything is written",
    },
    {
      type: "p",
      text: "AltOptimizer is a Shopify-only app that scans your catalogue, scores every image for how readable it is to AI search and screen readers, then writes alt text you approve before it touches your store. The part that matters: nothing is written until you say so, and every batch keeps a snapshot you can roll back in one step. It also writes product tags and JSON-LD structured data. Free covers 50 generations a month; Starter is $9 for 300, Professional $19 for 1,000, Business $49 for 5,000. It holds Shopify's Built for Shopify designation. Honest caveat: it launched on 4 November 2026 and has no App Store reviews yet.",
    },
    {
      type: "link",
      text: "altoptimizer.podcrisp.com",
      href: "https://altoptimizer.podcrisp.com/scanner",
    },
    {
      type: "h3",
      text: "2. AutoAlt.ai — the European compliance pick",
    },
    {
      type: "p",
      text: "German-hosted, GDPR-framed, and priced in euros from €4.49 a month. Agency plans work out to about €0.021 per image on monthly billing, with credit packs at €0.045–€0.060 per image. It supports over 50 languages and — unusually — eleven platforms including Shopware, TYPO3, Joomla, Drupal and PrestaShop alongside Shopify and WordPress. If you sell into the EU and the European Accessibility Act is the thing keeping you up at night, its positioning fits. The trade-off is that the interface and support lean German-first, and it is not the cheapest per image once you are past the small plans.",
    },
    {
      type: "link",
      text: "autoalt.ai",
      href: "https://www.autoalt.ai/",
    },
    {
      type: "h3",
      text: "3. AltTextLab — unlimited sites on one account",
    },
    {
      type: "p",
      text: "Free gives 25 credits a month across unlimited websites — one account, any number of domains, no per-site fee. Pro starts at $5 for 100 credits and scales in flat steps: $16 for 500, $30 for 1,000, $49 for 2,000, up to $189 for 10,000. One credit is one image, and annual billing takes 20% off. Platform coverage is the widest here after AutoAlt: WordPress, Webflow, Craft CMS, Drupal, Shopify, WooCommerce, Magento, PrestaShop, plus Chrome, Firefox and Edge extensions, a REST API and a web snippet. Best fit is an agency or a freelancer running several client sites who does not want to buy a plan per domain.",
    },
    {
      type: "link",
      text: "alttextlab.com",
      href: "https://www.alttextlab.com/",
    },
    {
      type: "h3",
      text: "4. AltText.io — credits that never expire",
    },
    {
      type: "p",
      text: "The free tier gives 25 image credits a month plus WordPress plugin and REST API access. Silver is $19 for 600 credits, Gold $49 for 2,000, and Gold adds Getty Images keyword lookup and custom instructions. The detail worth knowing is the one-time packs: 50 credits for $3, 500 for $39, 1,000 for $49, and those balances never expire. For a store that fixes alt text in bursts — a seasonal catalogue refresh, a migration — buying a pack and using it over six months beats a subscription that resets monthly. It is WordPress-first, so Shopify stores lean on the API.",
    },
    {
      type: "link",
      text: "alttext.io",
      href: "https://alttext.io/",
    },
    {
      type: "h3",
      text: "5. WriteAlt — cheapest per credit at volume",
    },
    {
      type: "p",
      text: "25 credits free, then Bronze at $3.17 a month for 150 credits (2.1¢ each), Silver at $12 for 750 (1.6¢), Gold at $31.17 for 3,000 (1.0¢). At the top tier that is the lowest per-image rate of anything on this list. It reaches WordPress, Shopify, WooCommerce, Magento, OpenCart, Wix, Squarespace, Framer, DatoCMS, Craft CMS, Drupal and Joomla, and it takes GDPR consent seriously enough to ship a cookie settings panel on its own site. The catch is that the cheap rate only exists at 3,000 credits a month — below that you are paying 1.6–2.1¢, which is competitive but not remarkable.",
    },
    {
      type: "link",
      text: "writealt.com",
      href: "https://writealt.com/",
    },
    {
      type: "h3",
      text: "6. SEO HERO AI Alt Text Generator — the highest-rated option here",
    },
    {
      type: "p",
      text: "4.8 stars from 175 reviews on the Shopify App Store, free to install, from Designful Inc. It covers accessibility tooling, multi-language alt text and SEO, and it is the option a Shopify merchant is most likely to find on their own — it ranks well in the store's own search. If social proof is how you decide, this is the one with the most of it. What the listing does not make obvious is how billing works once the free allowance runs out, so read the in-app pricing before you scan a large catalogue.",
    },
    {
      type: "link",
      text: "apps.shopify.com/ai-alt-text-generator",
      href: "https://apps.shopify.com/ai-alt-text-generator",
    },
    {
      type: "h3",
      text: "7. ATAI ‑ AltText.ai — staying, but scoped down",
    },
    {
      type: "p",
      text: "Worth listing because the honest alternative to leaving AltText.ai is often staying on it with a smaller plan. It carries 4.5 stars from 141 Shopify reviews, covers more than 130 languages, reaches ten-plus platforms including Contentful, DatoCMS and Storyblok, handles SVG and AVIF, and ships an MCP server so Claude or Cursor can call it directly. If you run a headless CMS or need genuinely broad language coverage, nothing here replaces it. The move is to turn off the per-language multiplier on catalogues that do not need it, not to switch.",
    },
    {
      type: "link",
      text: "alttext.ai",
      href: "https://alttext.ai/",
    },
    {
      type: "h2",
      text: "Side by side",
    },
    {
      type: "table",
      head: ["Tool", "Entry price", "Free tier", "Platforms", "Shopify reviews"],
      rows: [
        [
          "AltOptimizer",
          "$9 / 300 credits",
          "50 / month",
          "Shopify only",
          "New — no reviews yet",
        ],
        [
          "AutoAlt.ai",
          "€4.49 / month",
          "Free page check",
          "11 incl. Shopware, TYPO3",
          "Not listed",
        ],
        [
          "AltTextLab",
          "$5 / 100 credits",
          "25 / month, unlimited sites",
          "9 + 3 browsers + API",
          "Not listed",
        ],
        [
          "AltText.io",
          "$19 / 600 credits",
          "25 / month + REST API",
          "WordPress-first + API",
          "Not listed",
        ],
        [
          "WriteAlt",
          "$3.17 / 150 credits",
          "25 credits",
          "12 platforms",
          "Not listed",
        ],
        [
          "SEO HERO",
          "Free to install",
          "Free tier",
          "Shopify",
          "4.8 (175)",
        ],
        [
          "AltText.ai",
          "$5 / 100 credits",
          "25 credits",
          "10+ incl. headless CMS",
          "4.5 (141)",
        ],
      ],
    },
    {
      type: "callout",
      text: "Credit maths is not the same as image maths. AltText.ai charges two credits for AVIF, HEIC, SVG or TIFF, and one more per additional language. AltOptimizer and AltTextLab count one credit per image regardless of format. Compare the number of images you actually have, not the sticker price.",
    },
    {
      type: "h2",
      text: "How to choose in about two minutes",
    },
    {
      type: "ul",
      items: [
        "Shopify store, under 2,000 images, want to see the output before it goes live: AltOptimizer. The review step and one-step rollback are the reason.",
        "Selling into the EU and EAA compliance is the driver: AutoAlt.ai, hosted in Germany with the compliance framing to match.",
        "Agency or freelancer with several client sites: AltTextLab, because the free tier and every paid tier cover unlimited domains.",
        "Fixing alt text in one burst rather than continuously: AltText.io, where credit packs never expire.",
        "Very large catalogue and price per image is the only metric: WriteAlt at 3,000 credits a month, or AltText.ai if you also need headless CMS support.",
        "Deciding on social proof alone: SEO HERO at 4.8 from 175 reviews.",
      ],
    },
    {
      type: "h2",
      text: "What to watch out for, tool by tool",
    },
    {
      type: "p",
      text: "Every tool here does the job. These are the things that bite after the trial ends — the part pricing pages leave for you to find out.",
    },
    {
      type: "ul",
      items: [
        "AltOptimizer — Shopify only, and it launched on 4 November 2026, so there is no App Store review history to lean on. You are buying the review-and-rollback step, not a track record.",
        "AutoAlt.ai — the interface and support lean German-first, and the per-image rate stops being competitive once you leave the small plans.",
        "AltTextLab — unlimited websites, but not unlimited credits. The free 25 a month is shared across every domain you connect, so a multi-site agency burns through it in an afternoon.",
        "AltText.io — WordPress-first. On Shopify you are working through the REST API, which means a developer or an automation rather than a merchant clicking through a dashboard.",
        "WriteAlt — the 1.0¢ rate only exists at 3,000 credits a month. Below that you pay 1.6–2.1¢, which is ordinary, and a smaller store ends up paying for a tier it never fills.",
        "SEO HERO AI — 4.8 stars from 175 reviews is real, but the listing does not spell out what happens once the free allowance runs out. Read the in-app pricing before pointing it at a large catalogue.",
        "AltText.ai — the product is fine, the metering is the risk. Advanced formats cost two credits and every additional language costs one more, so a three-language catalogue pays triple for the same image.",
      ],
    },
    {
      type: "h2",
      text: "FAQ",
    },
    {
      type: "h3",
      text: "Is AltText.ai a bad choice?",
    },
    {
      type: "p",
      text: "No. It has more native integrations and more languages than anything else on this list. The question is whether you need that coverage. If you sell on one platform in one language, part of what you pay for is capability you will never touch.",
    },
    {
      type: "h3",
      text: "What does one credit actually buy?",
    },
    {
      type: "p",
      text: "One image description. Advanced formats — AVIF, HEIC, SVG, TIFF — cost two credits, each additional language costs one more, and on AltText.ai switching plans forfeits that period's unused plan credits. Run your own catalogue numbers through that before you pick a tier.",
    },
    {
      type: "h3",
      text: "Can I just ask ChatGPT or Claude for alt text?",
    },
    {
      type: "p",
      text: "For ten images, yes, and the output is often good. For eight hundred you still export the list, paste it in batches, match every answer back to the right image, and remember what you changed. The tools here exist to delete that loop — not because a general model writes worse alt text, but because it does not know which image is which.",
    },
    {
      type: "h3",
      text: "Do I need alt text for SEO, or for accessibility?",
    },
    {
      type: "p",
      text: "Both, and the two overlap almost completely. Alt text is what a screen reader announces and what search engines and AI shopping assistants read about an image. WCAG 2.1 covers it, and in the EU the European Accessibility Act has applied to many online stores since June 2025 — which is why AutoAlt.ai leads with compliance framing.",
    },
    {
      type: "h3",
      text: "Do variant images need separate alt text?",
    },
    {
      type: "p",
      text: "Yes. A red and a blue version of the same shirt are different pictures, and someone choosing a colour needs to know which one they are on. Tools that meter per variant charge per variant, so a 400-SKU catalogue with three colourways is a 1,200-image job on those plans — worth knowing before you compare prices.",
    },
    {
      type: "h2",
      text: "Who AltOptimizer is actually for",
    },
    {
      type: "p",
      text: "If you run a Shopify store, have somewhere between a few hundred and a few thousand product images, and the thought of an automated tool rewriting every alt attribute on your live catalogue makes you nervous — that is exactly the case AltOptimizer was built for. The scan tells you which images are unreadable before anything changes, you approve the ones you agree with, and a snapshot lets you undo the whole batch. It is not the right pick if you are on WordPress, if you need twenty languages, or if you want a tool with a review history behind it. It launched on 4 November 2026 and has none yet. For a Shopify-only store that wants control over what gets written, the free 50 generations a month are enough to find out whether the output is good enough for your catalogue.",
    },
    {
      type: "p",
      text: "Start with the free scanner — paste a store URL and see which images AI search cannot read, no install or account needed.",
    },
  ],
};

export const BLOG_POSTS: BlogPost[] = [altTextAlternatives];

export function getAllPosts(): BlogPost[] {
  return [...BLOG_POSTS].sort((a, b) => (a.date < b.date ? 1 : -1));
}

export function getPostBySlug(slug: string): BlogPost | undefined {
  return BLOG_POSTS.find((p) => p.slug === slug);
}
