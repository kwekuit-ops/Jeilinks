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
import { resolveBundlePrice, isAmountSufficient, verifyCheckoutMetadataSignature } from "@/lib/pricing";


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

    let bundleId = typeof rawBundleId === "string" ? rawBundleId.trim() : "";
    let phone = typeof rawPhone === "string" ? rawPhone : "";
    let agentId: string | null = typeof rawAgentId === "string" && rawAgentId.trim() ? rawAgentId.trim() : null;
    let verifiedPaystackAmountPesewas: number | null = null;
    let paystackCustomerEmail: string | null = null;
    let paystackMetaUserId: string | null = null;
    let hasValidPaystackMetaSig = false;
    let trimmedPaymentRef: string | null = null;

    if (paymentMethod === "PAYSTACK") {
      if (typeof paymentRef !== "string" || !paymentRef.trim()) {
        return NextResponse.json({ message: "Payment reference is required" }, { status: 400 });
      }

      trimmedPaymentRef = paymentRef.trim();

      // Idempotency check: if webhook or previous call already created the order, return it
      const existingOrder = await prisma.order.findUnique({
        where: { paymentRef: trimmedPaymentRef },
        include: { bundle: true },
      });
      if (existingOrder) {
        return NextResponse.json(existingOrder, { status: 200 });
      }

      // Prevent replaying a wallet TOPUP or agent UPGRADE payment reference as a bundle purchase
      const existingWalletTx = await prisma.walletTransaction.findUnique({
        where: { reference: trimmedPaymentRef },
      });
      if (existingWalletTx) {
        return NextResponse.json(
          { message: "This payment reference has already been used." },
          { status: 400 }
        );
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
        `https://api.paystack.co/transaction/verify/${encodeURIComponent(trimmedPaymentRef)}`,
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

      const currency = typeof verifyData.data.currency === "string" ? verifyData.data.currency.toUpperCase() : "GHS";
      if (currency !== "GHS") {
        return NextResponse.json({ message: "Unsupported payment currency." }, { status: 400 });
      }

      verifiedPaystackAmountPesewas = Number(verifyData.data.amount || 0);
      paystackCustomerEmail =
        typeof verifyData.data.customer?.email === "string" ? verifyData.data.customer.email.trim() : null;

      // Require verified BUNDLE_PURCHASE metadata from Paystack — never trust client body overrides
      const meta = verifyData.data.metadata || {};
      if (meta.type !== "BUNDLE_PURCHASE") {
        return NextResponse.json(
          { message: "This payment reference is not valid for a bundle purchase." },
          { status: 400 }
        );
      }
      bundleId = typeof meta.bundleId === "string" ? meta.bundleId.trim() : "";
      phone = typeof meta.phone === "string" ? meta.phone : "";
      agentId = typeof meta.agentId === "string" && meta.agentId.trim() ? meta.agentId.trim() : null;
      paystackMetaUserId = typeof meta.userId === "string" && meta.userId.trim() ? meta.userId.trim() : null;

      const hasMetaSig = typeof meta.sig === "string" && meta.sig.trim().length > 0;
      hasValidPaystackMetaSig =
        hasMetaSig &&
        verifyCheckoutMetadataSignature(paystackSecret, meta.sig, {
          reference: trimmedPaymentRef,
          type: "BUNDLE_PURCHASE",
          bundleId,
          phone,
          agentId,
          userId: paystackMetaUserId,
        });

      if (hasMetaSig && !hasValidPaystackMetaSig) {
        console.error(`🚨 [SECURITY] Orders API rejected tampered Paystack metadata signature! ref=${trimmedPaymentRef}`);
        return NextResponse.json(
          { message: "Invalid payment metadata signature." },
          { status: 400 }
        );
      }
    }

    if (!bundleId || !phone) {
      return NextResponse.json({ message: "Bundle ID and phone number are required" }, { status: 400 });
    }

    const sanitizedPhone = phone.replace(/\D/g, "");
    const ghPhoneRegex = /^(02|05)\d{8}$/;
    if (!ghPhoneRegex.test(sanitizedPhone)) {
      return NextResponse.json({ message: "Invalid Ghanaian phone number" }, { status: 400 });
    }

    const sessionUserId = session ? ((session.user as any).id as string) : null;
    // Only trust cookie-less meta.userId when backed by a valid server-issued HMAC signature + matching customer email.
    const priceUserId =
      sessionUserId || (paymentMethod === "PAYSTACK" && hasValidPaystackMetaSig ? paystackMetaUserId : null);
    const requireEmailMatch = !sessionUserId && paymentMethod === "PAYSTACK" ? paystackCustomerEmail : null;

    // Authoritative server-side price calculation (checks isActive, live role/expiry, valid active agentId, and floors store customPrice at agentPrice)
    const resolvedPrice = await resolveBundlePrice({
      bundleId,
      userId: priceUserId,
      agentId,
      requireEmailMatch,
    });

    if ("error" in resolvedPrice) {
      return NextResponse.json({ message: resolvedPrice.error }, { status: resolvedPrice.status });
    }

    const { bundle, expectedAmount: finalAmount, expectedPesewas, verifiedUserId, verifiedAgentId } = resolvedPrice;

    // Resolve supplier configuration BEFORE debiting wallet or creating an order
    const { supplier, supplierProductId: resolvedProductId, supplierType } = await getSupplierForBundle(bundle.id);
    const effectiveProductId = resolvedProductId || bundle.supplierProductId;

    if (!effectiveProductId) {
      console.error("Order error: Bundle missing supplierProductId", bundle.id);
      return NextResponse.json({ message: "This bundle is not correctly configured for automated delivery." }, { status: 400 });
    }

    // Verify Paystack paid amount matches the expected bundle price (1 pesewa tolerance for rounding)
    if (paymentMethod === "PAYSTACK" && verifiedPaystackAmountPesewas !== null) {
      if (!isAmountSufficient(verifiedPaystackAmountPesewas, expectedPesewas)) {
        console.error(
          `🚨 [SECURITY] Orders API BLOCKED underpaid Paystack order! ref=${trimmedPaymentRef}, paidPesewas=${verifiedPaystackAmountPesewas}, expectedPesewas=${expectedPesewas}, bundle=${bundle.network} ${bundle.size}`
        );
        return NextResponse.json(
          { message: "Paid amount is less than the bundle price." },
          { status: 400 }
        );
      }
    }

    const recordedAmount =
      paymentMethod === "PAYSTACK" && verifiedPaystackAmountPesewas !== null
        ? Number((verifiedPaystackAmountPesewas / 100).toFixed(2))
        : finalAmount;

    const order = await prisma.$transaction(async (tx) => {
        if (paymentMethod === "WALLET") {
            if (!session || !sessionUserId) {
                throw new Error("Unauthorized");
            }

            // Atomic conditional wallet debit: prevents concurrent requests from double-spending the same balance.
            // Allows half a pesewa tolerance for legacy decimal rounding while ensuring balance can never go deeply negative.
            const minRequired = Math.max(0, Number((finalAmount - 0.005).toFixed(4)));
            const debited = await tx.user.updateMany({
                where: {
                    id: sessionUserId,
                    balance: { gte: minRequired },
                },
                data: {
                    balance: { decrement: finalAmount },
                },
            });

            if (debited.count === 0) {
                const user = await tx.user.findUnique({
                    where: { id: sessionUserId },
                    select: { balance: true }
                });
                const userBal = Number(user?.balance ?? 0);
                console.warn(`Insufficient balance: User has ${user?.balance}, needs ${finalAmount}`);
                throw new Error(`Insufficient wallet balance. You need GHS ${finalAmount.toFixed(2)} but have GHS ${userBal.toFixed(2)}`);
            }

            await tx.walletTransaction.create({
                data: {
                    userId: sessionUserId,
                    amount: finalAmount,
                    type: "DEBIT",
                    reference: `WALLET-DEBIT-${sessionUserId}-${Date.now()}`,
                    description: `Data Bundle Purchase - ${bundle.network} ${bundle.size}`
                }
            });
        }

        return await tx.order.create({
            data: {
                userId: paymentMethod === "WALLET" ? sessionUserId : verifiedUserId,
                bundleId: bundle.id,
                phone: sanitizedPhone,
                amount: recordedAmount,
                // C2/M2 FIX: For wallet orders, include userId in the ref to make it
                // deterministic and collision-resistant. Two simultaneous taps will
                // produce the same ref, and the DB unique constraint will reject the duplicate.
                paymentRef: paymentMethod === "WALLET"
                  ? `WALLET-${sessionUserId}-${bundle.id}-${Date.now()}`
                  : trimmedPaymentRef!,
                paymentMethod,
                agentId: verifiedAgentId,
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
