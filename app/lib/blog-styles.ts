import type { CSSProperties } from "react";

/**
 * Shared styling for the public blog routes.
 *
 * These pages sit outside the embedded admin shell — they are read by people
 * who arrived from a search result, not by merchants inside the Shopify admin.
 * Polaris is deliberately not used here: its components assume the admin
 * frame and look wrong full-width, which is why /pricing and /scanner also
 * hand-roll their styles.
 *
 * Colours match /pricing so the two public pages read as one site.
 */

const GREEN = "#008060";
const INK = "#202223";
const MUTED = "#6d7175";
const RULE = "#e1e3e5";

export const blogStyles: Record<string, CSSProperties> = {
  page: {
    maxWidth: 760,
    margin: "0 auto",
    padding: "48px 20px 72px",
    fontFamily:
      "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
    color: INK,
    lineHeight: 1.7,
  },
  wide: {
    maxWidth: 1000,
    margin: "0 auto",
    padding: "48px 20px 72px",
    fontFamily:
      "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
    color: INK,
    lineHeight: 1.7,
  },
  h1: {
    fontSize: 34,
    fontWeight: 700,
    lineHeight: 1.25,
    margin: "0 0 12px",
    letterSpacing: -0.3,
  },
  h2: {
    fontSize: 22,
    fontWeight: 600,
    lineHeight: 1.35,
    margin: "40px 0 12px",
  },
  h3: {
    fontSize: 17,
    fontWeight: 600,
    lineHeight: 1.4,
    margin: "28px 0 8px",
  },
  p: { fontSize: 16, lineHeight: 1.75, margin: "0 0 16px", color: "#3a3d3f" },
  lede: { fontSize: 17, lineHeight: 1.7, color: MUTED, margin: "0 0 32px" },
  meta: {
    fontSize: 13,
    color: MUTED,
    margin: "0 0 32px",
    paddingBottom: 20,
    borderBottom: `1px solid ${RULE}`,
  },
  ul: { fontSize: 16, lineHeight: 1.8, paddingLeft: 22, margin: "0 0 16px" },
  li: { marginBottom: 8, color: "#3a3d3f" },
  // One-line "official site" link under each vendor entry. Muted and tight so
  // it reads as a source citation rather than a call to action — the article
  // compares competitors, and a loud outbound link would look like an ad.
  linkRow: {
    fontSize: 14,
    lineHeight: 1.6,
    margin: "-6px 0 22px",
    color: MUTED,
  },
  table: {
    width: "100%",
    borderCollapse: "collapse" as const,
    fontSize: 14,
    margin: "8px 0 28px",
  },
  th: {
    textAlign: "left" as const,
    padding: "10px 12px",
    borderBottom: `2px solid ${RULE}`,
    fontWeight: 600,
    fontSize: 13,
    color: MUTED,
    whiteSpace: "nowrap" as const,
  },
  td: {
    padding: "10px 12px",
    borderBottom: `1px solid ${RULE}`,
    verticalAlign: "top" as const,
  },
  callout: {
    background: "#f6f6f7",
    borderLeft: `3px solid ${GREEN}`,
    borderRadius: 4,
    padding: "14px 18px",
    margin: "8px 0 28px",
    fontSize: 15,
    lineHeight: 1.7,
    color: "#3a3d3f",
  },
  a: { color: GREEN, textDecoration: "underline" },
  card: {
    display: "block",
    border: `1px solid ${RULE}`,
    borderRadius: 10,
    padding: 22,
    marginBottom: 16,
    textDecoration: "none",
    color: INK,
    background: "#fff",
  },
  cardTitle: {
    fontSize: 19,
    fontWeight: 600,
    margin: "0 0 6px",
    color: INK,
  },
  cardDesc: {
    fontSize: 14,
    color: MUTED,
    lineHeight: 1.6,
    margin: 0,
  },
  cardDate: {
    fontSize: 12,
    color: MUTED,
    textTransform: "uppercase" as const,
    letterSpacing: 0.5,
    margin: "0 0 8px",
  },
  cta: {
    display: "inline-block",
    background: GREEN,
    color: "#fff",
    padding: "12px 22px",
    borderRadius: 6,
    fontSize: 15,
    fontWeight: 600,
    textDecoration: "none",
    marginTop: 8,
  },
  footerNote: {
    fontSize: 13,
    color: MUTED,
    lineHeight: 1.7,
    borderTop: `1px solid ${RULE}`,
    paddingTop: 20,
    marginTop: 40,
  },
};
