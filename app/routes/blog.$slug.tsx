import type { LoaderFunctionArgs, MetaFunction } from "@remix-run/node";
import { json } from "@remix-run/node";
import { useLoaderData, Link } from "@remix-run/react";
import { getPostBySlug, getAllPosts, type BlogBlock } from "~/lib/blog-posts";
import { blogStyles as s } from "~/lib/blog-styles";

/**
 * Public blog article.
 *
 * Content lives in `app/lib/blog-posts.ts` as structured blocks; this route is
 * the only place that knows how to render them. Adding a block type means
 * touching this switch and the union in the content module — nothing else.
 *
 * The canonical link is emitted from `meta` rather than `links`: in Remix v2 a
 * `links` export cannot read loader data, so a per-slug canonical there would
 * either be wrong or static. Meta descriptors with `tagName: "link"` are the
 * supported way to do this.
 */

export const loader = async ({ params }: LoaderFunctionArgs) => {
  const post = params.slug ? getPostBySlug(params.slug) : undefined;
  if (!post) throw new Response("Not found", { status: 404 });
  return json({ post });
};

export const meta: MetaFunction<typeof loader> = ({ data }) => {
  const post = data?.post;
  if (!post) return [{ title: "Not found — AltOptimizer" }];
  const canonical = `https://altoptimizer.podcrisp.com/blog/${post.slug}`;
  return [
    { title: post.title },
    { name: "description", content: post.description },
    { property: "og:title", content: post.title },
    { property: "og:description", content: post.description },
    { property: "og:type", content: "article" },
    { property: "article:published_time", content: post.date },
    { property: "article:modified_time", content: post.updated ?? post.date },
    { tagName: "link", rel: "canonical", href: canonical },
  ];
};

function renderBlock(block: BlogBlock, i: number) {
  switch (block.type) {
    case "h2":
      return (
        <h2 key={i} style={s.h2}>
          {block.text}
        </h2>
      );
    case "h3":
      return (
        <h3 key={i} style={s.h3}>
          {block.text}
        </h3>
      );
    case "p":
      return (
        <p key={i} style={s.p}>
          {block.text}
        </p>
      );
    // Outbound vendor link. nofollow because these are competitors and the
    // point of the page is the comparison, not passing page rank around.
    case "link":
      return (
        <p key={i} style={s.linkRow}>
          Official site:{" "}
          <a
            href={block.href}
            rel="nofollow noopener noreferrer"
            target="_blank"
            style={s.a}
          >
            {block.text}
          </a>
        </p>
      );
    case "ul":
      return (
        <ul key={i} style={s.ul}>
          {block.items.map((item, j) => (
            <li key={j} style={s.li}>
              {item}
            </li>
          ))}
        </ul>
      );
    case "callout":
      return (
        <div key={i} style={s.callout}>
          {block.text}
        </div>
      );
    case "table":
      return (
        <div key={i} style={{ overflowX: "auto" }}>
          <table style={s.table}>
            <thead>
              <tr>
                {block.head.map((h, j) => (
                  <th key={j} style={s.th}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, j) => (
                <tr key={j}>
                  {row.map((cell, k) => (
                    <td key={k} style={s.td}>
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    default:
      return null;
  }
}

export default function BlogPostRoute() {
  const { post } = useLoaderData<typeof loader>();
  const others = getAllPosts().filter((p) => p.slug !== post.slug);

  const structuredData = {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    headline: post.h1,
    description: post.description,
    datePublished: post.date,
    dateModified: post.updated ?? post.date,
    inLanguage: "en",
    author: { "@type": "Person", name: post.author },
    publisher: { "@type": "Organization", name: "AltOptimizer" },
    mainEntityOfPage: `https://altoptimizer.podcrisp.com/blog/${post.slug}`,
    isPartOf: {
      "@type": "Blog",
      name: "AltOptimizer blog",
      url: "https://altoptimizer.podcrisp.com/blog",
    },
  };

  return (
    <div style={s.page}>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData) }}
      />
      <p style={s.meta}>
        <Link to="/blog" style={s.a}>
          ← All posts
        </Link>
        {"  ·  "}
        {new Date(post.date).toLocaleDateString("en-US", {
          year: "numeric",
          month: "long",
          day: "numeric",
        })}
        {post.author ? `  ·  ${post.author}` : ""}
      </p>

      <h1 style={s.h1}>{post.h1}</h1>

      {post.blocks.map(renderBlock)}

      <p style={{ marginTop: 32 }}>
        <a href="/scanner" style={s.cta}>
          Scan your store free
        </a>
      </p>

      {others.length > 0 && (
        <>
          <h2 style={s.h2}>More from the blog</h2>
          {others.map((o) => (
            <Link key={o.slug} to={`/blog/${o.slug}`} style={s.card}>
              <p style={s.cardDate}>{o.date}</p>
              <h3 style={{ ...s.cardTitle, fontSize: 17 }}>{o.h1}</h3>
              <p style={s.cardDesc}>{o.description}</p>
            </Link>
          ))}
        </>
      )}

      <p style={s.footerNote}>
        AltOptimizer is a Shopify app that scans a catalogue for images AI search
        and screen readers cannot read, then writes alt text you approve before
        anything changes.{" "}
        <a href="/pricing" style={s.a}>
          Pricing
        </a>{" "}
        ·{" "}
        <a href="/privacy" style={s.a}>
          Privacy
        </a>
      </p>
    </div>
  );
}

export function ErrorBoundary() {
  return (
    <div style={s.page}>
      <h1 style={s.h1}>Post not found</h1>
      <p style={s.p}>
        That article does not exist.{" "}
        <Link to="/blog" style={s.a}>
          Browse all posts
        </Link>
        .
      </p>
    </div>
  );
}
