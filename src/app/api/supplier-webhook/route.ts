import crypto from "crypto";
import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { processOrderCommission } from "@/lib/commissions";
import { processOrderRefund, recoverOrderFromFailed } from "@/lib/orderUtils";
import { sendPushNotification } from "@/lib/notifications";
import { safeSecretEqual } from "@/lib/pricing";
import { normalizeOrderStatus } from "@/lib/utils";

function verifyJustBuySignature(
  rawBody: string,
  timestamp: string,
  signatureHeader: string,
  secret: string
): boolean {
  if (!secret || !timestamp || !signatureHeader) return false;

  const tsNum = Number(timestamp);
  if (!Number.isFinite(tsNum)) return false;

  // Reject timestamps older than 5 minutes to prevent replay attacks
  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - tsNum) > 300) return false;

  const expected =
    "sha256=" +
    crypto
      .createHmac("sha256", secret)
      .update(`${timestamp}.${rawBody}`)
      .digest("hex");

  return safeSecretEqual(signatureHeader.trim(), expected);
}

async function applyOrderStatusUpdate(
  orderId: string,
  rawStatus: string,
  supplierOrderId?: string
) {
  const existingOrder = await prisma.order.findUnique({ where: { id: orderId } });
  if (!existingOrder) {
    return NextResponse.json({ message: "Order not found" }, { status: 404 });
  }

  // Never allow a late/out-of-order webhook to downgrade or refund an already-COMPLETED order
  if (existingOrder.status === "COMPLETED") {
    return NextResponse.json({ success: true, message: "Order already completed" });
  }

  const normalized = normalizeOrderStatus(rawStatus);
  const newStatus: "COMPLETED" | "FAILED" | "PROCESSING" =
    normalized === "COMPLETED"
      ? "COMPLETED"
      : normalized === "FAILED"
        ? "FAILED"
        : "PROCESSING";

  if (existingOrder.status === "FAILED" && (newStatus === "COMPLETED" || newStatus === "PROCESSING")) {
    await recoverOrderFromFailed(existingOrder.id, newStatus, rawStatus);
    if (newStatus === "COMPLETED") {
      await processOrderCommission(existingOrder.id);
    }
    return NextResponse.json({ success: true, recovered: true });
  }

  if (newStatus === "FAILED") {
    await processOrderRefund(existingOrder.id, `Supplier reported failure via webhook (${rawStatus})`);
    await prisma.order.update({
      where: { id: existingOrder.id },
      data: {
        supplierStatus: rawStatus,
        ...(supplierOrderId ? { supplierOrderId } : {}),
      },
    });

    if (existingOrder.userId) {
      await sendPushNotification({
        userId: existingOrder.userId,
        title: "Order Failed ❌",
        message: `Your order for ${existingOrder.phone} could not be delivered. A refund has been processed if applicable.`,
        url: "/dashboard/orders",
      });
    }
  } else {
    const order = await prisma.order.update({
      where: { id: existingOrder.id },
      data: {
        status: newStatus,
        supplierStatus: rawStatus,
        ...(supplierOrderId ? { supplierOrderId } : {}),
      },
    });

    if (newStatus === "COMPLETED") {
      await processOrderCommission(order.id);
    }

    if (order.userId) {
      const bundle = await prisma.bundle.findUnique({ where: { id: order.bundleId } });
      await sendPushNotification({
        userId: order.userId,
        title: newStatus === "COMPLETED" ? "Order Completed! ✅" : "Order Processing ⏳",
        message:
          newStatus === "COMPLETED"
            ? `Your ${bundle?.size} ${bundle?.network} data to ${order.phone} has been delivered.`
            : `Your order to ${order.phone} is being processed.`,
        url: "/dashboard/orders",
      });
    }
  }

  console.log(`Order ${existingOrder.id} updated to ${newStatus} (raw: ${rawStatus})`);
  return NextResponse.json({ success: true });
}

export async function POST(req: Request) {
  const jbSignature = req.headers.get("x-webhook-signature");
  const jbTimestamp = req.headers.get("x-webhook-timestamp");
  const jbEvent = req.headers.get("x-webhook-event");

  // 1. Handle JustBuyGH (DataPlug) signed webhooks
  if (jbSignature || jbEvent) {
    const rawBody = await req.text();

    const dbSecret = await prisma.systemSetting.findUnique({
      where: { key: "JUSTBUYGH_WEBHOOK_SECRET" },
    });
    const signingSecret =
      dbSecret?.value?.trim() || process.env.JUSTBUYGH_WEBHOOK_SECRET?.trim() || "";

    if (!verifyJustBuySignature(rawBody, jbTimestamp || "", jbSignature || "", signingSecret)) {
      return new Response("Unauthorized", { status: 401 });
    }

    try {
      const body = JSON.parse(rawBody);
      const eventName = jbEvent || body.event;

      if (eventName === "webhook.test") {
        return NextResponse.json({ success: true, message: "Test webhook received" });
      }

      if (eventName !== "order.status_changed") {
        return NextResponse.json({ success: true, ignored: eventName });
      }

      const data = body.data || {};
      const supplierOrderId = String(data.order_id || "").trim();
      const rawStatus = String(data.status || "").trim();

      if (!supplierOrderId || !rawStatus) {
        return NextResponse.json({ message: "Missing order_id or status" }, { status: 400 });
      }

      const order = await prisma.order.findFirst({
        where: { supplierOrderId },
        orderBy: { createdAt: "desc" },
      });

      if (!order) {
        return NextResponse.json({ message: "Order not found" }, { status: 404 });
      }

      return await applyOrderStatusUpdate(order.id, rawStatus, supplierOrderId);
    } catch (error) {
      console.error("JustBuyGH webhook error:", error);
      return NextResponse.json({ message: "Error processing webhook" }, { status: 500 });
    }
  }

  // 2. Legacy / generic supplier webhook (x-webhook-secret)
  const secret = req.headers.get("x-webhook-secret");
  const expectedSecret = process.env.SUPPLIER_WEBHOOK_SECRET;
  if (!safeSecretEqual(secret, expectedSecret)) {
    return new Response("Unauthorized", { status: 401 });
  }

  try {
    const body = await req.json();
    const { reference, status, supplier_order_id } = body;

    if (!reference || typeof reference !== "string") {
      return NextResponse.json({ message: "Invalid reference" }, { status: 400 });
    }

    return await applyOrderStatusUpdate(reference, String(status || "processing"), supplier_order_id);
  } catch (error) {
    console.error("Supplier webhook error:", error);
    return NextResponse.json({ message: "Error processing webhook" }, { status: 500 });
  }
}
