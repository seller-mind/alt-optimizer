// /sitemap.xml
//
// /scanner is the only page on this host meant to be indexed (see
// robots[.]txt.ts). It currently has zero inbound links, which means a crawler
// has no path to it: no one links to the page, so no crawler arrives, so the
// page never gets discovered no matter how good its meta tags are.
//
// robots.txt points here, and this file names the URL. That is the one
// discovery path that does not depend on someone else linking first.
//
// Written as a static string rather than generated from the route manifest on
// purpose: adding an admin route later must never leak into the index.

const SITE = "https://altoptimizer.podcrisp.com";
const LASTMOD = "2026-11-11";

export const loader = () => {
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>${SITE}/scanner</loc>
    <lastmod>${LASTMOD}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>1.0</priority>
  </url>
</urlset>
`;

  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": "public, max-age=86400",
    },
  });
};
