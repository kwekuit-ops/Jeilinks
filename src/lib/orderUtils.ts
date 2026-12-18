import prisma from "./prisma";
import { processOrderCommission } from "./commissions";

export async function processOrderRefund(orderId: string, reason: string) {
  const order = await prisma.order.findUnique({
    where: { id: orderId }
  });

  if (!order || order.status === "FAILED") {
    return { success: false, message: "Order not found or already marked as failed" };
  }

  // Atomically claim the transition to FAILED so concurrent callers cannot race on refund/reversal
  const markedFailed = await prisma.order.updateMany({
    where: {
      id: order.id,
      status: { not: "FAILED" }
    },
    data: {
      status: "FAILED",
      failureReason: reason,
      commissionEarned: 0 // Clear commission earned on the order
    }
  });

  if (markedFailed.count === 0) {
    return { success: false, message: "Order already marked as failed" };
  }

  // If a commission was earned on this order, reverse it from the agent's balance
  if (order.agentId && Number(order.commissionEarned) > 0) {
    const commission = Number(order.commissionEarned);
    try {
      await prisma.$transaction([
        prisma.user.update({
          where: { id: order.agentId },
          data: { commissionBalance: { decrement: commission } }
        }),
        prisma.walletTransaction.create({
          data: {
            userId: order.agentId,
            amount: commission,
            type: "DEBIT",
            reference: `COMM-REV-${order.id}`,
            description: `Commission reversal for failed order #${order.id.slice(-6)}`
          }
        })
      ]);
    } catch (revErr) {
      console.error(`Failed to reverse commission for order ${order.id}:`, revErr);
    }
  }

  // Automatically credit wallet on failure if the user has an account (is registered),
  // regardless of payment method (WALLET or MOOLRE). This enables them to self-retry via wallet.
  if (order.userId) {
    const refundRef = `REFUND-${order.id}`;

    // Guard against duplicate wallet refund transactions
    const alreadyRefunded = await prisma.walletTransaction.findFirst({
      where: { reference: refundRef }
    });

    if (!alreadyRefunded) {
      await prisma.$transaction([
        prisma.user.update({
          where: { id: order.userId },
          data: { balance: { increment: order.amount } }
        }),
        prisma.walletTransaction.create({
          data: {
            userId: order.userId,
            amount: order.amount,
            type: "CREDIT",
            reference: refundRef,
            description: `Auto-refund for failed order #${order.id.substring(0, 8)} (${order.paymentMethod})`
          }
        })
      ]);
    }
    return { success: true, message: `Order failed. GHS ${Number(order.amount).toFixed(2)} refunded to user wallet.` };
  }

  return { success: true, message: "Order marked as failed (Guest checkout requires admin retry or manual refund)" };
}

/**
 * Recovers an order that was previously marked FAILED when BrooksData later
 * transitions it to PROCESSING or COMPLETED/DONE.
 * If an automatic wallet refund (REFUND-<orderId>) was previously issued and
 * no recovery/retry re-debit exists, reverses that refund once (idempotently).
 */
export async function recoverOrderFromFailed(
  orderId: string,
  newStatus: "PROCESSING" | "COMPLETED",
  rawSupplierStatus: string
) {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
  });

  if (!order) {
    return { success: false, message: "Order not found" };
  }

  await prisma.$transaction(async (tx) => {
    await tx.order.update({
      where: { id: order.id },
      data: {
        status: newStatus,
        supplierStatus: rawSupplierStatus,
        failureReason: null,
      },
    });

    if (order.userId) {
      const refundRef = `REFUND-${order.id}`;
      const recoveryRef = `RECOVERY-DEBIT-${order.id}`;

      const [existingRefund, existingReDebit] = await Promise.all([
        tx.walletTransaction.findFirst({ where: { reference: refundRef } }),
        tx.walletTransaction.findFirst({
          where: {
            OR: [
              { reference: recoveryRef },
              { reference: { startsWith: `RETRY-DEBIT-${order.id}` } },
            ],
          },
        }),
      ]);

      // Only reverse the earlier auto-refund if it happened and wasn't already re-debited
      if (existingRefund && !existingReDebit) {
        await tx.user.update({
          where: { id: order.userId },
          data: { balance: { decrement: order.amount } },
        });

        await tx.walletTransaction.create({
          data: {
            userId: order.userId,
            amount: order.amount,
            type: "DEBIT",
            reference: recoveryRef,
            description: `Re-debit for recovered order #${order.id.substring(0, 8)} (supplier status: ${newStatus})`,
          },
        });
      }
    }
  });

  if (newStatus === "COMPLETED") {
    await processOrderCommission(order.id);
  }

  return { success: true, status: newStatus };
}
