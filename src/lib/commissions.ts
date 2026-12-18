import prisma from "./prisma";

export async function processOrderCommission(orderId: string) {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { bundle: true },
  });

  // H2 FIX: Only credit commission when order is COMPLETED, not at PROCESSING.
  // Crediting at PROCESSING created a race condition where agents could keep commission
  // for orders that later failed, requiring a reversal that could itself fail.
  const allowedStatuses = ["COMPLETED"];
  if (!order || !order.agentId || !allowedStatuses.includes(order.status) || Number(order.commissionEarned) > 0) {
    return;
  }

  // Defense-in-depth: never credit commissions to non-existent users or regular non-agent users
  const agent = await prisma.user.findUnique({
    where: { id: order.agentId },
    select: { id: true, role: true },
  });
  if (!agent || (agent.role !== "AGENT" && agent.role !== "ADMIN")) {
    return;
  }

  // The hidden 0.1 service fee stays with the platform
  const rawCommission = Number(order.amount) - (Number(order.bundle.agentPrice) + 0.1);
  const commission = Number(rawCommission.toFixed(2));

  if (!Number.isFinite(commission) || commission <= 0) return;

  try {
    await prisma.$transaction([
      // Update order with earned commission
      prisma.order.update({
        where: { id: order.id },
        data: { commissionEarned: commission },
      }),
      // Credit agent's commission wallet
      prisma.user.update({
        where: { id: order.agentId },
        data: { commissionBalance: { increment: commission } },
      }),
      // Log transaction (unique reference prevents double-crediting under concurrency)
      prisma.walletTransaction.create({
        data: {
          userId: order.agentId,
          amount: commission,
          type: "CREDIT",
          reference: `COMM-${order.id}`,
          description: `Commission from Store Sale - Order #${order.id.slice(-6)}`,
        },
      }),
    ]);

    console.log(`Commission of GHS ${commission} credited to agent ${order.agentId} for order ${order.id}`);
  } catch (err: any) {
    if (err?.code === "P2002") {
      // Commission already credited concurrently
      return;
    }
    throw err;
  }
}
