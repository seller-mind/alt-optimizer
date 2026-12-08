import type { ActionFunctionArgs, LoaderFunctionArgs } from "@remix-run/node";
import { json } from "@remix-run/node";
import { useLoaderData, useActionData, useSubmit, useNavigation, useNavigate } from "@remix-run/react";
import {
  Page, Layout, Card, Text, Button, BlockStack, InlineStack,
  Select, Banner, ProgressBar, Badge, Thumbnail, IndexTable,
  FormLayout, ChoiceList, List, Modal, Pagination, Box,
} from "@shopify/polaris";
import { useState, useCallback, useEffect, useRef } from "react";
import { authenticate } from "~/shopify.server";
import prisma from "~/db.server";
import { analyzeImage, generateTags, generateJsonLd } from "~/services/openai.server";
import { updateImageAltText, updateProductTags, writeProductJsonLd, injectJsonLdToTheme } from "~/services/shopify.server";
import { checkQuota, enforceQuota, incrementUsage, QuotaExceededError } from "~/services/billing.server";
import { ensureRecentBackup } from "~/services/backup.server";
import { getOrCreateShop } from "~/utils/shop.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = await getOrCreateShop(session.shop);

  const quota = await checkQuota(shop.id);

  const PAGE_SIZE = 10;
  const reqUrl = new URL(request.url);
  const rawPage = parseInt(reqUrl.searchParams.get("page") || "1", 10);
  const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;

  // Every product is always listed so the merchant can see the full catalog.
  // Products without images are shown with a "No image" status instead of being hidden.
  const type = reqUrl.searchParams.get("type") || "alt_text";
  const productWhere = { shopId: shop.id };

  const totalCount = await prisma.product.count({ where: productWhere });

  const products = await prisma.product.findMany({
    where: productWhere,
    include: {
      images: true,
    },
    orderBy: { title: "asc" },
    skip: (page - 1) * PAGE_SIZE,
    take: PAGE_SIZE,
  });

  return {
    products: products.map((p) => ({
      id: p.id,
      title: p.title,
      handle: p.handle,
      hasJsonLd: p.hasJsonLd,
      images: p.images.map((img) => ({
        id: img.id,
        src: img.src,
        altTextOriginal: img.altTextOriginal,
        shopifyImageId: img.shopifyImageId,
        tagsAi: img.tagsAi,
        hasAiText: Boolean(img.altTextAi),
        needsGeneration: !img.altTextAi,
      })),
    })),
    page,
    pageSize: PAGE_SIZE,
    totalCount,
    type,
    quota,
    shopLocale: shop.locale,
    planType: shop.planType,
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const shop = await getOrCreateShop(session.shop);

  const formData = await request.formData();
  const intent = formData.get("intent") as string;

  // Enforce quota before any generation
  try {
    if (intent === "generate_alt") await enforceQuota(shop.id, "images");
    else if (intent === "generate_tags") await enforceQuota(shop.id, "tags");
  } catch (err) {
    if (err instanceof QuotaExceededError) {
      return json({
        success: false,
        quotaExceeded: true,
        error: `Monthly quota exceeded. You've used ${err.usage} of ${err.quota} on the ${err.planName} plan.`,
        planName: err.planName,
        quota: err.quota,
        usage: err.usage,
      });
    }
    throw err;
  }

  if (intent === "generate_alt") {
    let imageIds = formData.getAll("imageIds") as string[];
    const autoApply = formData.get("autoApply") === "true";

    // Cursor paging: the client replays the action with the last processed id
    // until a response reports no more work. Cursor paging (not OFFSET) keeps
    // the scan stable while rows drop out of the filter as they get applied.
    const rawLastId = parseInt(String(formData.get("lastId") || "0"), 10);
    const lastId = Number.isFinite(rawLastId) && rawLastId > 0 ? rawLastId : 0;

    if (imageIds.length === 0) {
      const scope = formData.get("scope");
      const productIdsRaw = formData.getAll("productIds") as string[];
      const productIds = productIdsRaw
        .map((v) => parseInt(v, 10))
        .filter((v) => Number.isFinite(v));

      const targetImages = await prisma.productImage.findMany({
        where: {
          product:
            scope === "all" || productIds.length === 0
              ? { shopId: shop.id, imageCount: { gt: 0 } }
              : { shopId: shop.id, id: { in: productIds } },
          // When the merchant picked specific products, regenerate even if alt text exists.
          ...(scope === "all" || productIds.length === 0
            ? { OR: [{ altTextOriginal: null }, { status: "pending" }] }
            : {}),
          id: { gt: lastId },
        },
        select: { id: true },
        orderBy: { id: "asc" },
        take: 500,
      });
      imageIds = targetImages.map((img) => String(img.id));
    }

    if (imageIds.length === 0) {
      return json({
        success: false,
        generated: 0,
        total: 0,
        results: [],
        error:
          "No images matched your selection. Select a product row to regenerate its alt text.",
      });
    }

    const results: Array<{
      imageId: number;
      imageSrc?: string;
      productTitle?: string;
      altText: string;
      success: boolean;
      error?: string;
    }> = [];

    const imageIdsArray = imageIds.map((id) => parseInt(id, 10));
    const CONCURRENCY = 3;
    // Leave headroom under the platform function timeout so the request can
    // still return a resumable payload instead of being killed mid-flight.
    const TIME_BUDGET_MS = 40_000;
    const startedAt = Date.now();

    // Snapshot before the first bulk write so a rollback point always exists.
    if (autoApply && imageIdsArray.length > 0) {
      await ensureRecentBackup(shop.id);
    }

    const processImage = async (imageId: number) => {
      const image = await prisma.productImage.findUnique({
        where: { id: imageId },
        include: { product: true },
      });

      if (!image) return null;

      try {
        // Pass image URL directly to AI service (avoid base64 overhead and size limits)
        const analysis = await analyzeImage(
          image.src,
          "",
          image.product.title,
          shop.locale
        );

        if (!analysis.altText || analysis.altText.trim().length === 0) {
          throw new Error("AI returned empty alt text");
        }

        await prisma.productImage.update({
          where: { id: imageId },
          data: {
            altTextAi: analysis.altText,
            status: autoApply ? "applied" : "pending",
          },
        });

        if (autoApply) {
          await updateImageAltText(admin, image.product.shopifyProductId, image.shopifyImageId, analysis.altText);
        }

        await prisma.altTextHistory.create({
          data: {
            imageId,
            altText: analysis.altText,
            source: "ai",
          },
        });

        // Meter immediately per image: a long batch can be cut off by the
        // platform timeout, and a single end-of-batch meter call would be lost.
        await incrementUsage(shop.id, "images", 1);

        return {
          imageId,
          imageSrc: image.src,
          productTitle: image.product.title,
          altText: analysis.altText,
          success: true as const,
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : "Unknown error";
        const status = (err as any)?.status ?? null;
        let friendlyError = "An unexpected error occurred. Please try again.";
        if (status === 429 || message.includes("429") || message.toLowerCase().includes("rate limit")) {
          friendlyError = `AI service rate limit hit (status ${status || "?"}). Please wait 1-2 minutes and try again.`;
        } else if (status === 401 || message.includes("401") || message.includes("API key")) {
          friendlyError = `AI service authentication failed. Please contact support.`;
        } else if (status === 413 || message.includes("too large") || message.includes("413")) {
          friendlyError = "Image too large for AI API. Try a smaller image.";
        } else if (message.includes("timeout") || message.includes("timed out")) {
          friendlyError = "Request timed out. The image may be too large or network is slow.";
        } else if (status === 400 || message.includes("400") || message.includes("invalid")) {
          friendlyError = "Invalid request. Please check the image and try again.";
        } else {
          friendlyError = "AI service error. Please try again later.";
        }

        return {
          imageId,
          altText: "",
          success: false as const,
          error: friendlyError,
        };
      }
    };

    // Process images in batches of CONCURRENCY, stopping on the time budget.
    let processedCount = 0;
    for (let i = 0; i < imageIdsArray.length; i += CONCURRENCY) {
      if (Date.now() - startedAt > TIME_BUDGET_MS) break;
      const batch = imageIdsArray.slice(i, i + CONCURRENCY);
      const batchResults = await Promise.all(batch.map((imageId) => processImage(imageId)));
      results.push(...batchResults.filter((r): r is NonNullable<typeof r> => r !== null));
      processedCount += batch.length;
    }

    const successCount = results.filter((r) => r.success).length;
    const failedResults = results.filter((r) => !r.success);
    const remaining = Math.max(0, imageIdsArray.length - processedCount);
    const nextLastId = processedCount > 0 ? imageIdsArray[processedCount - 1] : lastId;
    // A full page means the cursor may still have work behind it.
    const hasMore = remaining > 0 || imageIdsArray.length === 500;

    // Usage is metered per image inside processImage, so nothing to add here.

    return json({
      success: successCount > 0,
      generated: successCount,
      total: imageIdsArray.length,
      processed: processedCount,
      remaining,
      hasMore,
      nextLastId,
      results,
      error: successCount === 0 && failedResults.length > 0
        ? failedResults.map((r) => r.error).filter(Boolean).join("; ")
        : undefined,
    });
  }

  if (intent === "generate_tags") {
    let productIds = formData.getAll("productIds") as string[];

    if (productIds.length === 0) {
      const allProducts = await prisma.product.findMany({
        where: { shopId: shop.id, imageCount: { gt: 0 } },
        select: { id: true },
        orderBy: { id: "asc" },
        take: 500,
      });
      productIds = allProducts.map((p) => String(p.id));
    }

    const results: Array<{
      productId: number;
      productTitle?: string;
      tags: string[];
      success: boolean;
      error?: string;
    }> = [];

    for (const productIdStr of productIds) {
      const productId = parseInt(productIdStr, 10);
      const product = await prisma.product.findUnique({
        where: { id: productId },
        include: { images: true },
      });

      if (!product || product.images.length === 0) continue;

      try {
        const firstImage = product.images[0];
        // Pass image URL directly to AI service
        const tagResult = await generateTags(
          firstImage.src,
          "",
          product.title,
          product.description,
          shop.locale
        );

        await prisma.productImage.updateMany({
          where: { productId },
          data: { tagsAi: tagResult.tags.join(", ") },
        });

        // Sync generated tags to Shopify product
        try {
          await updateProductTags(admin, product.shopifyProductId, tagResult.tags);
        } catch (tagErr) {
          console.warn(`[AltOptimizer] Failed to sync tags to Shopify for product ${productId}:`, tagErr);
        }

        await incrementUsage(shop.id, "tags", 1);

        results.push({
          productId,
          productTitle: product.title,
          tags: tagResult.tags,
          success: true,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : "Unknown error";
        results.push({
          productId,
          productTitle: product.title,
          tags: [],
          success: false,
          error: message,
        });
      }
    }

    const successCount = results.filter((r) => r.success).length;

    return json({
      success: true,
      results,
    });
  }

  if (intent === "generate_jsonld") {
    let productIds = formData.getAll("productIds") as string[];

    if (productIds.length === 0) {
      // JSON-LD is built from product data, not images, so every product qualifies.
      const allProducts = await prisma.product.findMany({
        where: { shopId: shop.id },
        select: { id: true },
        orderBy: { id: "asc" },
        take: 500,
      });
      productIds = allProducts.map((p) => String(p.id));
    }

    let successCount = 0;

    for (const productIdStr of productIds) {
      const productId = parseInt(productIdStr, 10);
      const product = await prisma.product.findUnique({
        where: { id: productId },
        include: { images: true },
      });

      if (!product) continue;

      try {
        const jsonLd = await generateJsonLd(
          {
            title: product.title,
            description: product.description,
            handle: product.handle,
            images: product.images.map((img) => ({
              src: img.src,
              altText: img.altTextOriginal || undefined,
            })),
          },
          shop.shopDomain
        );

        await prisma.product.update({
          where: { id: productId },
          data: {
            jsonLdData: jsonLd,
            hasJsonLd: true,
          },
        });

        // Write JSON-LD to Shopify product metafield for storefront injection
        try {
          await writeProductJsonLd(admin, product.shopifyProductId, jsonLd);
        } catch (metaErr) {
          console.warn(`[AltOptimizer] Failed to write JSON-LD metafield for product ${productId}:`, metaErr);
        }

        await incrementUsage(shop.id, "jsonld", 1);
        successCount++;
      } catch {
        // Continue with next product
      }
    }

    if (successCount > 0) {
      // Inject JSON-LD snippet into theme (idempotent, first time only)
      try {
        await injectJsonLdToTheme(admin);
      } catch (themeErr) {
        console.warn("[AltOptimizer] Theme injection skipped:", themeErr);
      }
    }

    return json({ success: true, generated: successCount });
  }

  return json({ success: false, error: "Unknown action" });
};

export default function GeneratePage() {
  const { products, page, pageSize, totalCount, type, quota, shopLocale, planType } = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const submit = useSubmit();
  const navigation = useNavigation();
  const isGenerating = navigation.state !== "idle";
  const navigate = useNavigate();
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));

  const generationType = type;
  const [autoApply, setAutoApply] = useState<string>("false");
  const [showQuotaInfoModal, setShowQuotaInfoModal] = useState(false);

  const eligibleCount = products.reduce((sum, p) => sum + p.images.filter(img => img.needsGeneration).length, 0);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  // Polaris 12 IndexTable signature:
  // onSelectionChange(selectionType, toggleType, selection?, position?)
  //   selectionType: "all" | "page" | "multi" | "single" | "range"
  //   selection: single id (string) or [startIndex, endIndex] for page/range
  const handleSelectionChange = useCallback(
    (
      selectionType: "all" | "page" | "multi" | "single" | "range",
      toggleType: boolean,
      selection?: string | [number, number]
    ) => {
      const pageIds = products.map((p) => String(p.id));
      setSelectedIds((prev) => {
        const next = new Set(prev);

        if (selectionType === "all" || selectionType === "page") {
          pageIds.forEach((id) =>
            toggleType ? next.add(id) : next.delete(id)
          );
          return next;
        }

        if (selectionType === "single" || selectionType === "multi") {
          if (typeof selection === "string") {
            if (toggleType) next.add(selection);
            else next.delete(selection);
          }
          return next;
        }

        if (selectionType === "range" && Array.isArray(selection)) {
          for (let i = selection[0]; i <= selection[1]; i++) {
            const id = pageIds[i];
            if (!id) continue;
            if (toggleType) next.add(id);
            else next.delete(id);
          }
          return next;
        }

        return next;
      });
    },
    [products]
  );
  const selectedCount = selectedIds.size;

  // Show quota info modal when quota exceeded
  const showQuotaModal = actionData && !actionData.success && (actionData as any).quotaExceeded;

  const lastAutoOffset = useRef(-1);

  const buildGenerateForm = useCallback((lastId: number) => {
    const formData = new FormData();
    formData.set("intent", generationType === "alt_text" ? "generate_alt" : generationType === "tags" ? "generate_tags" : "generate_jsonld");
    formData.set("autoApply", String(autoApply));

    if (selectedIds.size > 0) {
      selectedIds.forEach((id) => formData.append("productIds", id));
    } else {
      formData.set("scope", "all");
    }

    formData.set("lastId", String(lastId));
    return formData;
  }, [generationType, autoApply, selectedIds]);

  const handleGenerate = useCallback(() => {
    lastAutoOffset.current = -1;
    submit(buildGenerateForm(0), { method: "post" });
  }, [buildGenerateForm, submit]);

  // Drain a large catalog across several requests: each response reports
  // whether work remains, and the client immediately replays the same action
  // from the returned cursor until the queue is empty.
  useEffect(() => {
    if (!actionData) return;
    const d = actionData as any;
    if (d.hasMore !== true) return;
    if (!d.processed || d.processed <= 0) return;
    const nextLastId = typeof d.nextLastId === "number" ? d.nextLastId : 0;
    if (lastAutoOffset.current === nextLastId) return;
    lastAutoOffset.current = nextLastId;
    submit(buildGenerateForm(nextLastId), { method: "post" });
  }, [actionData, buildGenerateForm, submit]);

  return (
    <Page title="AI Generation" subtitle="Generate alt text, tags, and structured data">
      {/* Quota Info Modal */}
      <Modal
        open={showQuotaModal || showQuotaInfoModal}
        onClose={() => { setShowQuotaInfoModal(false); }}
        title="Monthly Quota"
        primaryAction={{
          content: "Got it",
          onAction: () => setShowQuotaInfoModal(false),
        }}
      >
        <Modal.Section>
          <BlockStack gap="400">
            {showQuotaModal ? (
              <Banner tone="warning" title="Monthly quota exceeded">
                <Text as="p">
                  {(actionData as any)?.error}
                </Text>
              </Banner>
            ) : null}
            <Text as="p" variant="bodyMd">
              AltOptimizer is a free app that includes {quota.quota} AI generations per month.
              Your usage resets automatically at the start of each calendar month.
            </Text>
            <Text as="p" variant="bodySm" tone="subdued">
              You have used {quota.percentage}% of your monthly quota.
              {quota.remaining} generations remaining this month.
            </Text>
          </BlockStack>
        </Modal.Section>
      </Modal>

      <Layout>
        {/* Quota Warning Banner */}
        {quota.warning && (
          <Layout.Section>
            <Banner
              title={quota.warning95 ? "Quota nearly exhausted" : "Quota warning"}
              tone={quota.warning95 ? "critical" : "warning"}
              action={{
                content: "View details",
                onAction: () => setShowQuotaInfoModal(true),
              }}
            >
              <Text as="p">
                You have used {quota.percentage}% of your monthly quota ({quota.remaining} remaining).
                {quota.warning95 && " Your quota resets at the start of each month."}
              </Text>
            </Banner>
          </Layout.Section>
        )}

        {/* Success Banner */}
        {actionData && actionData.success && (
          <Layout.Section>
            <Banner title="Generation complete" tone="success" onDismiss={() => {}}>
              <BlockStack gap="200">
                <Text as="p">
                  {"generated" in actionData
                    ? generationType === "jsonld"
                      ? `Structured data generated for ${actionData.generated} product${actionData.generated === 1 ? "" : "s"}.`
                      : `Successfully generated ${actionData.generated} of ${(actionData as any).total ?? actionData.generated} alt texts.`
                    : "Operation completed successfully."}
                </Text>
                {"results" in actionData && actionData.results && (
                  <>
                    {actionData.results.filter((r: any) => !r.success).length > 0 && (
                      <Text as="p" tone="critical">
                        {actionData.results.filter((r: any) => !r.success).length} failed. See details below.
                      </Text>
                    )}
                  </>
                )}
              </BlockStack>
            </Banner>
          </Layout.Section>
        )}

        {/* Error Banner */}
        {actionData && !actionData.success && !(actionData as any).quotaExceeded && (
          <Layout.Section>
            <Banner title="Error" tone="critical">
              <Text as="p">{"error" in actionData ? actionData.error : "An error occurred."}</Text>
            </Banner>
          </Layout.Section>
        )}

        <Layout.Section>
          <Card>
            <BlockStack gap="400">
              <InlineStack align="space-between" wrap={false}>
                <Text as="h2" variant="headingMd">Generation Settings</Text>
                <Badge tone={quota.remaining > 0 ? "success" : "critical"}>
                  {quota.remaining} quota remaining
                </Badge>
              </InlineStack>

              <FormLayout>
                <Select
                  label="Generation Type"
                  options={[
                    { label: "Alt Text (Image descriptions)", value: "alt_text" },
                    { label: "Product Tags", value: "tags" },
                    { label: "JSON-LD Structured Data", value: "jsonld" },
                  ]}
                  value={generationType}
                  onChange={(v) => navigate(`?type=${v}&page=1`)}
                />

                {generationType === "alt_text" && (
                  <ChoiceList
                    title="Auto-apply to Shopify"
                    choices={[
                      { label: "Yes, apply immediately to store", value: "true" },
                      { label: "No, save for review first", value: "false" },
                    ]}
                    selected={[autoApply]}
                    onChange={([value]) => setAutoApply(value)}
                  />
                )}

                <InlineStack gap="200" align="space-between">
                  <Text as="p" variant="bodySm" tone="subdued">
                    {generationType === "alt_text"
                      ? `${totalCount} products in your catalog · ${eligibleCount} ${
                          eligibleCount === 1 ? "image needs" : "images need"
                        } alt text`
                      : `${totalCount} products available`}
                  </Text>
                  <Button
                    variant="primary"
                    onClick={handleGenerate}
                    disabled={isGenerating || quota.remaining <= 0}
                    loading={isGenerating}
                  >
                    {isGenerating ? "Generating..." : `Generate ${generationType === "alt_text" ? "Alt Text" : generationType === "tags" ? "Tags" : "JSON-LD"}`}
                  </Button>
                </InlineStack>
              </FormLayout>
            </BlockStack>
          </Card>
        </Layout.Section>

        <Layout.Section>
          <Card>
            <BlockStack gap="400">
              <Text as="h2" variant="headingMd">Eligible Products</Text>
              <Text as="p" variant="bodySm" tone="subdued">
                Select specific products below, or leave everything unselected to generate for all eligible products.
              </Text>
              {totalPages > 1 && (
                <Text as="p" variant="bodySm" tone="subdued">
                  Showing {products.length} of {totalCount} products. Use the pagination controls below the table to reach the rest.
                </Text>
              )}

              {products.length === 0 ? (
                <Text as="p" alignment="center">
                  No products synced yet. Go to Products page and sync from Shopify.
                </Text>
              ) : (
                <>
                  <IndexTable
                    resourceName={{ singular: "product", plural: "products" }}
                    itemCount={products.length}
                    selectedItemsCount={selectedCount}
                    headings={[
                      { title: "Image" },
                      { title: "Product" },
                      { title: "Status" },
                    ]}
                    onSelectionChange={handleSelectionChange}
                  >
                    {products.map((product, index) => (
                      <IndexTable.Row
                        id={String(product.id)}
                        key={product.id}
                        selected={selectedIds.has(String(product.id))}
                        position={index}
                        disabled={generationType === "alt_text" && product.images.length === 0}
                      >
                        <IndexTable.Cell>
                          <Thumbnail
                            source={product.images[0]?.src || ""}
                            alt={product.title}
                            size="small"
                          />
                        </IndexTable.Cell>
                        <IndexTable.Cell>
                          <Text as="p" fontWeight="semibold">{product.title}</Text>
                          <Text as="p" variant="bodySm" tone="subdued">/{product.handle}</Text>
                        </IndexTable.Cell>
                        <IndexTable.Cell>
                          {(() => {
                            if (generationType === "alt_text") {
                              if (product.images.length === 0) {
                                return <Badge tone="subdued">No image</Badge>;
                              }
                              const pending = product.images.filter((img) => img.needsGeneration).length;
                              const awaiting = product.images.filter(
                                (img) => img.hasAiText && img.status !== "applied"
                              ).length;
                              if (pending === 0 && awaiting > 0) {
                                return <Badge tone="info">Pending review</Badge>;
                              }
                              return (
                                <Badge tone={pending > 0 ? "attention" : "success"}>
                                  {pending > 0
                                    ? `${pending} ${pending === 1 ? "image needs" : "images need"} generation`
                                    : "Complete"}
                                </Badge>
                              );
                            }
                            if (generationType === "tags") {
                              if (product.images.length === 0) {
                                return <Badge tone="subdued">No image</Badge>;
                              }
                              const done = product.images.some((img) => img.tagsAi);
                              return (
                                <Badge tone={done ? "success" : "attention"}>
                                  {done ? "Complete" : "Not generated"}
                                </Badge>
                              );
                            }
                            return (
                              <Badge tone={product.hasJsonLd ? "success" : "attention"}>
                                {product.hasJsonLd ? "Complete" : "Not generated"}
                              </Badge>
                            );
                          })()}
                        </IndexTable.Cell>
                      </IndexTable.Row>
                    ))}
                  </IndexTable>

                  {totalPages > 1 && (
                    <InlineStack align="center">
                      <Pagination
                        hasPrevious={page > 1}
                        onPrevious={() => navigate(`?type=${type}&page=${page - 1}`)}
                        hasNext={page < totalPages}
                        onNext={() => navigate(`?type=${type}&page=${page + 1}`)}
                        label={`Page ${page} of ${totalPages}`}
                      />
                    </InlineStack>
                  )}

                  {actionData?.success && !("results" in actionData) && "generated" in actionData && (
                    <Banner
                      tone="success"
                      title={`JSON-LD structured data generated for ${(actionData as any).generated} product(s)`}
                    >
                      <Text as="p">
                        Structured data has been saved to your products and injected into your storefront theme.
                        Visit any product page to see the JSON-LD in the page source.
                      </Text>
                    </Banner>
                  )}

                  {(actionData as any)?.hasMore && (
                    <Banner tone="info" title="Still processing">
                      <Text as="p">
                        {(actionData as any).processed} images handled in this pass. The next batch is starting automatically — keep this tab open until the counter stops moving.
                      </Text>
                    </Banner>
                  )}

                  {/* Generation Results with Retry */}
                  {actionData?.success && "results" in actionData && actionData.results && (
                    <Card>
                      <BlockStack gap="200">
                        <Text as="h3" variant="headingSm">
                          Generation Results ({actionData.results.filter((r: any) => r.success).length} succeeded, {actionData.results.filter((r: any) => !r.success).length} failed)
                        </Text>

                        {actionData.results.filter((r: any) => r.success).length > 0 && (
                          <BlockStack gap="150">
                            {actionData.results.filter((r: any) => r.success).map((r: any) => (
                              <Box
                                key={r.imageId || r.productId}
                                padding="200"
                                borderWidth="025"
                                borderRadius="200"
                                background="bg-surface-secondary"
                              >
                                <BlockStack gap="100">
                                  <Text as="p" variant="bodySm" fontWeight="semibold">
                                    {r.productTitle || `Image #${r.imageId}`}
                                  </Text>
                                  {Array.isArray(r.tags) && r.tags.length > 0 ? (
                                    <InlineStack gap="100" wrap>
                                      {r.tags.map((t: string) => (
                                        <Badge key={t} tone="info">{t}</Badge>
                                      ))}
                                    </InlineStack>
                                  ) : r.altText ? (
                                    <Text as="p" variant="bodySm" tone="subdued">{r.altText}</Text>
                                  ) : null}
                                </BlockStack>
                              </Box>
                            ))}
                          </BlockStack>
                        )}

                        {actionData.results.filter((r: any) => !r.success).length > 0 && (
                          <>
                            <Banner tone="critical" title="Some items failed">
                              <Text as="p">Failed items can be retried individually.</Text>
                            </Banner>
                            <List type="bullet">
                              {actionData.results
                                .filter((r: any) => !r.success)
                                .map((r: any) => (
                                  <List.Item key={r.imageId || r.productId}>
                                    <InlineStack gap="200" wrap={false} align="space-between">
                                      <BlockStack gap="100">
                                        <Text as="p" variant="bodySm" fontWeight="semibold">
                                          {r.productTitle || `Image #${r.imageId}`}
                                        </Text>
                                        <Text as="p" variant="bodySm" tone="critical">
                                          {r.error || "Unknown error"}
                                        </Text>
                                      </BlockStack>
                                      <Button
                                        size="slim"
                                        variant="plain"
                                        onClick={() => {
                                          const fd = new FormData();
                                          fd.set("intent", "generate_alt");
                                          fd.set("autoApply", autoApply);
                                          fd.append("imageIds", String(r.imageId));
                                          submit(fd, { method: "post" });
                                        }}
                                      >
                                        Retry
                                      </Button>
                                    </InlineStack>
                                  </List.Item>
                                ))}
                            </List>
                          </>
                        )}
                      </BlockStack>
                    </Card>
                  )}
                </>
              )}
            </BlockStack>
          </Card>
        </Layout.Section>
      </Layout>
    </Page>
  );
}