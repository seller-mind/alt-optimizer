// /880e0d97ded13e37c3dcf5bc8a0934c3.txt — IndexNow key file.
//
// IndexNow lets a site announce a URL to Bing and Yandex without waiting for a
// crawl. Verification works by serving the key at a path derived from the key
// itself: the engine fetches this file, sees the same string it was given, and
// accepts that whoever submitted the URL controls the domain.
//
// Why it matters here specifically: ChatGPT's web search runs on Bing's index.
// /scanner is a tool that audits whether product images are readable to AI
// search, so being discoverable through the same index that feeds ChatGPT is
// not a side benefit — it is the demonstration.
//
// The key is public by design. It proves control of the path, not of an account.

const KEY = "880e0d97ded13e37c3dcf5bc8a0934c3";

export const loader = () =>
  new Response(KEY, {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=86400",
    },
  });
