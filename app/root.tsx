import {
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
  useLoaderData,
  useLocation,
} from "@remix-run/react";
import { json } from "@remix-run/node";
import { AppProvider } from "@shopify/shopify-app-remix/react";
import { Frame } from "@shopify/polaris";
import polarisStyles from "@shopify/polaris/build/esm/styles.css?url";
import en from "@shopify/polaris/locales/en.json";
import { Analytics } from "@vercel/analytics/react";

export const links = () => [{ rel: "stylesheet", href: polarisStyles }];

export const loader = async () => {
  return json({
    apiKey: process.env.SHOPIFY_API_KEY || "",
  });
};

// Routes that should NOT be wrapped by App Bridge
const STANDALONE_ROUTES = ["/auth", "/install", "/privacy", "/terms", "/healthcheck", "/scanner", "/pricing", "/blog"];

export default function App() {
  const { apiKey } = useLoaderData<typeof loader>();
  const { pathname } = useLocation();
  const isStandalone = STANDALONE_ROUTES.some(route => pathname.startsWith(route));

  const content = <Outlet />;

  if (isStandalone) {
    return (
      <html lang="en">
        <head>
          <meta charSet="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <meta http-equiv="Cache-Control" content="no-cache, no-store, must-revalidate" />
          <meta http-equiv="Pragma" content="no-cache" />
          <meta http-equiv="Expires" content="0" />
          {/* /scanner and /pricing ship their own <title> through meta(). The
              hard-coded one below would sit earlier in the head and win, so
              those pages would rank under the app's name instead of what they
              actually do. /pricing was added here on 2026-11-28: it was not in
              STANDALONE_ROUTES either, so it rendered through the embedded-app
              branch, where the hard-coded title is unconditional and always
              beat the page's own meta(). */}
          {pathname.startsWith("/scanner") || pathname.startsWith("/pricing") || pathname.startsWith("/blog") ? null : (
            <title>AltOptimizer v2.1.1 - AI Product Optimizer</title>
          )}
          <Meta />
          <Links />
        </head>
        <body>
          <AppProvider i18n={en} isEmbeddedApp={false}>
            {content}
          </AppProvider>
          <ScrollRestoration />
          <Scripts />
          {/* Vercel Web Analytics (2026-11-29).
              This replaces a hand-rolled counter that posted one row per visit
              to our own Postgres. That version made the app own the storage
              growth, and it left a public unauthenticated write endpoint on the
              internet. The official package sends events to Vercel instead:
              nothing to prune, nothing to rate-limit, and Hobby's 50k
              events/month cannot produce an overage bill -- collection simply
              pauses. Rendered only in this standalone branch, so merchant
              traffic inside the Shopify admin is never counted. */}
          <Analytics />
        </body>
      </html>
    );
  }

  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>AltOptimizer v2.1.1 - AI Product Optimizer</title>
        <Meta />
        <Links />
      </head>
      <body>
        <AppProvider i18n={en} apiKey={apiKey} isEmbeddedApp={true}>
          <Frame>
            {content}
          </Frame>
        </AppProvider>
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}
