import { JustBuyGHProvider } from "./suppliers/justbuygh";
import {
  createSupplierProvider,
  resolveSupplierType,
  SupplierType,
} from "./suppliers";
import { SupplierProvider } from "./suppliers/types";
import prisma from "@/lib/prisma";

function deriveJustBuyProductId(
  network: string,
  size: string,
  mtnTier: "mtn" | "mtn_express"
): string {
  const netLower = network.trim().toLowerCase();
  let jbNetwork = "";
  if (netLower.includes("mtn")) jbNetwork = mtnTier;
  else if (netLower.includes("telecel") || netLower.includes("voda")) jbNetwork = "telecel";
  else if (netLower.includes("airtel") || netLower.includes("tigo") || netLower === "at") {
    jbNetwork = "airteltigo";
  }

  if (!jbNetwork) return "";

  const sizeMatch = size.trim().match(/^(\d+(?:\.\d+)?)\s*gb$/i);
  if (!sizeMatch) return "";

  const sizeNum = Number(sizeMatch[1]);
  if (!Number.isFinite(sizeNum) || sizeNum <= 0) return "";

  return JustBuyGHProvider.encodeProductId(jbNetwork, sizeNum);
}

/**
 * Returns the active supplier instance and product ID for a given bundle.
 * Looks up the active supplier's SupplierMapping first, then falls back safely.
 */
export async function getSupplierForBundle(bundleId: string): Promise<{
  supplier: SupplierProvider;
  supplierProductId: string;
  supplierType: SupplierType;
}> {
  const settingsList = await prisma.systemSetting.findMany();
  const settings: Record<string, string> = {};
  settingsList.forEach((s) => (settings[s.key] = s.value));

  const activeType = resolveSupplierType(
    settings["SUPPLIER_TYPE"] || process.env.SUPPLIER_TYPE
  );

  const [mapping, bundle] = await Promise.all([
    prisma.supplierMapping.findFirst({
      where: {
        bundleId,
        supplierType: activeType,
      },
    }),
    prisma.bundle.findUnique({
      where: { id: bundleId },
      select: { network: true, size: true, supplierProductId: true },
    }),
  ]);

  const supplier = buildSupplier(activeType, settings);

  if (mapping?.supplierProductId) {
    return {
      supplier,
      supplierProductId: mapping.supplierProductId,
      supplierType: activeType,
    };
  }

  // Fallback for JustBuyGH: use bundle.supplierProductId if it's already a valid JustBuyGH ID,
  // otherwise derive deterministically from bundle.network + bundle.size (e.g. "mtn|1").
  if (activeType === "JUSTBUYGH" && bundle) {
    if (bundle.supplierProductId && JustBuyGHProvider.parseProductId(bundle.supplierProductId)) {
      return {
        supplier,
        supplierProductId: bundle.supplierProductId,
        supplierType: activeType,
      };
    }

    const mtnTier =
      (settings["JUSTBUYGH_MTN_TIER"] || process.env.JUSTBUYGH_MTN_TIER) === "mtn_express"
        ? "mtn_express"
        : "mtn";
    const derived = deriveJustBuyProductId(bundle.network, bundle.size, mtnTier);
    if (derived) {
      return {
        supplier,
        supplierProductId: derived,
        supplierType: activeType,
      };
    }
  }

  return {
    supplier,
    supplierProductId: bundle?.supplierProductId || "",
    supplierType: activeType,
  };
}

/**
 * Instantiates the requested supplier provider (defaults to active / JUSTBUYGH).
 * Reads API credentials from settings (DB-first, then env fallback).
 */
export function buildSupplier(
  type?: string,
  settings: Record<string, string> = {}
): SupplierProvider {
  const resolvedType = resolveSupplierType(
    type || settings["SUPPLIER_TYPE"] || process.env.SUPPLIER_TYPE
  );
  return createSupplierProvider(resolvedType, settings);
}

/**
 * Place an order on the active supplier for a given bundle.
 */
export async function placeOrderOnSupplier(order: {
  bundleId: string;
  supplierProductId?: number | string;
  phone: string;
  reference: string;
}) {
  try {
    const { supplier, supplierProductId } = await getSupplierForBundle(order.bundleId);

    const productId = order.supplierProductId || supplierProductId;
    if (!productId) {
      return { success: false, error: "No supplier product ID configured for this bundle" };
    }

    const result = await supplier.placeOrder(productId, order.phone, order.reference);
    return result;
  } catch (err: any) {
    console.error("placeOrderOnSupplier error:", err);
    return { success: false, error: err.message || "Unknown supplier error" };
  }
}

/**
 * Track an order on its originating supplier (supports both JUSTBUYGH and BROOKSDATA).
 */
export async function trackOrderOnSupplier(
  supplierOrderId: string,
  supplierType?: string | null
): Promise<any> {
  try {
    const settingsList = await prisma.systemSetting.findMany();
    const settings: Record<string, string> = {};
    settingsList.forEach((s) => (settings[s.key] = s.value));

    const resolvedType = resolveSupplierType(
      supplierType || settings["SUPPLIER_TYPE"] || process.env.SUPPLIER_TYPE
    );
    const supplier = buildSupplier(resolvedType, settings);
    return await supplier.trackOrder(supplierOrderId);
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}
