import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { isAmountSufficient, verifyCheckoutMetadataSignature } from "@/lib/pricing";
import {
  getAfaConfig,
  resolveAfaPrice,
  submitAfaToSupplier,
  validateAfaInput,
} from "@/lib/afa";

export async function GET() {
  try {
    const session = await getServerSession(authOptions);
    const userId = (session?.user as { id?: string } | undefined)?.id || null;
    const config = await getAfaConfig();

    const registrations = userId
      ? await prisma.afaRegistration.findMany({
          where: { userId },
          orderBy: { createdAt: "desc" },
          take: 20,
        })
      : [];

    return NextResponse.json({
      config,
      registrations,
    });
  } catch (error) {
    console.error("GET /api/afa error:", error);
    return NextResponse.json({ message: "Failed to load AFA details" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    const sessionUserId = (session?.user as { id?: string } | undefined)?.id || null;

    const body = await req.json();
    const paymentMethod = body.paymentMethod === "PAYSTACK" ? "PAYSTACK" : "WALLET";
    const origin = req.nextUrl.origin;

    if (paymentMethod === "PAYSTACK") {
      const paymentRef = typeof body.paymentRef === "string" ? body.paymentRef.trim() : "";
      if (!paymentRef) {
        return NextResponse.json({ message: "Missing Paystack payment reference." }, { status: 400 });
      }

      // Idempotency: return existing registration if already created (e.g. via Paystack webhook)
      const existing = await prisma.afaRegistration.findUnique({
        where: { paymentRef },
      });
      if (existing) {
        return NextResponse.json({ registration: existing });
      }

      const setting = await prisma.systemSetting.findUnique({ where: { key: "PAYSTACK_SECRET_KEY" } });
      const secretKey = setting?.value || process.env.PAYSTACK_SECRET_KEY;
      if (!secretKey) {
        return NextResponse.json({ message: "Payment gateway not configured." }, { status: 500 });
      }

      const verifyRes = await fetch(
        `https://api.paystack.co/transaction/verify/${encodeURIComponent(paymentRef)}`,
        {
          headers: { Authorization: `Bearer ${secretKey}` },
        }
      );
      const verifyData = await verifyRes.json().catch(() => ({}));

      if (!verifyRes.ok || !verifyData.status || verifyData.data?.status !== "success") {
        return NextResponse.json({ message: "Paystack payment could not be verified." }, { status: 400 });
      }

      const paidPesewas = Number(verifyData.data.amount || 0);
      const meta = verifyData.data.metadata || {};
      const customerEmail = verifyData.data.customer?.email || null;

      if (meta.type !== "AFA_REGISTRATION") {
        return NextResponse.json({ message: "Invalid payment type for AFA registration." }, { status: 400 });
      }

      const validated = validateAfaInput(meta);
      if ("error" in validated) {
        return NextResponse.json({ message: validated.error }, { status: 400 });
      }

      const metaUserId = typeof meta.userId === "string" && meta.userId.trim() ? meta.userId.trim() : null;
      const hasValidSig =
        typeof meta.sig === "string" &&
        meta.sig.trim().length > 0 &&
        verifyCheckoutMetadataSignature(secretKey, meta.sig, {
          reference: paymentRef,
          type: "AFA_REGISTRATION",
          phone: validated.data.phoneNumber,
          userId: metaUserId,
        });

      const priceUserId = sessionUserId || (hasValidSig ? metaUserId : null);
      const requireEmailMatch = !sessionUserId ? customerEmail : null;

      const resolved = await resolveAfaPrice({
        userId: priceUserId,
        requireEmailMatch,
      });

      if ("error" in resolved) {
        return NextResponse.json({ message: resolved.error }, { status: resolved.status });
      }

      if (!isAmountSufficient(paidPesewas, resolved.expectedPesewas)) {
        return NextResponse.json({ message: "Paid amount is less than the AFA registration fee." }, { status: 400 });
      }

      const recordedAmount = Number((paidPesewas / 100).toFixed(2));

      let created;
      try {
        created = await prisma.afaRegistration.create({
          data: {
            userId: resolved.verifiedUserId,
            ...validated.data,
            amount: recordedAmount,
            supplierCost: resolved.config.supplierCost,
            paymentMethod: "PAYSTACK",
            paymentRef,
            status: "PENDING",
          },
        });
      } catch (err: any) {
        if (err?.code === "P2002") {
          const dup = await prisma.afaRegistration.findUnique({ where: { paymentRef } });
          return NextResponse.json({ registration: dup });
        }
        throw err;
      }

      const submitRes = await submitAfaToSupplier(created.id, origin);
      if (!submitRes.success) {
        return NextResponse.json(
          { message: submitRes.error || "Registration failed at supplier.", registration: submitRes.registration },
          { status: 502 }
        );
      }

      return NextResponse.json({ registration: submitRes.registration });
    }

    // --- WALLET PAYMENT ---
    if (!session || !sessionUserId) {
      return NextResponse.json({ message: "Please log in to pay with your wallet." }, { status: 401 });
    }

    const validated = validateAfaInput(body);
    if ("error" in validated) {
      return NextResponse.json({ message: validated.error }, { status: 400 });
    }

    const resolved = await resolveAfaPrice({ userId: sessionUserId });
    if ("error" in resolved) {
      return NextResponse.json({ message: resolved.error }, { status: resolved.status });
    }

    const finalAmount = resolved.expectedAmount;
    const paymentRef = `AFA-WALLET-${sessionUserId}-${Date.now()}`;

    const created = await prisma.$transaction(async (tx) => {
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
        const u = await tx.user.findUnique({
          where: { id: sessionUserId },
          select: { balance: true },
        });
        const bal = Number(u?.balance ?? 0);
        throw new Error(
          `Insufficient wallet balance. You need GHS ${finalAmount.toFixed(2)} but have GHS ${bal.toFixed(2)}.`
        );
      }

      await tx.walletTransaction.create({
        data: {
          userId: sessionUserId,
          amount: finalAmount,
          type: "DEBIT",
          reference: `WALLET-DEBIT-${paymentRef}`,
          description: `AFA Registration - ${validated.data.phoneNumber}`,
        },
      });

      return await tx.afaRegistration.create({
        data: {
          userId: sessionUserId,
          ...validated.data,
          amount: finalAmount,
          supplierCost: resolved.config.supplierCost,
          paymentMethod: "WALLET",
          paymentRef,
          status: "PENDING",
        },
      });
    });

    const submitRes = await submitAfaToSupplier(created.id, origin);
    if (!submitRes.success) {
      return NextResponse.json(
        {
          message: `${submitRes.error || "AFA registration failed."} Your wallet has been refunded.`,
          registration: submitRes.registration,
        },
        { status: 502 }
      );
    }

    return NextResponse.json({ registration: submitRes.registration });
  } catch (error: any) {
    console.error("POST /api/afa error:", error);
    const msg = error?.message || "Failed to process AFA registration.";
    const status = msg.startsWith("Insufficient wallet balance") ? 400 : 500;
    return NextResponse.json({ message: msg }, { status });
  }
}
