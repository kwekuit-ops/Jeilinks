import { BrooksDataProvider } from "./brooksdata";
import { SupplierProvider } from "./types";
import prisma from "../prisma";

export const SUPPLIER_TYPE = "BROOKSDATA" as const;

export async function getActiveSupplier(): Promise<SupplierProvider> {
  // Fetch all system settings from DB
  const settingsList = await prisma.systemSetting.findMany();
  const settings: Record<string, string> = {};
  settingsList.forEach(s => settings[s.key] = s.value);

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
