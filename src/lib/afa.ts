import prisma from "@/lib/prisma";
import { JustBuyGHProvider } from "@/lib/suppliers/justbuygh";

export interface AfaConfig {
  enabled: boolean;
  userPrice: number;
  agentPrice: number;
  supplierCost: number;
}

export interface AfaRegistrationInput {
  fullName: string;
  phoneNumber: string;
  idNumber: string;
  dateOfBirth: string;
  town: string;
  occupation: string;
  region: string;
  cropProduce: string;
}

const GH_PHONE_REGEX = /^(02|05)\d{8}$/;
const DOB_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export function validateAfaInput(raw: Record<string, any>): { data: AfaRegistrationInput } | { error: string } {
  const fullName = typeof raw.fullName === "string" ? raw.fullName.trim() : "";
  const phoneDigits = typeof raw.phoneNumber === "string" ? raw.phoneNumber.replace(/\D/g, "") : "";
  const phoneNumber = phoneDigits.startsWith("233") ? "0" + phoneDigits.substring(3) : phoneDigits;
  const idNumber = typeof raw.idNumber === "string" ? raw.idNumber.trim() : "";
  const dateOfBirth = typeof raw.dateOfBirth === "string" ? raw.dateOfBirth.trim() : "";
  const town = typeof raw.town === "string" ? raw.town.trim() : "";
  const occupation = typeof raw.occupation === "string" ? raw.occupation.trim() : "";
  const region = typeof raw.region === "string" ? raw.region.trim() : "";
  const cropProduce = typeof raw.cropProduce === "string" ? raw.cropProduce.trim() : "";

  if (fullName.length < 3) return { error: "Full name is required (at least 3 characters)." };
  if (!GH_PHONE_REGEX.test(phoneNumber)) return { error: "Enter a valid 10-digit Ghanaian phone number (e.g. 0241234567)." };
  if (idNumber.length < 5) return { error: "Valid Ghana Card / ID number is required." };
  if (!DOB_REGEX.test(dateOfBirth)) return { error: "Date of birth must be in YYYY-MM-DD format." };
  if (!town) return { error: "Town / City is required." };
  if (!occupation) return { error: "Occupation is required." };
  if (!region) return { error: "Region is required." };
  if (!cropProduce) return { error: "Crop produce is required." };

  return {
    data: {
      fullName,
      phoneNumber,
      idNumber,
      dateOfBirth,
      town,
      occupation,
      region,
      cropProduce,
    },
  };
}

export async function getAfaConfig(): Promise<AfaConfig> {
  const settings = await prisma.systemSetting.findMany({
    where: {
      key: {
        in: ["AFA_ENABLED", "AFA_USER_PRICE", "AFA_AGENT_PRICE", "AFA_SUPPLIER_COST"],
      },
    },
  });

  const map: Record<string, string> = {};
  for (const s of settings) map[s.key] = s.value;

  const parsePositive = (val: string | undefined, fallback: number) => {
    const n = Number(val);
    return Number.isFinite(n) && n > 0 ? Number(n.toFixed(2)) : fallback;
  };

  return {
    enabled: map["AFA_ENABLED"] !== "false",
    userPrice: parsePositive(map["AFA_USER_PRICE"], 15),
    agentPrice: parsePositive(map["AFA_AGENT_PRICE"], 12),
    supplierCost: parsePositive(map["AFA_SUPPLIER_COST"], 9.5),
  };
}

export async function resolveAfaPrice(params: {
  userId?: string | null;
  requireEmailMatch?: string | null;
}): Promise<
  | {
      config: AfaConfig;
      expectedAmount: number;
      expectedPesewas: number;
      liveRole: string;
      verifiedUserId: string | null;
    }
  | { error: string; status: number }
> {
  const config = await getAfaConfig();
  if (!config.enabled) {
    return { error: "AFA Registration is currently disabled.", status: 400 };
  }

  let liveRole = "USER";
  let verifiedUserId: string | null = null;

  if (params.userId) {
    const dbUser = await prisma.user.findUnique({
      where: { id: params.userId },
      select: { id: true, email: true, role: true, agentExpiry: true },
    });

    if (dbUser) {
      const emailMatches =
        !params.requireEmailMatch ||
        (typeof dbUser.email === "string" &&
          dbUser.email.trim().toLowerCase() === params.requireEmailMatch.trim().toLowerCase());

      if (emailMatches) {
        verifiedUserId = dbUser.id;
        if (dbUser.role === "AGENT" && dbUser.agentExpiry && new Date() > new Date(dbUser.agentExpiry)) {
          await prisma.user.update({ where: { id: dbUser.id }, data: { role: "USER" } });
          liveRole = "USER";
        } else {
          liveRole = dbUser.role;
        }
      }
    }
  }

  const isAgent = liveRole === "AGENT" || liveRole === "ADMIN";
  const expectedAmount = isAgent ? config.agentPrice : config.userPrice;
  const expectedPesewas = Math.round(expectedAmount * 100);

  return {
    config,
    expectedAmount,
    expectedPesewas,
    liveRole,
    verifiedUserId,
  };
}

