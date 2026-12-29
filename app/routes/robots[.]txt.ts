// /robots.txt
//
// Almost every route is an embedded Shopify admin app that needs an
// authenticated admin session, so there is nothing for a crawler to index.
//
// Three exceptions, all public and login-free:
//   /scanner  - the alt-text checker, meant to be linked to and found.
//   /pricing  - the public pricing page, built so directory listings (SaaSHub
//               and others) have a pricing URL on the product's own domain.
//               Leaving it disallowed defeated its purpose: the page existed
//               but no crawler was allowed to fetch it.
//   /blog     - the public blog and every post under it. Published 2026-12-22.
//               It was left out of this file, so `Disallow: /` kept every post
//               out of the index even though the pages were live and listed in
//               the sitemap. A sitemap entry a crawler is forbidden to fetch is
//               worth nothing.
// The bare domain (which 302s to /scanner) is allowed too. Everything else
// stays disallowed so admin routes never land in a search index.
//
// Longest match wins, so `Allow: /blog` overrides `Disallow: /` for the blog
// subtree only.
//
// Serving this file also stops the Remix router from throwing a
// "No route matches URL /robots.txt" error into the runtime logs on every probe.

const SITE = "https://altoptimizer.podcrisp.com";

export const loader = () => {
  const body = [
    "User-agent: *",
    "Allow: /scanner",
    "Allow: /pricing",
    "Allow: /blog",
    "Allow: /$",
    "Disallow: /",
    "",
    // /scanner has no inbound links yet, so a crawler has no other way to
    // learn it exists. The sitemap is that path.
    `Sitemap: ${SITE}/sitemap.xml`,
    "",
  ].join("\n");

  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=86400",
    },
  });
};
