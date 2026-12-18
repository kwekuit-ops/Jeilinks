"use server";

import crypto from "crypto";
import prisma from "@/lib/prisma";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { revalidatePath } from "next/cache";

export async function requestWithdrawal(amount: number, phone: string, source: "WALLET" | "COMMISSION" = "WALLET") {
  const session = await getServerSession(authOptions);
  if (!session) return { success: false, error: "Unauthorized" };

  const userId = (session.user as any).id;

  if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0.01) {
    return { success: false, error: "Invalid withdrawal amount" };
  }

  const safeAmount = Number(amount.toFixed(2));

  // Restriction: Store earnings (COMMISSION) can only be withdrawn on Fridays
  if (source === "COMMISSION") {
    const today = new Date().getDay(); // 0: Sunday, 1: Monday, ..., 5: Friday, 6: Saturday
    if (today !== 5) {
      return { success: false, error: "Store earnings can only be withdrawn on Fridays" };
    }
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      // Atomic conditional debit prevents concurrent withdrawal double-spends
      const debited =
        source === "COMMISSION"
          ? await tx.user.updateMany({
              where: { id: userId, commissionBalance: { gte: safeAmount } },
              data: { commissionBalance: { decrement: safeAmount } },
            })
          : await tx.user.updateMany({
              where: { id: userId, balance: { gte: safeAmount } },
              data: { balance: { decrement: safeAmount } },
            });

      if (debited.count === 0) {
        throw new Error(`Insufficient ${source === "COMMISSION" ? "earnings" : "wallet"} balance for withdrawal`);
      }

      // Create withdrawal request
      const wdl = await tx.withdrawal.create({
        data: {
          userId,
          amount: safeAmount,
          phone,
          status: "PENDING"
        }
      });

      // Record transaction
      await tx.walletTransaction.create({
          data: {
              userId,
              amount: safeAmount,
              type: "DEBIT",
              reference: `WDL-REQ-${wdl.id}`,
              description: `Withdrawal request initiated to ${phone}`
          }
      });

      return wdl;
    });

    revalidatePath("/dashboard");
    return { success: true, withdrawalId: result.id };

  } catch (error: any) {
    console.error("Withdrawal error:", error);
    return { success: false, error: error.message || "An error occurred" };
  }
}

export async function transferCommissionToWallet(amount: number) {
    const session = await getServerSession(authOptions);
    if (!session) return { success: false, error: "Unauthorized" };
  
    const userId = (session.user as any).id;
  
    if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0.01) {
      return { success: false, error: "Invalid amount" };
    }

    const safeAmount = Number(amount.toFixed(2));
  
    try {
      await prisma.$transaction(async (tx) => {
        // Atomic conditional move prevents concurrent double-transfers
        const moved = await tx.user.updateMany({
          where: { id: userId, commissionBalance: { gte: safeAmount } },
          data: {
            commissionBalance: { decrement: safeAmount },
            balance: { increment: safeAmount }
          }
        });

        if (moved.count === 0) {
          throw new Error("Insufficient earnings for transfer");
        }
  
        // Record log
        await tx.walletTransaction.create({
            data: {
                userId,
                amount: safeAmount,
                type: "CREDIT",
                reference: `XFER-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`,
                description: `Transferred earnings to main wallet`
            }
        });
      });
  
      revalidatePath("/dashboard");
      return { success: true };
    } catch (error: any) {
      return { success: false, error: error.message || "Transfer failed" };
    }
}
