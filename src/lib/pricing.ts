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
}

/**
 * Authoritative server-side bundle price calculation.
 * Never trust client-supplied prices or unverified metadata roles.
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

  const [bundle, dbUser, customAgentPrice] = await Promise.all([
    prisma.bundle.findUnique({ where: { id: bundleId } }),
    userId
      ? prisma.user.findUnique({
          where: { id: userId },
          select: { id: true, email: true, role: true, agentExpiry: true },
        })
      : Promise.resolve(null),
    agentId
      ? prisma.agentBundlePrice.findUnique({
          where: { agentId_bundleId: { agentId, bundleId } },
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

  const isOnAgentStore = Boolean(agentId && agentId !== verifiedUserId);
  const isStorePurchase = Boolean(agentId);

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
  const parsed = Number(setting?.value);
  const fee = Number.isFinite(parsed) && parsed > 0 ? Number(parsed.toFixed(2)) : 10;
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
