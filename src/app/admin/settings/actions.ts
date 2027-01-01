"use server";

import prisma from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { resolveSupplierType } from "@/lib/suppliers";

export async function saveSystemSettings(settings: Record<string, string>) {
  const session = await getServerSession(authOptions);
  if (!session || (session.user as any).role !== "ADMIN") {
    return { success: false, error: "Unauthorized" };
  }

  try {
    const activeSupplierType = resolveSupplierType(settings["SUPPLIER_TYPE"]);
    const normalizedSettings: Record<string, string> = {
      ...settings,
      SUPPLIER_TYPE: activeSupplierType,
    };

    // Run all upserts in parallel instead of one-by-one
    await Promise.all(
      Object.entries(normalizedSettings).map(([key, value]) =>
        prisma.systemSetting.upsert({
          where: { key },
          update: { value },
          create: { key, value }
        })
      )
    );

    // Sync bundle caches from the active supplier's mappings if any exist
    const mappings = await prisma.supplierMapping.findMany({
      where: { supplierType: activeSupplierType }
    });

    if (mappings.length > 0) {
      await Promise.all(
        mappings.map(mapping =>
          prisma.bundle.update({
            where: { id: mapping.bundleId },
            data: {
              supplierProductId: mapping.supplierProductId,
              supplierPrice: mapping.supplierPrice
            }
          })
        )
      );
    }

    // Only revalidate the pages that actually use these settings
    revalidatePath("/");
    revalidatePath("/shop");
    revalidatePath("/afa");
    revalidatePath("/admin/settings");
    revalidatePath("/admin/pricing");
    return { success: true };
  } catch (error) {
    console.error("Save settings error:", error);
    return { success: false, error: "Failed to save system settings." };
  }
}
