"use server";

import crypto from "crypto";
import prisma from "@/lib/prisma";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { revalidatePath } from "next/cache";

export async function transferEarningsToWallet(amount: number) {
  const session = await getServerSession(authOptions);
  if (!session) return { success: false, error: "Unauthorized" };

  const userId = (session.user as any).id;

  try {
    if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0.01) {
      throw new Error("Invalid amount");
    }

    const safeAmount = Number(amount.toFixed(2));

    await prisma.$transaction(async (tx) => {
      // Atomic conditional transfer prevents concurrent double-spends on commissionBalance
      const moved = await tx.user.updateMany({
        where: { id: userId, commissionBalance: { gte: safeAmount } },
        data: {
          commissionBalance: { decrement: safeAmount },
          balance: { increment: safeAmount },
        },
      });

      if (moved.count === 0) {
        throw new Error("Insufficient earnings balance");
      }

      // Log transaction
      await tx.walletTransaction.create({
        data: {
          userId,
          amount: safeAmount,
          type: "TOPUP",
          reference: `TRANSFER-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`,
          description: `Earnings transfer to main wallet`,
        },
      });
    });

    revalidatePath("/dashboard");
    return { success: true };

  } catch (error: any) {
    console.error("Transfer error:", error);
    return { success: false, error: error.message || "An error occurred" };
  }
}
