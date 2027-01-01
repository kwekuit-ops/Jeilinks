"use server";

import prisma from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { getActiveSupplier, getActiveSupplierType } from "@/lib/suppliers";

export async function savePricing(network: string, bundles: any[]) {
  const session = await getServerSession(authOptions);
  if (!session || (session.user as any).role !== "ADMIN") {
    return { success: false, error: "Unauthorized" };
  }

  try {
    // Validate all prices before writing any changes to prevent accidental below-cost typos
    const existingIds = bundles.map((b) => b.id).filter(Boolean) as string[];
    const existingBundles = existingIds.length
      ? await prisma.bundle.findMany({
          where: { id: { in: existingIds } },
          select: { id: true, size: true, supplierPrice: true },
        })
      : [];
    const existingById = new Map(existingBundles.map((b) => [b.id, b]));

    for (const bundle of bundles) {
      const parsedUserPrice = Number(parseFloat(bundle.userPrice));
      const parsedAgentPrice = Number(parseFloat(bundle.agentPrice));
      const label = `${network} ${bundle.size || ""}`.trim();

      if (!Number.isFinite(parsedUserPrice) || parsedUserPrice <= 0 || !Number.isFinite(parsedAgentPrice) || parsedAgentPrice <= 0) {
        return { success: false, error: `Invalid price for ${label}: prices must be greater than GHS 0.` };
      }

      if (parsedUserPrice < parsedAgentPrice) {
        return {
          success: false,
          error: `User price (GHS ${parsedUserPrice}) cannot be lower than agent price (GHS ${parsedAgentPrice}) for ${label}.`,
        };
      }

      if (bundle.id) {
        const existing = existingById.get(bundle.id);
        const supplierCost = existing?.supplierPrice ? Number(existing.supplierPrice) : 0;
        if (supplierCost > 0 && parsedAgentPrice < supplierCost) {
          return {
            success: false,
            error: `Agent price (GHS ${parsedAgentPrice}) for ${label} cannot be lower than supplier cost (GHS ${supplierCost}).`,
          };
        }
      }
    }

    const activeSupplierType = await getActiveSupplierType();

    for (const bundle of bundles) {
      const trimmedSupplierId = bundle.supplierProductId ? bundle.supplierProductId.toString().trim() : "";
      const supplierProductId = trimmedSupplierId || null;
      const parsedUserPrice = Number(parseFloat(bundle.userPrice).toFixed(2));
      const parsedAgentPrice = Number(parseFloat(bundle.agentPrice).toFixed(2));
      let savedBundleId: string;

      if (bundle.id) {
        // Update existing
        const updated = await prisma.bundle.update({
          where: { id: bundle.id },
          data: {
            userPrice: parsedUserPrice,
            agentPrice: parsedAgentPrice,
            supplierProductId,
            isActive: bundle.isActive,
          },
        });
        savedBundleId = updated.id;
      } else {
        // Create new
        const created = await prisma.bundle.create({
          data: {
            network,
            size: bundle.size,
            userPrice: parsedUserPrice,
            agentPrice: parsedAgentPrice,
            supplierProductId,
            isActive: bundle.isActive,
          },
        });
        savedBundleId = created.id;
      }

      if (supplierProductId) {
        await prisma.supplierMapping.upsert({
          where: {
            bundleId_supplierType: {
              bundleId: savedBundleId,
              supplierType: activeSupplierType,
            },
          },
          update: { supplierProductId },
          create: {
            bundleId: savedBundleId,
            supplierType: activeSupplierType,
            supplierProductId,
          },
        });
      }
    }
    revalidatePath("/admin/pricing");
    return { success: true };
  } catch (_error) {
    return { success: false, error: "Failed to save pricing setup." };
  }
}

