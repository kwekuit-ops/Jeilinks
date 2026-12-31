import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { trackOrderOnSupplier } from "@/lib/supplierBridge";
import { processOrderRefund, recoverOrderFromFailed } from "@/lib/orderUtils";
import { processOrderCommission } from "@/lib/commissions";
import { normalizeOrderStatus } from "@/lib/utils";

// Triggered by Vercel Cron or any cron service
export async function GET(req: Request) {
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = req.headers.get('authorization');
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const failedLookback = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000); // last 7 days

    // Track active supplier orders (JUSTBUYGH + in-flight BROOKSDATA) newest-first
    // so old legacy FuzeServe/MySocialBooster orders never clog the 50-order batch.
    const pendingOrders = await prisma.order.findMany({
      where: {
        supplierType: { in: ["JUSTBUYGH", "BROOKSDATA"] },
        supplierOrderId: { not: null },
        OR: [
          { status: "PROCESSING" },
          { status: "FAILED", createdAt: { gte: failedLookback } },
        ],
      },
      orderBy: { createdAt: "desc" },
      take: 50,
    });

    if (pendingOrders.length === 0) {
      return NextResponse.json({ message: "No pending orders to track." });
    }

    let updatedCount = 0;
    let recoveredCount = 0;
    let failedCount = 0;

    for (const order of pendingOrders) {
      const supplierRef = order.supplierOrderId!;
      const result = await trackOrderOnSupplier(supplierRef, order.supplierType);

      if (!result.success || !result.status) {
        console.error(`Failed to fetch status for ${supplierRef}: ${result.error}`);
        continue;
      }

      const rawStatus = result.status;
      const newStatus = normalizeOrderStatus(rawStatus);

      if (order.status === "FAILED") {
        // Recover order if BrooksData moved it from failed -> processing or completed/done
        if (newStatus === "COMPLETED" || newStatus === "PROCESSING") {
          await recoverOrderFromFailed(order.id, newStatus, rawStatus);
          recoveredCount++;
          if (newStatus === "COMPLETED") updatedCount++;
        }
        continue;
      }

      if (newStatus === "COMPLETED") {
        await prisma.order.update({
          where: { id: order.id },
          data: {
            status: "COMPLETED",
            supplierStatus: rawStatus,
            failureReason: null,
          },
        });
        await processOrderCommission(order.id);
        updatedCount++;
      } else if (newStatus === "FAILED") {
        await processOrderRefund(order.id, result.error || "Supplier failed the order");
        await prisma.order.update({
          where: { id: order.id },
          data: { supplierStatus: rawStatus },
        });
        failedCount++;
      } else if (rawStatus !== order.supplierStatus) {
        await prisma.order.update({
          where: { id: order.id },
          data: { supplierStatus: rawStatus },
        });
      }
    }

    return NextResponse.json({
      success: true,
      processed: pendingOrders.length,
      completed: updatedCount,
      recovered: recoveredCount,
      failed: failedCount
    });

  } catch (error: any) {
    console.error("Cron Error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
