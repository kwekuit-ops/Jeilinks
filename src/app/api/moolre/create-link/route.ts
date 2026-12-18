import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { resolveBundlePrice, resolveAgentUpgradeFee, sanitizeRedirectUrl, signCheckoutMetadata } from "@/lib/pricing";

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
    } else {
      return NextResponse.json({ error: "Unsupported payment type" }, { status: 400 });
    }

    // Get credentials from DB
    const settings = await prisma.systemSetting.findMany({
      where: { key: { in: ["NEXT_PUBLIC_MOOLRE_USERNAME", "NEXT_PUBLIC_MOOLRE_PUBLIC_KEY", "NEXT_PUBLIC_MOOLRE_ACCOUNT_NUMBER", "MOOLRE_SANDBOX_MODE", "MOOLRE_SECRET_KEY"] } }
    });
    const map: Record<string, string> = {};
    settings.forEach(s => map[s.key] = s.value);

    const username = map["NEXT_PUBLIC_MOOLRE_USERNAME"] || process.env.NEXT_PUBLIC_MOOLRE_USERNAME || "";
    const publicKey = map["NEXT_PUBLIC_MOOLRE_PUBLIC_KEY"] || process.env.NEXT_PUBLIC_MOOLRE_PUBLIC_KEY || "";
    const accountNumber = map["NEXT_PUBLIC_MOOLRE_ACCOUNT_NUMBER"] || process.env.NEXT_PUBLIC_MOOLRE_ACCOUNT_NUMBER || "";
    const moolreSecret = map["MOOLRE_SECRET_KEY"] || process.env.MOOLRE_SECRET_KEY || "";
    const sandboxMode = map["MOOLRE_SANDBOX_MODE"] === "true" || process.env.MOOLRE_SANDBOX_MODE === "true";

    if (!username || !accountNumber) {
      return NextResponse.json({ error: "Payment gateway not configured" }, { status: 500 });
    }

    // Sandbox: no public key required. Live: requires X-API-PUBKEY
    const apiBase = sandboxMode ? "https://sandbox.moolre.com" : "https://api.moolre.com";
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "X-API-USER": username,
    };
    if (!sandboxMode && publicKey) {
      headers["X-API-PUBKEY"] = publicKey;
    }

    console.log(`[Moolre] Using ${sandboxMode ? "SANDBOX" : "LIVE"} mode`);
    const trimmedRef = externalRef.trim();
    const safeRedirectUrl = sanitizeRedirectUrl(redirectUrl, req.nextUrl.origin);

    if (moolreSecret && (paymentType === "BUNDLE_PURCHASE" || paymentType === "UPGRADE")) {
      sanitizedMetadata.sig = signCheckoutMetadata(moolreSecret, {
        reference: trimmedRef,
        type: paymentType,
        bundleId: sanitizedMetadata.bundleId || null,
        phone: sanitizedMetadata.phone || null,
        agentId: sanitizedMetadata.agentId || null,
        userId: sanitizedMetadata.userId || null,
      });
    }

    const res = await fetch(`${apiBase}/embed/link`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        type: 1,
        accountnumber: accountNumber,
        amount: authoritativeAmount,
        currency: "GHS",
        email: effectiveEmail,
        description: "",
        metadata: sanitizedMetadata,
        externalref: trimmedRef,
        redirect: safeRedirectUrl,
        mode: "payment",
        reusable: false,
      }),
    });

    const data = await res.json();
    console.log("[Moolre] API response:", JSON.stringify(data));

    // status=0 means error from Moolre even with HTTP 200
    if (data?.status === 0) {
      return NextResponse.json({ error: data?.message || "Moolre error" }, { status: 400 });
    }

    const paymentUrl =
      data?.data?.authorization_url ||
      data?.data?.paymentUrl ||
      data?.authorization_url ||
      data?.paymentUrl;

    if (!paymentUrl) {
      console.error("[Moolre] No payment URL in response:", data);
      return NextResponse.json({ error: "No payment URL returned by Moolre", raw: data }, { status: 500 });
    }

    return NextResponse.json({ paymentUrl });
  } catch (error: any) {
    console.error("[Moolre] Create link error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
