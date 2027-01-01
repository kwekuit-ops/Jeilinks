import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { resolveBundlePrice, resolveAgentUpgradeFee, sanitizeRedirectUrl, signCheckoutMetadata } from "@/lib/pricing";
import { resolveAfaPrice, validateAfaInput } from "@/lib/afa";

const GH_PHONE_REGEX = /^(02|05)\d{8}$/;

export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    const sessionUserId = (session?.user as { id?: string } | undefined)?.id || null;
    const sessionEmail = session?.user?.email?.trim() || null;

    const body = await req.json();
    const { amount, email, externalRef, metadata, redirectUrl } = body;

    if (!externalRef || typeof externalRef !== "string") {
      return NextResponse.json({ error: "Missing required payment reference" }, { status: 400 });
    }

    const effectiveEmail = sessionEmail || (typeof email === "string" ? email.trim() : "");
    if (!effectiveEmail) {
      return NextResponse.json({ error: "Missing required email" }, { status: 400 });
    }

    const paymentType = metadata?.type;
    let authoritativeAmount: number;
    let sanitizedMetadata: Record<string, any>;

    if (paymentType === "BUNDLE_PURCHASE") {
      const bundleId = typeof metadata?.bundleId === "string" ? metadata.bundleId.trim() : "";
      const rawPhone = typeof metadata?.phone === "string" ? metadata.phone : "";
      const sanitizedPhone = rawPhone.replace(/\D/g, "");
      const agentId =
        typeof metadata?.agentId === "string" && metadata.agentId.trim()
          ? metadata.agentId.trim()
          : null;

      if (!bundleId || !GH_PHONE_REGEX.test(sanitizedPhone)) {
        return NextResponse.json(
          { error: "Valid bundle and Ghanaian phone number are required" },
          { status: 400 }
        );
      }

      // Always calculate price from the database — never trust client-supplied amount
      const resolved = await resolveBundlePrice({
        bundleId,
        userId: sessionUserId,
        agentId,
      });

      if ("error" in resolved) {
        return NextResponse.json({ error: resolved.error }, { status: resolved.status });
      }

      authoritativeAmount = resolved.expectedAmount;
      sanitizedMetadata = {
        type: "BUNDLE_PURCHASE",
        bundleId: resolved.bundle.id,
        phone: sanitizedPhone,
        agentId: resolved.verifiedAgentId,
        userId: resolved.verifiedUserId,
      };
    } else if (paymentType === "UPGRADE") {
      if (!sessionUserId) {
        return NextResponse.json({ error: "Please log in to upgrade your account" }, { status: 401 });
      }

      const { fee } = await resolveAgentUpgradeFee();
      authoritativeAmount = fee;
      sanitizedMetadata = {
        type: "UPGRADE",
        userId: sessionUserId,
      };
    } else if (paymentType === "TOPUP") {
      if (!sessionUserId) {
        return NextResponse.json({ error: "Please log in to top up your wallet" }, { status: 401 });
      }

      const parsedAmount = Number(amount);
      if (!Number.isFinite(parsedAmount) || parsedAmount < 1 || parsedAmount > 100000) {
        return NextResponse.json(
          { error: "Top-up amount must be between GHS 1 and GHS 100,000" },
          { status: 400 }
        );
      }

      authoritativeAmount = Number(parsedAmount.toFixed(2));
      sanitizedMetadata = {
        type: "TOPUP",
        amount: authoritativeAmount,
        userId: sessionUserId,
      };
    } else if (paymentType === "AFA_REGISTRATION") {
      const validated = validateAfaInput(metadata || {});
      if ("error" in validated) {
        return NextResponse.json({ error: validated.error }, { status: 400 });
      }

      const resolved = await resolveAfaPrice({ userId: sessionUserId });
      if ("error" in resolved) {
        return NextResponse.json({ error: resolved.error }, { status: resolved.status });
      }

      authoritativeAmount = resolved.expectedAmount;
      sanitizedMetadata = {
        type: "AFA_REGISTRATION",
        ...validated.data,
        phone: validated.data.phoneNumber,
        userId: resolved.verifiedUserId,
      };
    } else {
      return NextResponse.json({ error: "Unsupported payment type" }, { status: 400 });
    }

    // Get Paystack secret key from DB or env
    const setting = await prisma.systemSetting.findUnique({ where: { key: "PAYSTACK_SECRET_KEY" } });
    const secretKey = setting?.value || process.env.PAYSTACK_SECRET_KEY;

    if (!secretKey) {
      return NextResponse.json({ error: "Payment gateway not configured" }, { status: 500 });
    }

    // Paystack amounts are in kobo/pesewas (smallest unit × 100)
    const amountInPesewas = Math.round(authoritativeAmount * 100);
    const trimmedRef = externalRef.trim();
    const safeCallbackUrl = sanitizeRedirectUrl(redirectUrl, req.nextUrl.origin);

    if (paymentType === "BUNDLE_PURCHASE" || paymentType === "UPGRADE" || paymentType === "AFA_REGISTRATION") {
      sanitizedMetadata.sig = signCheckoutMetadata(secretKey, {
        reference: trimmedRef,
        type: paymentType,
        bundleId: sanitizedMetadata.bundleId || null,
        phone: sanitizedMetadata.phone || null,
        agentId: sanitizedMetadata.agentId || null,
        userId: sanitizedMetadata.userId || null,
      });
    }

    const paystackRes = await fetch("https://api.paystack.co/transaction/initialize", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${secretKey}`,
      },
      body: JSON.stringify({
        email: effectiveEmail,
        amount: amountInPesewas,
        currency: "GHS",
        reference: trimmedRef,
        callback_url: safeCallbackUrl,
        metadata: sanitizedMetadata,
      }),
    });

    const data = await paystackRes.json();
    console.log("[Paystack] Initialize response:", JSON.stringify(data));

    if (!data.status || !data.data?.authorization_url) {
      console.error("[Paystack] Failed to initialize:", data);
      return NextResponse.json({ error: data.message || "Paystack initialization failed" }, { status: 400 });
    }

    return NextResponse.json({ paymentUrl: data.data.authorization_url, reference: data.data.reference });
  } catch (error: any) {
    console.error("[Paystack] Initialize error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
