"use server";

import prisma from "@/lib/prisma";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { revalidatePath } from "next/cache";

export async function getWithdrawals() {
  const session = await getServerSession(authOptions);
  if ((session?.user as any)?.role !== "ADMIN") throw new Error("Unauthorized");

  return await prisma.withdrawal.findMany({
    include: { user: true },
    orderBy: { createdAt: "desc" }
  });
}

export async function updateWithdrawalStatus(id: string, status: "COMPLETED" | "REJECTED") {
  const session = await getServerSession(authOptions);
  if ((session?.user as any)?.role !== "ADMIN") throw new Error("Unauthorized");

  const withdrawal = await prisma.withdrawal.findUnique({
    where: { id },
    include: { user: true }
  });

  if (!withdrawal) throw new Error("Withdrawal not found");

  const ref = `WDL-${id}-${status}`;

  await prisma.$transaction(async (tx) => {
    // Atomically transition from PENDING so concurrent clicks cannot double-refund
    const transitioned = await tx.withdrawal.updateMany({
      where: { id, status: "PENDING" },
      data: { status }
    });

    if (transitioned.count === 0) {
      return;
    }

    if (status === "REJECTED") {
        // Return funds to user balance if rejected
        await tx.user.update({
          where: { id: withdrawal.userId },
          data: { balance: { increment: withdrawal.amount } }
        });

        await tx.walletTransaction.create({
            data: {
                userId: withdrawal.userId,
                amount: withdrawal.amount,
                type: "CREDIT",
                reference: ref,
                description: `Withdrawal rejected - Refund`
            }
        });
    } else if (status === "COMPLETED") {
        // Record the debit transaction for the payout
        await tx.walletTransaction.create({
            data: {
                userId: withdrawal.userId,
                amount: withdrawal.amount,
                type: "DEBIT",
                reference: ref,
                description: `Withdrawal payout completed`
            }
        });
    }
  });

  revalidatePath("/admin/withdrawals");
  revalidatePath("/admin/wallet");
  return { success: true };
}
