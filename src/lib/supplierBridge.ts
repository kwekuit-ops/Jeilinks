import { BrooksDataProvider } from "./suppliers/brooksdata";
import { SupplierProvider } from "./suppliers/types";
import prisma from "@/lib/prisma";

const ACTIVE_SUPPLIER_TYPE = "BROOKSDATA";

/**
 * Returns the BrooksData supplier instance and product ID for a given bundle.
 * Looks up the BROOKSDATA SupplierMapping first, then falls back to bundle.supplierProductId.
 */
export async function getSupplierForBundle(bundleId: string): Promise<{
  supplier: SupplierProvider;
  supplierProductId: string;
  supplierType: string;
}> {
  const [settingsList, mapping] = await Promise.all([
    prisma.systemSetting.findMany(),
    prisma.supplierMapping.findFirst({
      where: {
        bundleId,
        supplierType: ACTIVE_SUPPLIER_TYPE,
      },
    }),
  ]);

  const settings: Record<string, string> = {};
  settingsList.forEach(s => settings[s.key] = s.value);

  const supplier = buildSupplier(ACTIVE_SUPPLIER_TYPE, settings);

  if (mapping) {
    return {
      supplier,
      supplierProductId: mapping.supplierProductId,
      supplierType: ACTIVE_SUPPLIER_TYPE,
    };
  }

  // Fallback: use the bundle's own supplierProductId
  const bundle = await prisma.bundle.findUnique({
    where: { id: bundleId },
    select: { supplierProductId: true },
  });

  return {
    supplier,
    supplierProductId: bundle?.supplierProductId || "",
    supplierType: ACTIVE_SUPPLIER_TYPE,
  };
}

/**
 * Instantiates the BrooksData supplier provider.
 * Reads API credentials from settings (DB-first, then env fallback).
 */
export function buildSupplier(_type?: string, settings: Record<string, string> = {}): SupplierProvider {
  const apiKey =
    settings["BROOKSDATA_API_KEY"] ||
    settings["SUPPLIER_API_KEY"] ||
    process.env.BROOKSDATA_API_KEY ||
    process.env.SUPPLIER_API_KEY ||
    "";
  const apiBase =
    settings["BROOKSDATA_API_BASE"] ||
    settings["SUPPLIER_API_BASE"] ||
    process.env.BROOKSDATA_API_BASE ||
    process.env.SUPPLIER_API_BASE ||
    "";

  return new BrooksDataProvider(apiKey, apiBase);
}

/**
 * Place an order on BrooksData for a given bundle.
 * This is the main entry point used by the orders and webhook routes.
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
 * Track an order on BrooksData.
 */
export async function trackOrderOnSupplier(
  supplierOrderId: string,
  _supplierType?: string
): Promise<any> {
  try {
    const settingsList = await prisma.systemSetting.findMany();
    const settings: Record<string, string> = {};
    settingsList.forEach(s => settings[s.key] = s.value);

    const supplier = buildSupplier(ACTIVE_SUPPLIER_TYPE, settings);
    return await supplier.trackOrder(supplierOrderId);
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}
