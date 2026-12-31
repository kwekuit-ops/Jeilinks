"use server";

import prisma from "@/lib/prisma";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { revalidatePath } from "next/cache";
import { resolveAgentUpgradeFee } from "@/lib/pricing";

async function getCommunityUrl() {
  const communitySettings = await prisma.systemSetting.findMany({
    where: { key: { in: ["WHATSAPP_CHANNEL_URL"] } },
  });
  return communitySettings.find((s) => s.key === "WHATSAPP_CHANNEL_URL")?.value || "";
}

export async function claimFreeAgentUpgrade() {
  const session = await getServerSession(authOptions);

  if (!session) {
    return { success: false, error: "Unauthorized" };
  }

  try {
    const { fee } = await resolveAgentUpgradeFee();
    if (fee > 0) {
      return {
        success: false,
        error: `Agent upgrade currently requires a GHS ${fee.toFixed(2)} fee.`,
      };
    }

    const userId = (session.user as any).id as string;
    const existingUser = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true, role: true, storeSlug: true },
    });

    if (!existingUser) {
      return { success: false, error: "User account not found" };
    }

    if (existingUser.role === "ADMIN") {
      const whatsappGroupUrl = await getCommunityUrl();
      return { success: true, whatsappGroupUrl, alreadyAdmin: true };
    }

    let storeSlug = existingUser.storeSlug;
    if (!storeSlug) {
      const baseName = (existingUser.name || session.user?.name || "agent")
        .toLowerCase()
        .replace(/[^a-z0-9]/g, "-")
        .replace(/-+/g, "-")
        .replace(/^-|-$/g, "") || "agent";
      storeSlug = `${baseName}-${Math.floor(1000 + Math.random() * 9000)}`;
    }

    await prisma.user.update({
      where: { id: userId },
      data: {
        role: "AGENT",
        storeSlug,
        agentExpiry: null,
      },
    });

    const whatsappGroupUrl = await getCommunityUrl();
    revalidatePath("/dashboard");
    revalidatePath("/become-agent");
    revalidatePath("/");

    return { success: true, whatsappGroupUrl };
  } catch (error: any) {
    console.error("Free agent upgrade error:", error);
    return { success: false, error: error.message || "Failed to activate agent account" };
  }
}

export async function upgradeToAgent(paymentRef: string) {
  const session = await getServerSession(authOptions);

  if (!session) {
    return { success: false, error: "Unauthorized" };
  }

  try {
    // 1. Check if the webhook already processed this payment and upgraded the user
    // We poll briefly in case the webhook fired almost immediately
    let attempts = 0;
    let existingTx = null;

    while (attempts < 3) {
      existingTx = await prisma.walletTransaction.findUnique({
        where: { reference: paymentRef },
      });

      if (existingTx) break;

      await new Promise((resolve) => setTimeout(resolve, 1500));
      attempts++;
    }

    if (existingTx) {
      const whatsappGroupUrl = await getCommunityUrl();
      revalidatePath("/dashboard");
      revalidatePath("/");
      return { success: true, whatsappGroupUrl, alreadyProcessed: true };
    }

    const whatsappGroupUrl = await getCommunityUrl();
    return { success: true, whatsappGroupUrl };
  } catch (error: any) {
    console.error("Upgrade error:", error);
    return { success: false, error: error.message || "An internal error occurred" };
  }
}
