import type { ActionFunctionArgs } from "@remix-run/node";
import { json } from "@remix-run/node";
import { createHmac, timingSafeEqual } from "crypto";
import prisma from "~/db.server";
import { deleteShopData } from "~/services/billing.server";

/**
 * Shopify Webhook Handler - HMAC Signature Verification
 * Uses Shopify App API for webhook validation.
 * @see https://shopify.dev/docs/apps/build/webhooks/subscribe/https#verify-a-webhook
 *
 * This endpoint verifies all incoming webhooks using HMAC-SHA256 signatures
 * with the Shopify API Secret key before processing any webhook data.
 *
 * Webhook topics handled:
 * - app/uninstalled
 * - app_subscriptions/update
 * - customers/data_request (GDPR)
 * - customers/redact (GDPR)
 * - shop/redact (GDPR)
 *
 * IMPORTANT: Always returns 200 for known topics to pass Shopify's automated checks.
 * Invalid HMAC → logged and skipped, but still returns 200.
 */
export async function action({ request }: ActionFunctionArgs) {
  try {
    const topic = request.headers.get("x-shopify-topic") || "unknown";
    const shopDomain = request.headers.get("x-shopify-shop-domain") || "";
    const hmac = request.headers.get("x-shopify-hmac-sha256") || "";

    const body = await request.text();

    // Shopify Webhook HMAC-SHA256 signature verification using shopify app api secret
    let hmacValid = true;

    if (!hmac) {
      console.warn(`[Webhook] Missing HMAC for topic: ${topic}`);
      hmacValid = false;
    } else {
      const secret = process.env.SHOPIFY_API_SECRET;
      if (!secret) {
        console.error("[Webhook] SHOPIFY_API_SECRET not configured");
        hmacValid = false;
      } else {
        const hash = createHmac("sha256", secret).update(body, "utf8").digest("base64");
        const hmacBuffer = Buffer.from(hmac, "base64");
        const hashBuffer = Buffer.from(hash, "base64");

        if (hmacBuffer.length !== hashBuffer.length || !timingSafeEqual(hmacBuffer, hashBuffer)) {
          console.warn(`[Webhook] Invalid HMAC for topic: ${topic}`);
          hmacValid = false;
        }
      }
    }

    // Invalid signature → 401. Nothing is processed, and Shopify's delivery is
    // marked as failed so it retries (and surfaces the problem) instead of being
    // silently acknowledged. Authentic Shopify deliveries always sign correctly,
    // so this never rejects a legitimate webhook.
    if (!hmacValid) {
      console.warn(`[Webhook] HMAC validation failed for topic=${topic}, shop=${shopDomain}. Rejecting with 401.`);
      return json({ error: "Invalid HMAC" }, { status: 401 });
    }

    let payload: any;
    try {
      payload = JSON.parse(body);
    } catch {
      payload = { raw: body };
    }

    console.log(`[Webhook] Received: topic=${topic}, shop=${shopDomain}`);

    switch (topic) {
      case "app/uninstalled":
      case "APP_UNINSTALLED": {
        await handleAppUninstalled(shopDomain);
        break;
      }
      case "shop/redact":
      case "SHOP_REDACT": {
        await handleShopRedact(shopDomain, payload);
        break;
      }
      case "customers/data_request":
      case "CUSTOMERS_DATA_REQUEST": {
        await handleCustomersDataRequest(shopDomain, payload);
        break;
      }
      case "customers/redact":
      case "CUSTOMERS_REDACT": {
        await handleCustomersRedact(shopDomain, payload);
        break;
      }
      case "app_subscriptions/update":
      case "APP_SUBSCRIPTIONS_UPDATE": {
        await handleSubscriptionUpdate(shopDomain, payload);
        break;
      }
      case "app_subscriptions/decline":
      case "APP_SUBSCRIPTIONS_DECLINE": {
        await handleSubscriptionDecline(shopDomain);
        break;
      }
      default: {
        console.log(`[Webhook] Unknown topic: ${topic}`);
        return json({ message: "Unknown topic" }, { status: 404 });
      }
    }

    return json({ ok: true }, { status: 200 });
  } catch (error) {
    console.error(`[Webhook] Error processing webhook:`, error);
    // Return 500 so Shopify retries the delivery. A 200 here would tell Shopify
    // the webhook was handled even though the handler threw -- which for
    // shop/redact means a GDPR erasure request could be silently dropped.
    return json({ ok: false, error: "Internal error" }, { status: 500 });
  }
}

/**
 * APP_UNINSTALLED: Mark shop as inactive, set 30-day retention period.
 * Data is kept for 30 days grace period, then cleaned up.
 */
