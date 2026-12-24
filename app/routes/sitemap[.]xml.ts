// /sitemap.xml
//
// /scanner is the page on this host meant to be indexed (see robots[.]txt.ts).
// It currently has zero inbound links, which means a crawler has no path to it:
// no one links to the page, so no crawler arrives, so the page never gets
// discovered no matter how good its meta tags are.
//
// /pricing is the second indexable page: it is public, login-free, and exists
// so directory listings have a pricing URL on the product's own domain. It was
// previously disallowed in robots.txt, which made it undiscoverable.
//
// /blog and every post under it are the third group. They were published on
// 2026-12-22 and were missing from this file, so a crawler had no path to them
// except the IndexNow ping. The post list is read from blog-posts.ts rather
// than typed here: adding a post is one object in that file, and hard-coding
// the URLs here is exactly how the first two posts went unlisted.
//
// robots.txt points here, and this file names the URLs. That is the one
// discovery path that does not depend on someone else linking first.
//
// Written as a static string rather than generated from the route manifest on
// purpose: adding an admin route later must never leak into the index.

import { getAllPosts } from "~/lib/blog-posts";

const SITE = "https://altoptimizer.podcrisp.com";
const LASTMOD_SCANNER = "2026-11-11";
const LASTMOD_PRICING = "2026-11-28";
const LASTMOD_BLOG_INDEX = "2026-12-22";

export const loader = () => {
  const postEntries = getAllPosts()
    .map(
      (post) => `  <url>
    <loc>${SITE}/blog/${post.slug}</loc>
    <lastmod>${post.updated ?? post.date}</lastmod>
    <changefreq>monthly</changefreq>
    <priority>0.7</priority>
  </url>`
    )
    .join("\n");

  const body = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>${SITE}/scanner</loc>
    <lastmod>${LASTMOD_SCANNER}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>1.0</priority>
  </url>
  <url>
    <loc>${SITE}/pricing</loc>
    <lastmod>${LASTMOD_PRICING}</lastmod>
    <changefreq>monthly</changefreq>
    <priority>0.8</priority>
  </url>
  <url>
    <loc>${SITE}/blog</loc>
    <lastmod>${LASTMOD_BLOG_INDEX}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.8</priority>
  </url>
${postEntries}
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
