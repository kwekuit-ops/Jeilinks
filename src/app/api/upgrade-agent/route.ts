import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { resolveAgentUpgradeFee, isAmountSufficient, verifyCheckoutMetadataSignature } from "@/lib/pricing";

export async function POST(req: Request) {
  const session = await getServerSession(authOptions);

  if (!session) {
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  }

  try {
    const { reference } = await req.json();

    if (typeof reference !== "string" || !reference.trim()) {
      return NextResponse.json({ message: "Payment reference is required" }, { status: 400 });
    }

    const trimmedRef = reference.trim();
    const userId = (session.user as any).id as string;

    // 1. Verify Paystack Payment
    // C3 FIX: Read from DB setting first (same as orders route), then env fallback.
    // This ensures Paystack key rotations via the Admin Settings UI take effect immediately.
    const paystackSetting = await prisma.systemSetting.findUnique({ where: { key: "PAYSTACK_SECRET_KEY" } });
    const paystackSecret = paystackSetting?.value || process.env.PAYSTACK_SECRET_KEY;

    if (!paystackSecret) {
      console.error("upgrade-agent: PAYSTACK_SECRET_KEY not configured");
      return NextResponse.json({ message: "Payment configuration error" }, { status: 500 });
    }

    const verifyRes = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(trimmedRef)}`, {
      headers: {
        Authorization: `Bearer ${paystackSecret}`,
      },
    });

    const verifyData = await verifyRes.json().catch(() => null);

    // Verify payment status, currency, amount, AND that metadata binds this ref to an UPGRADE for this user
    const { expectedPesewas } = await resolveAgentUpgradeFee();
    const currency = typeof verifyData?.data?.currency === "string" ? verifyData.data.currency.toUpperCase() : "GHS";
    const paidPesewas = Number(verifyData?.data?.amount || 0);
    const meta = verifyData?.data?.metadata || {};

    if (
      !verifyRes.ok ||
      !verifyData?.status ||
      verifyData?.data?.status !== "success" ||
      currency !== "GHS" ||
      !isAmountSufficient(paidPesewas, expectedPesewas)
    ) {
      return NextResponse.json({ message: "Payment verification failed" }, { status: 400 });
    }

    if (meta.type !== "UPGRADE" || meta.userId !== userId) {
      console.error(
        `🚨 [SECURITY] upgrade-agent rejected mismatched metadata! ref=${trimmedRef}, sessionUserId=${userId}, metaType=${meta.type}, metaUserId=${meta.userId}`
      );
      return NextResponse.json({ message: "This payment reference is not valid for your agent upgrade." }, { status: 400 });
    }

    if (
      typeof meta.sig === "string" &&
      meta.sig.trim().length > 0 &&
      !verifyCheckoutMetadataSignature(paystackSecret, meta.sig, {
        reference: trimmedRef,
        type: "UPGRADE",
        userId,
      })
    ) {
      console.error(`🚨 [SECURITY] upgrade-agent rejected tampered metadata signature! ref=${trimmedRef}`);
      return NextResponse.json({ message: "Invalid payment metadata signature." }, { status: 400 });
    }

    // 2. Check if reference already used (either as a wallet tx or as an order paymentRef)
    const [existingTx, existingOrder] = await Promise.all([
      prisma.walletTransaction.findUnique({ where: { reference: trimmedRef } }),
      prisma.order.findUnique({ where: { paymentRef: trimmedRef } }),
    ]);

    if (existingTx || existingOrder) {
      return NextResponse.json({ message: "Payment already processed" }, { status: 400 });
    }

    // 3. Update User Role
    const existingUser = await prisma.user.findUnique({ where: { id: userId } });

    // Compute new expiry (stack on top of existing if not yet expired)
    let newExpiry = new Date();
    if (existingUser?.agentExpiry && new Date(existingUser.agentExpiry) > new Date()) {
      newExpiry = new Date(existingUser.agentExpiry);
    }
    newExpiry.setDate(newExpiry.getDate() + 14);

    if (existingUser?.role === "AGENT" && existingUser.storeSlug) {
        // MED-6: Extend expiry on renewal (was missing before)
        await prisma.$transaction([
          prisma.user.update({
            where: { id: userId },
            data: { agentExpiry: newExpiry }
          }),
          prisma.walletTransaction.create({
            data: {
                userId,
                amount: paidPesewas / 100,
                type: "CREDIT",
                reference: trimmedRef,
                description: "Agent Subscription Renewal"
            }
          })
        ]);
        return NextResponse.json({ message: "Subscription renewed", expiresAt: newExpiry }, { status: 200 });
    }

    const userName = session.user?.name || "agent";
    // L2 FIX: 9000-range suffix significantly reduces slug collision probability.
    const storeSlug = userName.toLowerCase().replace(/[^a-z0-9]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "") + "-" + Math.floor(1000 + Math.random() * 9000);

    const user = await prisma.$transaction(async (tx) => {
        const u = await tx.user.update({
            where: { id: userId },
            data: {
                role: "AGENT",
                storeSlug: storeSlug,
                agentExpiry: newExpiry,
            },
        });

        await tx.walletTransaction.create({
            data: {
                userId,
                amount: paidPesewas / 100,
                type: "CREDIT",
                reference: trimmedRef,
                description: "Agent Upgrade Fee"
            }
        });

        return u;
    });

    return NextResponse.json({ message: "Success", user }, { status: 200 });
  } catch (error: any) {
    if (error?.code === "P2002") {
      return NextResponse.json({ message: "Payment already processed" }, { status: 200 });
    }
    console.error("Upgrade error:", error);
    return NextResponse.json({ message: "Internal server error" }, { status: 500 });
  }
}
