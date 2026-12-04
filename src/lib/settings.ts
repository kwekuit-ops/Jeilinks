import prisma from "@/lib/prisma";
import { unstable_noStore } from "next/cache";

export async function getSystemSettings() {
  unstable_noStore();
  try {
    const settings = await prisma.systemSetting.findMany();
    const map: Record<string, string> = {};
    settings.forEach(s => map[s.key] = s.value);
    return map;
  } catch (error) {
    console.error("Database connection error in getSystemSettings:", error);
    return {};
  }
}