export async function getJustBuyProvider(): Promise<JustBuyGHProvider> {
  const settingsList = await prisma.systemSetting.findMany({
    where: {
      key: { in: ["JUSTBUYGH_API_KEY", "JUSTBUYGH_API_BASE", "JUSTBUYGH_MTN_TIER"] },
    },
  });
  const settings: Record<string, string> = {};
  settingsList.forEach((s) => (settings[s.key] = s.value));

  const apiKey = settings["JUSTBUYGH_API_KEY"] || process.env.JUSTBUYGH_API_KEY || "";
  const apiBase =
    settings["JUSTBUYGH_API_BASE"] ||
    process.env.JUSTBUYGH_API_BASE ||
    "https://api.dataplug.store/functions/v1";
  const mtnTier =
    (settings["JUSTBUYGH_MTN_TIER"] || process.env.JUSTBUYGH_MTN_TIER) === "mtn_express"
      ? "mtn_express"
      : "mtn";

  return new JustBuyGHProvider(apiKey, apiBase, mtnTier);
}

export async function refundAfaWalletIfNeeded(afaId: string, reason: string) {
  const refundRef = `AFA-REFUND-${afaId}`;
  await prisma.$transaction(async (tx) => {
    const existingRefund = await tx.walletTransaction.findUnique({
      where: { reference: refundRef },
      select: { id: true },
    });
    if (existingRefund) return;

    const reg = await tx.afaRegistration.findUnique({
      where: { id: afaId },
      select: { id: true, userId: true, paymentMethod: true, amount: true, phoneNumber: true },
    });
    if (!reg || reg.paymentMethod !== "WALLET" || !reg.userId) return;

    await tx.user.update({
      where: { id: reg.userId },
      data: { balance: { increment: reg.amount } },
    });

    await tx.walletTransaction.create({
      data: {
        userId: reg.userId,
        amount: reg.amount,
        type: "CREDIT",
        reference: refundRef,
        description: `Refund: AFA Registration (${reg.phoneNumber}) - ${reason}`,
      },
    });
  });
}

export async function submitAfaToSupplier(afaId: string, origin?: string) {
  const reg = await prisma.afaRegistration.findUnique({ where: { id: afaId } });
  if (!reg) return { success: false, error: "AFA registration record not found." };

  const provider = await getJustBuyProvider();
  const siteBase =
    origin ||
    process.env.NEXTAUTH_URL ||
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "");
  const callbackUrl = siteBase ? `${siteBase.replace(/\/$/, "")}/api/webhooks/afa` : undefined;

  const res = await provider.registerAfa({
    fullName: reg.fullName,
    phoneNumber: reg.phoneNumber,
    idNumber: reg.idNumber,
    dateOfBirth: reg.dateOfBirth,
    town: reg.town,
    occupation: reg.occupation,
    region: reg.region,
    cropProduce: reg.cropProduce,
    callbackUrl,
  });

  if (res.success) {
    const mappedStatus =
      res.status === "completed"
        ? "COMPLETED"
        : res.status === "failed"
        ? "FAILED"
        : "PROCESSING";

    const updated = await prisma.afaRegistration.update({
      where: { id: reg.id },
      data: {
        status: mappedStatus,
        supplierRegId: res.registrationId || null,
        supplierStatus: res.status || "processing",
        supplierCost: res.amountPaid ?? reg.supplierCost,
        failureReason: mappedStatus === "FAILED" ? "Supplier returned failed status" : null,
      },
    });

    if (mappedStatus === "FAILED") {
      await refundAfaWalletIfNeeded(reg.id, "Supplier registration failed");
    }

    return { success: true, registration: updated };
  }

  const errorMessage = res.error || "AFA registration failed at supplier";
  const failed = await prisma.afaRegistration.update({
    where: { id: reg.id },
    data: {
      status: "FAILED",
      failureReason: errorMessage,
    },
  });

  await refundAfaWalletIfNeeded(reg.id, errorMessage);

  return { success: false, error: errorMessage, registration: failed };
}
