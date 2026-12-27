import { json } from "@remix-run/node";
import { useLoaderData, Link } from "@remix-run/react";
import { getAllPosts } from "~/lib/blog-posts";
import { blogStyles as s } from "~/lib/blog-styles";

/**
 * Public blog index.
 *
 * Same shape as /pricing: a standalone marketing route outside the embedded
 * admin shell, so it uses hand-rolled styles rather than Polaris.
 */

export const meta = () => [
  { title: "Blog — AltOptimizer | Alt text, image SEO and Shopify accessibility" },
  {
    name: "description",
    content:
      "Practical writing on alt text, image SEO and accessibility for Shopify stores. Pricing comparisons, compliance deadlines and what actually moves image search.",
  },
];

export const links = () => [
  { rel: "canonical", href: "https://altoptimizer.podcrisp.com/blog" },
];

export const loader = async () => {
  const posts = getAllPosts().map((p) => ({
    slug: p.slug,
    title: p.h1,
    description: p.description,
    date: p.date,
  }));
  return json({ posts });
};

export default function BlogIndex() {
  const { posts } = useLoaderData<typeof loader>();

  const itemList = {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: "AltOptimizer blog",
    numberOfItems: posts.length,
    itemListElement: posts.map((post, i) => ({
      "@type": "ListItem",
      position: i + 1,
      url: `https://altoptimizer.podcrisp.com/blog/${post.slug}`,
      name: post.title,
    })),
  };

  return (
    <div style={s.wide}>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(itemList) }}
      />
      <h1 style={s.h1}>Blog</h1>
      <p style={s.lede}>
        Writing on alt text, image SEO and accessibility for Shopify stores —
        what the tools cost, what the rules require, and what actually changes
        how your catalogue gets read.
      </p>

      {posts.map((post) => (
        <Link key={post.slug} to={`/blog/${post.slug}`} style={s.card}>
          <p style={s.cardDate}>
            {new Date(post.date).toLocaleDateString("en-US", {
              year: "numeric",
              month: "long",
              day: "numeric",
            })}
          </p>
          <h2 style={s.cardTitle}>{post.title}</h2>
          <p style={s.cardDesc}>{post.description}</p>
        </Link>
      ))}

      <p style={s.footerNote}>
        Want to see which of your product images AI search cannot read? The{" "}
        <a href="/scanner" style={s.a}>
          free scanner
        </a>{" "}
        needs no install and no account.
      </p>
    </div>
  );
}
