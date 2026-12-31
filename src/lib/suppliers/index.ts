import { BrooksDataProvider } from "./brooksdata";
import { JustBuyGHProvider, JustBuyMtnTier } from "./justbuygh";
import { SupplierProvider } from "./types";
import prisma from "../prisma";

export type SupplierType = "JUSTBUYGH" | "BROOKSDATA";

export const DEFAULT_SUPPLIER_TYPE: SupplierType = "JUSTBUYGH";

export function resolveSupplierType(raw?: string | null): SupplierType {
  const normalized = (raw || "").trim().toUpperCase();
  if (normalized === "BROOKSDATA") return "BROOKSDATA";
  if (normalized === "JUSTBUYGH") return "JUSTBUYGH";
  return DEFAULT_SUPPLIER_TYPE;
}

export function createSupplierProvider(
  type: SupplierType,
  settings: Record<string, string> = {}
): SupplierProvider {
  if (type === "BROOKSDATA") {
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

  const apiKey =
    settings["JUSTBUYGH_API_KEY"] ||
    process.env.JUSTBUYGH_API_KEY ||
    "";
  const apiBase =
    settings["JUSTBUYGH_API_BASE"] ||
    process.env.JUSTBUYGH_API_BASE ||
    "https://api.dataplug.store/functions/v1";
  const mtnTier: JustBuyMtnTier =
    (settings["JUSTBUYGH_MTN_TIER"] || process.env.JUSTBUYGH_MTN_TIER) === "mtn_express"
      ? "mtn_express"
      : "mtn";

  return new JustBuyGHProvider(apiKey, apiBase, mtnTier);
}

export async function getActiveSupplierType(
  existingSettings?: Record<string, string>
): Promise<SupplierType> {
  if (existingSettings) {
    return resolveSupplierType(existingSettings["SUPPLIER_TYPE"] || process.env.SUPPLIER_TYPE);
  }
  const setting = await prisma.systemSetting.findUnique({
    where: { key: "SUPPLIER_TYPE" },
  });
  return resolveSupplierType(setting?.value || process.env.SUPPLIER_TYPE);
}

export async function getActiveSupplier(): Promise<SupplierProvider> {
  const settingsList = await prisma.systemSetting.findMany();
  const settings: Record<string, string> = {};
  settingsList.forEach((s) => (settings[s.key] = s.value));

  const activeType = resolveSupplierType(settings["SUPPLIER_TYPE"] || process.env.SUPPLIER_TYPE);
  return createSupplierProvider(activeType, settings);
}
