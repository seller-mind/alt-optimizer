import { json, redirect } from "@remix-run/node";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "@remix-run/node";
import { Form, useActionData, useLoaderData } from "@remix-run/react";
import { Page, Card, FormLayout, TextField, Button, BlockStack, Text, Banner } from "@shopify/polaris";
import { useState, useCallback } from "react";

/** A shop handle Shopify's OAuth endpoint will accept. */
const SHOP_RE = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/i;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const url = new URL(request.url);
  const shop = (url.searchParams.get("shop") || "").trim();

  // The scanner already knows the store: the visitor typed their domain one
  // page ago, and asking for it again is exactly where the funnel leaks. When
  // the handle is one OAuth can accept, go straight to the authorization step.
  // Custom domains are not carried through — they'd dead-end on Shopify's side
  // — so those visitors land on the form below instead.
  if (SHOP_RE.test(shop)) {
    return redirect(`/auth/login?shop=${encodeURIComponent(shop.toLowerCase())}`);
  }

  return json({ shop: "" });
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const formData = await request.formData();
  const shop = formData.get("shop") as string;

  if (!shop || typeof shop !== "string") {
    return json({ error: "Please enter your shop domain" });
  }

  // Normalize shop domain
  const shopDomain = shop
    .trim()
    .replace(/^https?:\/\//, "")
    .replace(/\/$/, "")
    .toLowerCase();

  return redirect(`/auth/login?shop=${encodeURIComponent(shopDomain)}`);
};

export default function Install() {
  const actionData = useActionData<{ error?: string }>();
  const { shop: initialShop } = useLoaderData<typeof loader>();
  const [shop, setShop] = useState(initialShop || "");

  const handleShopChange = useCallback((value: string) => {
    setShop(value);
  }, []);

  return (
    <Page>
      <BlockStack gap="500">
        {actionData?.error && (
          <Banner tone="critical">
            <p>{actionData.error}</p>
          </Banner>
        )}
        <Card>
          <BlockStack gap="400">
            <Text as="h1" variant="headingLg">
              Install AltOptimizer
            </Text>
            <Text as="p" variant="bodyMd" tone="subdued">
              Enter your Shopify store domain to install AltOptimizer.
            </Text>
            <Form method="post">
              <FormLayout>
                <TextField
                  label="Shop domain"
                  name="shop"
                  value={shop}
                  onChange={handleShopChange}
                  placeholder="your-store.myshopify.com"
                  autoComplete="off"
                  helpText="The .myshopify.com address from your Shopify admin, not your custom domain."
                />
                <Button submit>Install</Button>
              </FormLayout>
            </Form>
          </BlockStack>
        </Card>
      </BlockStack>
    </Page>
  );
}