export async function syncSupplierProducts() {
  const session = await getServerSession(authOptions);
  if (!session || (session.user as any).role !== "ADMIN") {
    return { success: false, error: "Unauthorized" };
  }

  try {
    const activeSupplierType = await getActiveSupplierType();

    const supplier = await getActiveSupplier();
    const products = await supplier.fetchProducts();
    
    let updatedCount = 0;
    const syncedBundleIds = new Set<string>();

    // 1. Process all products from supplier
    for (const prod of products) {
      const normalizedNetwork = prod.network.trim().toUpperCase();
      const normalizedSize = prod.size.trim().toUpperCase();
      const prodSizeNormalized = prod.size.replace(/\s+/g, '').trim().toUpperCase();

      const allNetworkBundles = await prisma.bundle.findMany({
          where: { network: { equals: normalizedNetwork, mode: 'insensitive' } }
      });

      const existing = allNetworkBundles.find(b => 
          b.size.replace(/\s+/g, '').trim().toUpperCase() === prodSizeNormalized
      );

      if (existing) {
        // Update existing bundle
        await prisma.bundle.update({
          where: { id: existing.id },
          data: {
            network: normalizedNetwork,
            size: normalizedSize,
            supplierProductId: prod.id.toString(),
            userPrice: (existing.userPrice && Number(existing.userPrice) > 0) ? existing.userPrice : prod.price,
            agentPrice: (existing.agentPrice && Number(existing.agentPrice) > 0) ? existing.agentPrice : prod.resellerPrice,
            supplierPrice: prod.resellerPrice || prod.price || 0,
            isActive: true,
          }
        });
        syncedBundleIds.add(existing.id);

        await prisma.supplierMapping.upsert({
            where: {
                bundleId_supplierType: {
                    bundleId: existing.id,
                    supplierType: activeSupplierType
                }
            },
            update: {
                supplierProductId: prod.id.toString(),
                supplierPrice: prod.resellerPrice || prod.price || 0,
            },
            create: {
                bundleId: existing.id,
                supplierType: activeSupplierType,
                supplierProductId: prod.id.toString(),
                supplierPrice: prod.resellerPrice || prod.price || 0,
            }
        });
      } else {
        // Create new bundle
        const newBundle = await prisma.bundle.create({
          data: {
             network: normalizedNetwork,
             size: normalizedSize,
             supplierProductId: prod.id.toString(),
             userPrice: prod.price || 0,
             agentPrice: prod.resellerPrice || prod.price || 0,
             supplierPrice: prod.resellerPrice || prod.price || 0,
             isActive: true,
          }
        });
        syncedBundleIds.add(newBundle.id);

        await prisma.supplierMapping.create({
            data: {
                bundleId: newBundle.id,
                supplierType: activeSupplierType,
                supplierProductId: prod.id.toString(),
                supplierPrice: prod.resellerPrice || prod.price || 0,
            }
        });
      }
      updatedCount++;
    }

    // 1.5 Disable bundles that are no longer offered by the active supplier
    if (syncedBundleIds.size > 0) {
      await prisma.bundle.updateMany({
        where: {
          id: { notIn: Array.from(syncedBundleIds) },
          isActive: true,
        },
        data: { isActive: false },
      });
    }

    // 2. Run Global Cleanup once after sync
    const allBundles = await prisma.bundle.findMany({
      select: { id: true, network: true, size: true, supplierProductId: true }
    });

    const seen = new Set<string>();
    const potentialDuplicates: { network: string, size: string }[] = [];

    for (const b of allBundles) {
      const key = `${b.network.trim().toUpperCase()}_${b.size.trim().toUpperCase()}`;
      if (seen.has(key)) {
        potentialDuplicates.push({ network: b.network, size: b.size });
      }
      seen.add(key);
    }

    for (const dup of potentialDuplicates) {
      const normalizedNetwork = dup.network.trim().toUpperCase();
      const normalizedSize = dup.size.trim().toUpperCase();

      const mainBundle = await prisma.bundle.findFirst({
        where: {
          network: { equals: normalizedNetwork, mode: 'insensitive' },
          size: { equals: normalizedSize, mode: 'insensitive' },
          supplierProductId: { not: null }
        }
      });

      if (mainBundle) {
        const orphans = await prisma.bundle.findMany({
          where: {
            id: { not: mainBundle.id },
            network: { equals: normalizedNetwork, mode: 'insensitive' },
            size: { equals: normalizedSize, mode: 'insensitive' }
          },
          select: { id: true }
        });

        if (orphans.length > 0) {
          const orphanIds = orphans.map(o => o.id);
          // 2.1 Migrate Orders to main bundle
          await prisma.order.updateMany({
            where: { bundleId: { in: orphanIds } },
            data: { bundleId: mainBundle.id }
          });

          // 2.2 Migrate Agent Custom Prices
          for (const orphanId of orphanIds) {
             const orphanPrices = await prisma.agentBundlePrice.findMany({
                 where: { bundleId: orphanId }
             });

             for (const op of orphanPrices) {
                 // Try to move to mainBundle if mainBundle doesn't already have a price for this agent
                 const hasMainPrice = await prisma.agentBundlePrice.findFirst({
                     where: { agentId: op.agentId, bundleId: mainBundle.id }
                 });

                 if (!hasMainPrice) {
                     await prisma.agentBundlePrice.update({
                         where: { id: op.id },
                         data: { bundleId: mainBundle.id }
                     });
                 }
             }
          }
          
          // 2.3 Finally delete orphans
          await prisma.bundle.deleteMany({
            where: { id: { in: orphanIds } }
          });
        }
      }
    }

    revalidatePath("/admin/pricing");
    revalidatePath("/");
    return { success: true, count: updatedCount };

  } catch (error) {
    console.error("Sync error:", error);
    return { success: false, error: "Internal error while syncing products." };
  }
}
