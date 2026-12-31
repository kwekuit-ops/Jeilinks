import crypto from "crypto";
import prisma from "@/lib/prisma";

export interface ResolvedBundlePrice {
  bundle: {
    id: string;
    network: string;
    size: string;
    userPrice: any;
    agentPrice: any;
    supplierProductId: string | null;
    isActive: boolean;
  };
  expectedAmount: number;
  expectedPesewas: number;
  liveRole: string;
  verifiedUserId: string | null;
  verifiedAgentId: string | null;
}

/**
 * Authoritative server-side bundle price calculation.
 * Never trust client-supplied prices, unverified metadata roles, or unverified agentIds.
 *
 * When called from a webhook (no authenticated session cookie), pass
 * `requireEmailMatch` so that a guest cannot spoof an AGENT/ADMIN userId
 * in payment metadata to obtain wholesale pricing.
 */
export async function resolveBundlePrice(params: {
  bundleId: string;
  userId?: string | null;
  agentId?: string | null;
  requireEmailMatch?: string | null;
}): Promise<ResolvedBundlePrice | { error: string; status: number }> {
  const { bundleId, userId, agentId, requireEmailMatch } = params;
  const cleanAgentId = typeof agentId === "string" && agentId.trim() ? agentId.trim() : null;

  const [bundle, dbUser, dbAgent, customAgentPrice] = await Promise.all([
    prisma.bundle.findUnique({ where: { id: bundleId } }),
    userId
      ? prisma.user.findUnique({
          where: { id: userId },
          select: { id: true, email: true, role: true, agentExpiry: true },
        })
      : Promise.resolve(null),
    cleanAgentId
      ? prisma.user.findUnique({
          where: { id: cleanAgentId },
          select: { id: true, role: true, agentExpiry: true },
        })
      : Promise.resolve(null),
    cleanAgentId
      ? prisma.agentBundlePrice.findUnique({
          where: { agentId_bundleId: { agentId: cleanAgentId, bundleId } },
          select: { customPrice: true },
        })
      : Promise.resolve(null),
  ]);

  if (!bundle) {
    return { error: "Bundle not found", status: 404 };
  }

  if (!bundle.isActive) {
    return { error: "This bundle is currently unavailable", status: 400 };
  }

  const userPrice = Number(bundle.userPrice);
  const agentPrice = Number(bundle.agentPrice);

  if (!Number.isFinite(userPrice) || userPrice <= 0 || !Number.isFinite(agentPrice) || agentPrice <= 0) {
    return { error: "Bundle pricing is misconfigured", status: 400 };
  }

  let liveRole = "USER";
  let verifiedUserId: string | null = null;

  if (dbUser) {
    const emailMatches =
      !requireEmailMatch ||
      (typeof dbUser.email === "string" &&
        dbUser.email.trim().toLowerCase() === requireEmailMatch.trim().toLowerCase());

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

  // Verify the store agent actually exists and holds an active AGENT or ADMIN role.
  // Prevents regular users or expired agents from passing their own ID as `agentId`
  // to collect commissions without an active agent subscription.
  let verifiedAgentId: string | null = null;
  if (dbAgent) {
    if (dbAgent.role === "ADMIN") {
      verifiedAgentId = dbAgent.id;
    } else if (dbAgent.role === "AGENT") {
      if (dbAgent.agentExpiry && new Date() > new Date(dbAgent.agentExpiry)) {
        if (dbAgent.id !== verifiedUserId) {
          await prisma.user.update({ where: { id: dbAgent.id }, data: { role: "USER" } });
        }
        verifiedAgentId = null;
      } else {
        verifiedAgentId = dbAgent.id;
      }
    }
  }

  const isOnAgentStore = Boolean(verifiedAgentId && verifiedAgentId !== verifiedUserId);
  const isStorePurchase = Boolean(verifiedAgentId);

  let expectedAmount: number;
  if (isOnAgentStore) {
    // Always floor agent custom store prices at the current wholesale agentPrice
    // so stale custom prices after a price increase can never sell below cost.
    const rawStoreBase = customAgentPrice ? Number(customAgentPrice.customPrice) : userPrice;
    const storeBase = Number.isFinite(rawStoreBase) ? Math.max(rawStoreBase, agentPrice) : userPrice;
    expectedAmount = Number((storeBase + 0.1).toFixed(2));
  } else if (liveRole === "AGENT" || liveRole === "ADMIN") {
    expectedAmount = isStorePurchase
      ? Number((agentPrice + 0.1).toFixed(2))
      : Number(agentPrice.toFixed(2));
  } else {
    expectedAmount = Number(userPrice.toFixed(2));
  }

  return {
    bundle,
    expectedAmount,
    expectedPesewas: Math.round(expectedAmount * 100),
    liveRole,
    verifiedUserId,
    verifiedAgentId,
  };
}

/**
 * Authoritative agent subscription / upgrade fee from SystemSetting.
 */
export async function resolveAgentUpgradeFee(): Promise<{
  fee: number;
  expectedPesewas: number;
}> {
  const setting = await prisma.systemSetting.findUnique({
    where: { key: "AGENT_UPGRADE_FEE" },
  });
  if (setting?.value === undefined || setting?.value === null || setting.value.trim() === "") {
    return { fee: 0, expectedPesewas: 0 };
  }
  const parsed = Number(setting.value);
  const fee = Number.isFinite(parsed) && parsed >= 0 ? Number(parsed.toFixed(2)) : 0;
  return {
    fee,
    expectedPesewas: Math.round(fee * 100),
  };
}

/**
 * Verifies paid amount in pesewas against expected amount in pesewas.
 * Allows at most 1 pesewa tolerance for floating-point rounding.
 */
export function isAmountSufficient(paidPesewas: number, expectedPesewas: number): boolean {
  return (
    Number.isFinite(paidPesewas) &&
    Number.isFinite(expectedPesewas) &&
    expectedPesewas > 0 &&
    paidPesewas >= expectedPesewas - 1
  );
}

/**
 * Constant-time HMAC hex signature check for payment webhooks.
 */
export function verifyHmacSignature(
  payload: string,
  signature: string | null | undefined,
  secret: string,
  algorithm: "sha512" | "sha256" = "sha512"
): boolean {
  if (!signature || !secret) return false;
  const expected = crypto.createHmac(algorithm, secret).update(payload).digest("hex");
  const actualBuf = Buffer.from(signature.trim().toLowerCase(), "utf8");
  const expectedBuf = Buffer.from(expected.toLowerCase(), "utf8");
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

/**
 * Constant-time equality comparison for shared webhook secrets.
 */
export function safeSecretEqual(provided: string | null | undefined, expected: string | null | undefined): boolean {
  if (!provided || !expected) return false;
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export interface CheckoutSignatureFields {
  reference: string;
  type: string;
  bundleId?: string | null;
  phone?: string | null;
  agentId?: string | null;
  userId?: string | null;
}

function buildCheckoutSignaturePayload(fields: CheckoutSignatureFields): string {
  return [
    fields.reference.trim(),
    fields.type.trim(),
    fields.bundleId ? fields.bundleId.trim() : "",
    fields.phone ? fields.phone.replace(/\D/g, "") : "",
    fields.agentId ? fields.agentId.trim() : "",
    fields.userId ? fields.userId.trim() : "",
  ].join("|");
}

/**
 * Signs server-generated checkout metadata so forged client-side gateway checkouts
 * (even if a public key leaks) cannot spoof userId/agentId or tamper with metadata.
 */
export function signCheckoutMetadata(secret: string, fields: CheckoutSignatureFields): string {
  const payload = buildCheckoutSignaturePayload(fields);
  return crypto.createHmac("sha256", secret).update(payload).digest("hex");
}

/**
 * Verifies the checkout metadata HMAC signature in constant time.
 */
export function verifyCheckoutMetadataSignature(
  secret: string,
  signature: unknown,
  fields: CheckoutSignatureFields
): boolean {
  if (typeof signature !== "string" || !signature.trim() || !secret) return false;
  const payload = buildCheckoutSignaturePayload(fields);
  return verifyHmacSignature(payload, signature, secret, "sha256");
}

/**
 * Validates payment callback redirect URLs to prevent open redirects to untrusted origins.
 */
export function sanitizeRedirectUrl(rawUrl: unknown, requestOrigin?: string): string {
  const defaultUrl = process.env.NEXT_PUBLIC_APP_URL || "https://jeilinks.site";
  if (typeof rawUrl !== "string" || !rawUrl.trim()) return defaultUrl;

  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return defaultUrl;
    }

    const allowedOrigins = new Set<string>([
      "https://jeilinks.site",
      "https://www.jeilinks.site",
    ]);

    for (const envUrl of [process.env.NEXT_PUBLIC_APP_URL, process.env.NEXTAUTH_URL, requestOrigin]) {
      if (envUrl) {
        try {
          allowedOrigins.add(new URL(envUrl).origin);
        } catch {
          // ignore malformed env URL
        }
      }
    }

    if (allowedOrigins.has(parsed.origin)) {
      return parsed.toString();
    }
  } catch {
    // malformed URL
  }

  return defaultUrl;
}
