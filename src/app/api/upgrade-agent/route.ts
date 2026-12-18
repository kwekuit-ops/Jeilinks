import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { resolveAgentUpgradeFee, isAmountSufficient } from "@/lib/pricing";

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

    // 1. Verify Paystack Payment
    // C3 FIX: Read from DB setting first (same as orders route), then env fallback.
    // This ensures Paystack key rotations via the Admin Settings UI take effect immediately.
    const paystackSetting = await prisma.systemSetting.findUnique({ where: { key: "PAYSTACK_SECRET_KEY" } });
    const paystackSecret = paystackSetting?.value || process.env.PAYSTACK_SECRET_KEY;

    if (!paystackSecret) {
      console.error("upgrade-agent: PAYSTACK_SECRET_KEY not configured");
      return NextResponse.json({ message: "Payment configuration error" }, { status: 500 });
    }

    const verifyRes = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, {
      headers: {
        Authorization: `Bearer ${paystackSecret}`,
      },
    });

    const verifyData = await verifyRes.json();

    // HIGH-5: Verify amount and currency against the real subscription price from settings
    const { expectedPesewas } = await resolveAgentUpgradeFee();
    const currency = typeof verifyData?.data?.currency === "string" ? verifyData.data.currency.toUpperCase() : "GHS";
    const paidPesewas = Number(verifyData?.data?.amount || 0);

    if (
      !verifyRes.ok ||
      verifyData?.data?.status !== "success" ||
      currency !== "GHS" ||
      !isAmountSufficient(paidPesewas, expectedPesewas)
    ) {
      return NextResponse.json({ message: "Payment verification failed" }, { status: 400 });
    }

    // 2. Check if reference already used (either as a wallet tx or as an order paymentRef)
    const [existingTx, existingOrder] = await Promise.all([
      prisma.walletTransaction.findUnique({ where: { reference: reference.trim() } }),
      prisma.order.findUnique({ where: { paymentRef: reference.trim() } }),
    ]);

    if (existingTx || existingOrder) {
      return NextResponse.json({ message: "Payment already processed" }, { status: 400 });
    }

    // 3. Update User Role
    const userId = (session.user as any).id;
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
                amount: verifyData.data.amount / 100,
                type: "CREDIT",
                reference: reference,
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
                amount: verifyData.data.amount / 100,
                type: "CREDIT",
                reference: reference,
                description: "Agent Upgrade Fee"
            }
        });

        return u;
    });

    return NextResponse.json({ message: "Success", user }, { status: 200 });
  } catch (error) {
    console.error("Upgrade error:", error);
    return NextResponse.json({ message: "Internal server error" }, { status: 500 });
  }
}