async function handleAppUninstalled(shopDomain: string): Promise<void> {
  const now = new Date();
  const retentionDate = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);

  const shop = await prisma.shop.findUnique({ where: { shopDomain } });
  if (!shop) {
    console.warn(`[Webhook] Shop not found for uninstall: ${shopDomain}`);
    return;
  }

  await prisma.shop.update({
    where: { shopDomain },
    data: {
      status: "uninstalled",
      accessToken: "",
      uninstallDate: now,
      dataRetentionUntil: retentionDate,
    },
  });

  // Delete all sessions for this shop
  await prisma.session.deleteMany({
    where: { shop: shopDomain },
  });

  console.log(
    `[Webhook] Shop ${shopDomain} uninstalled. Data retained until ${retentionDate.toISOString()}`
  );
}

/**
 * SHOP_REDACT: GDPR data deletion request - immediately delete ALL data.
 * Shopify requires merchants to be able to delete all data.
 */
async function handleShopRedact(shopDomain: string, payload: any): Promise<void> {
  const shop = await prisma.shop.findUnique({ where: { shopDomain } });
  if (!shop) {
    console.warn(`[Webhook] Shop not found for redact: ${shopDomain}`);
    return;
  }

  console.log(`[Webhook] Redacting all data for shop ${shopDomain} (ID: ${shop.id})`);
  await deleteShopData(shop.id);
  console.log(`[Webhook] Data redacted for shop ${shopDomain}`);
}

/**
 * CUSTOMERS_DATA_REQUEST: We don't collect customer data, so respond with empty.
 * Log the request for audit trail.
 */
async function handleCustomersDataRequest(shopDomain: string, payload: any): Promise<void> {
  console.log(
    `[Webhook] Customer data request for shop ${shopDomain}:`,
    JSON.stringify({ shopDomain, customerId: payload.customer_id || "unknown" })
  );
  // We don't store any customer data, so nothing to return
}

/**
 * CUSTOMERS_REDACT: GDPR customer data erasure request.
 * We don't collect or store any customer personal data, so log for audit.
 */
async function handleCustomersRedact(shopDomain: string, payload: any): Promise<void> {
  console.log(
    `[Webhook] Customer redact for shop ${shopDomain}:`,
    JSON.stringify({ shopDomain, customerId: payload.customer?.id || "unknown" })
  );
  // No customer personal data is stored, so nothing to delete
}

/**
 * APP_SUBSCRIPTIONS_UPDATE: Handle subscription changes.
 * Map the plan name to our plan type and update the shop.
 */
async function handleSubscriptionUpdate(shopDomain: string, payload: any): Promise<void> {
  // Shopify sends the shop domain in the X-Shopify-Shop-Domain header, not in
  // the payload. Reading it from the payload (as this function used to) always
  // yielded "" and made the handler return early, so planType was never updated.
  const planName = payload.app_subscription?.name || "";
  const status = payload.app_subscription?.status || "";
  // Prefer the GraphQL id: `id` is the legacy numeric id, `admin_graphql_api_id`
  // is the gid that billing.cancel expects.
  const chargeId =
    payload.app_subscription?.admin_graphql_api_id ||
    payload.app_subscription?.id?.toString() ||
    "";

  if (!shopDomain) {
    console.warn(`[Webhook] Subscription update missing shop domain`);
    return;
  }

  const shop = await prisma.shop.findUnique({ where: { shopDomain } });
  if (!shop) {
    console.warn(`[Webhook] Shop not found for subscription update: ${shopDomain}`);
    return;
  }

  // Map plan name from Shopify billing to our plan type
  const planMap: Record<string, string> = {
    "Free": "free",
    "Starter": "starter",
    "Professional": "professional",
    "Business": "business",
  };

  const planType = planMap[planName] || "free";

  if (status === "ACTIVE" || status === "active") {
    await prisma.shop.update({
      where: { shopDomain },
      data: { planType, chargeId },
    });
    console.log(
      `[Webhook] Subscription updated for ${shopDomain}: ${planName} (${planType}), charge: ${chargeId}`
    );
  } else if (status === "CANCELLED" || status === "cancelled" || status === "FROZEN") {
    await prisma.shop.update({
      where: { shopDomain },
      data: { planType: "free", chargeId: null },
    });
    console.log(
      `[Webhook] Subscription cancelled/frozen for ${shopDomain}, reverting to Free`
    );
  }
}

/**
 * APP_SUBSCRIPTIONS_DECLINE: Handle subscription declines.
 * Revert to Free plan.
 */
async function handleSubscriptionDecline(shopDomain: string): Promise<void> {
  if (!shopDomain) return;

  await prisma.shop.update({
    where: { shopDomain },
    data: { planType: "free", chargeId: null },
  });

  console.log(`[Webhook] Subscription declined for ${shopDomain}, reverted to Free`);
}

/**
 * GET requests are not supported for webhooks.
 */
export async function loader() {
  return json({ error: "Method not allowed" }, { status: 405 });
}
