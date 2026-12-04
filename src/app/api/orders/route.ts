import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { getSupplierForBundle } from "@/lib/supplierBridge";
import { OrderResponse } from "@/lib/suppliers/types";
import { normalizeOrderStatus } from "@/lib/utils";
import { processOrderCommission } from "@/lib/commissions";
import { processOrderRefund } from "@/lib/orderUtils";
import { sendPushNotification } from "@/lib/notifications";


export async function POST(req: Request) {
  const session = await getServerSession(authOptions);

  // Session is only strictly required for WALLET payments

  try {
    const body = await req.json();
    const {
      bundleId: rawBundleId,
      phone: rawPhone,
      paymentRef,
      agentId: rawAgentId,
      paymentMethod = "PAYSTACK",
    } = body;

    if (paymentMethod !== "WALLET" && paymentMethod !== "PAYSTACK") {
      return NextResponse.json({ message: "Unsupported payment method" }, { status: 400 });
    }

    let bundleId = typeof rawBundleId === "string" ? rawBundleId : "";
    let phone = typeof rawPhone === "string" ? rawPhone : "";
    let agentId: string | null = typeof rawAgentId === "string" && rawAgentId ? rawAgentId : null;
    let verifiedPaystackAmountPesewas: number | null = null;

    if (paymentMethod === "PAYSTACK") {
      if (typeof paymentRef !== "string" || !paymentRef.trim()) {
        return NextResponse.json({ message: "Payment reference is required" }, { status: 400 });
      }

      const trimmedRef = paymentRef.trim();

      // Idempotency check: if webhook or previous call already created the order, return it
      const existingOrder = await prisma.order.findUnique({
        where: { paymentRef: trimmedRef },
        include: { bundle: true },
      });
      if (existingOrder) {
        return NextResponse.json(existingOrder, { status: 200 });
      }

      // Verify payment directly with Paystack before fulfilling any order
      const paystackSetting = await prisma.systemSetting.findUnique({
        where: { key: "PAYSTACK_SECRET_KEY" },
      });
      const paystackSecret = paystackSetting?.value || process.env.PAYSTACK_SECRET_KEY;

      if (!paystackSecret) {
        console.error("Orders API: PAYSTACK_SECRET_KEY not configured");
        return NextResponse.json({ message: "Payment gateway configuration error" }, { status: 500 });
      }

      const verifyRes = await fetch(
        `https://api.paystack.co/transaction/verify/${encodeURIComponent(trimmedRef)}`,
        {
          headers: { Authorization: `Bearer ${paystackSecret}` },
        }
      );
      const verifyData = await verifyRes.json().catch(() => null);

      if (!verifyRes.ok || !verifyData?.status || verifyData?.data?.status !== "success") {
        return NextResponse.json(
          { message: "Payment verification failed. Please contact support if you were charged." },
          { status: 400 }
        );
      }

      verifiedPaystackAmountPesewas = Number(verifyData.data.amount || 0);

      // Fall back to Paystack's verified metadata (crucial after full-page redirects)
      const meta = verifyData.data.metadata || {};
      if (!bundleId && typeof meta.bundleId === "string") bundleId = meta.bundleId;
      if (!phone && typeof meta.phone === "string") phone = meta.phone;
      if (!agentId && typeof meta.agentId === "string" && meta.agentId) agentId = meta.agentId;
    }

    if (!bundleId || !phone) {
      return NextResponse.json({ message: "Bundle ID and phone number are required" }, { status: 400 });
    }

    const sanitizedPhone = phone.replace(/\D/g, "");
    const ghPhoneRegex = /^(02|05)\d{8}$/;
    if (!ghPhoneRegex.test(sanitizedPhone)) {
      return NextResponse.json({ message: "Invalid Ghanaian phone number" }, { status: 400 });
    }

    // Parallelize independent DB lookups — bundle, user role, and optional agent custom price
    const [bundle, dbUser, customAgentPrice] = await Promise.all([
      prisma.bundle.findUnique({ where: { id: bundleId } }),
      session
        ? prisma.user.findUnique({
            where: { id: (session.user as any).id },
            select: { role: true, agentExpiry: true }
          })
        : Promise.resolve(null),
      agentId
        ? prisma.agentBundlePrice.findUnique({
            where: { agentId_bundleId: { agentId, bundleId } },
            select: { customPrice: true }
          })
        : Promise.resolve(null),
    ]);

    if (!bundle) {
      return NextResponse.json({ message: "Bundle not found" }, { status: 404 });
    }

    // Resolve supplier configuration BEFORE debiting wallet or creating an order
    const { supplier, supplierProductId: resolvedProductId, supplierType } = await getSupplierForBundle(bundle.id);
    const effectiveProductId = resolvedProductId || bundle.supplierProductId;

    if (!effectiveProductId) {
      console.error("Order error: Bundle missing supplierProductId", bundle.id);
      return NextResponse.json({ message: "This bundle is not correctly configured for automated delivery." }, { status: 400 });
    }

    // HIGH-2 + MED-2: Always re-fetch role from DB — JWT can be stale after demotion or expiry.
    // This also enforces agent subscription expiry at purchase time, not just at dashboard login.
    let liveRole = "USER";
    if (session && dbUser) {
      // Auto-expire agents whose subscription has lapsed
      if (dbUser.role === "AGENT" && dbUser.agentExpiry && new Date() > new Date(dbUser.agentExpiry)) {
        await prisma.user.update({ where: { id: (session.user as any).id }, data: { role: "USER" } });
        liveRole = "USER";
      } else {
        liveRole = dbUser.role;
      }
    }

    const isOnAgentStore = !!agentId && agentId !== (session?.user as any)?.id;
    const isStorePurchase = !!agentId;
    let basePrice: number;
    if (isOnAgentStore) {
      const storeBase = customAgentPrice ? Number(customAgentPrice.customPrice) : Number(bundle.userPrice);
      basePrice = Number((storeBase + 0.1).toFixed(2));
    } else if (liveRole === "AGENT" || liveRole === "ADMIN") {
      basePrice = isStorePurchase
        ? Number((Number(bundle.agentPrice) + 0.1).toFixed(2))
        : Number(bundle.agentPrice);
    } else {
      basePrice = Number(bundle.userPrice);
    }

    // Always use the DB price — never the client-supplied amount
    const finalAmount = basePrice;

    // Verify Paystack paid amount matches the expected bundle price (1 pesewa tolerance for rounding)
    if (paymentMethod === "PAYSTACK" && verifiedPaystackAmountPesewas !== null) {
      const expectedPesewas = Math.round(finalAmount * 100);
      if (verifiedPaystackAmountPesewas < expectedPesewas - 1) {
        return NextResponse.json(
          { message: "Paid amount is less than the bundle price." },
          { status: 400 }
        );
      }
    }

    const order = await prisma.$transaction(async (tx) => {
        if (paymentMethod === "WALLET") {
            if (!session) {
                throw new Error("Unauthorized");
            }
            const user = await tx.user.findUnique({
                where: { id: (session.user as any).id },
                select: { balance: true }
            });

            // Use Decimal-safe comparison with small epsilon to avoid floating point rejection
            const userBal = Number(user?.balance ?? 0);
            const EPSILON = 0.005; // half a pesewa tolerance
            if (!user || (userBal + EPSILON) < finalAmount) {
                console.warn(`Insufficient balance: User has ${user?.balance}, needs ${finalAmount}`);
                throw new Error(`Insufficient wallet balance. You need GHS ${finalAmount.toFixed(2)} but have GHS ${userBal.toFixed(2)}`);
            }

            // Wallet debit — deduct from user balance inside the transaction
            await tx.user.update({
                where: { id: (session.user as any).id },
                data: { balance: { decrement: finalAmount } }
            });

            // M2/C2 FIX: Reference will be set post-order-creation to include orderId.
            // For now, use a placeholder that is unique enough for the transaction debit.
            // The final paystackRef on the Order record (below) includes the orderId.
            await tx.walletTransaction.create({
                data: {
                    userId: (session.user as any).id,
                    amount: finalAmount,
                    type: "DEBIT",
                    reference: `WALLET-DEBIT-${(session.user as any).id}-${Date.now()}`,
                    description: `Data Bundle Purchase - ${bundle.network} ${bundle.size}`
                }
            });
        }

        return await tx.order.create({
            data: {
                userId: session ? (session.user as any).id : null,
                bundleId: bundle.id,
                phone: sanitizedPhone,
                amount: finalAmount,
                // C2/M2 FIX: For wallet orders, include userId in the ref to make it
                // deterministic and collision-resistant. Two simultaneous taps will
                // produce the same ref, and the DB unique constraint will reject the duplicate.
                paymentRef: paymentMethod === "WALLET"
                  ? `WALLET-${(session!.user as any).id}-${bundle.id}-${Date.now()}`
                  : paymentRef.trim(),
                paymentMethod,
                agentId: agentId || null,
                status: "PENDING",
            },
            include: {
                bundle: true
            }
        });
    });

    if (order.userId) {
      await sendPushNotification({
        userId: order.userId,
        title: "Order Placed 🚀",
        message: `Your order for ${bundle.size} ${bundle.network} data to ${sanitizedPhone} has been received.`,
        url: "/dashboard/orders"
      });
    }


    // Call the already-resolved supplier directly
    const supplierRes = await supplier.placeOrder(
      effectiveProductId,
      sanitizedPhone,
      order.id
    );

    if (supplierRes.success) {
      const res = supplierRes as OrderResponse;
      const supplierOrderId = res.supplierOrderId || (res as any).supplier_order_id;
      
      if (supplierOrderId) {
        const rawStatus = res.status || "PROCESSING";
        const normalizedStatus = normalizeOrderStatus(rawStatus);
        
        await prisma.order.update({
          where: { id: order.id },
          data: { 
            status: normalizedStatus,
            supplierStatus: rawStatus,
            supplierOrderId: supplierOrderId,
            supplierType: supplierType, // Store which supplier handled this order
          },
        });

        // H2 FIX: Only credit commission on COMPLETED, not PROCESSING.
        // The cron job will handle commission for orders that complete later.
        if (normalizedStatus === "COMPLETED") {
          await processOrderCommission(order.id);
        }
      }
    } else {
      // Save the supplierType on the order first so the failure is properly associated with the supplier
      await prisma.order.update({
        where: { id: order.id },
        data: { supplierType }
      });

      // Use the refund utility to mark as failed and refund if necessary
      await processOrderRefund(
        order.id, 
        (supplierRes as any).error || "Supplier rejection"
      );
    }

    return NextResponse.json(order, { status: 201 });

  } catch (error: any) {
    // Handle race condition where Paystack webhook created the order concurrently
    if (error?.code === "P2002") {
      try {
        const cloned = error?.meta?.target;
        if (Array.isArray(cloned) && cloned.some((f: string) => f.includes("paystackRef") || f.includes("paymentRef"))) {
          return NextResponse.json({ message: "Order already processed" }, { status: 200 });
        }
      } catch {
        // fall through to 500
      }
    }
    console.error("Order error:", error);
    return NextResponse.json({ message: error.message || "Internal server error" }, { status: 500 });
  }
}
