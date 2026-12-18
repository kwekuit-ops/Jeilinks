import { NextRequest, NextResponse } from "next/server";
import { verifyHmacSignature } from "@/lib/pricing";

export async function POST(req: NextRequest) {
  try {
    const bodyText = await req.text();

    // 1. Require and verify Moolre Signature unconditionally (never allow unsigned requests)
    const apiKey = process.env.MOOLRE_API_KEY;
    if (!apiKey) {
      console.error("[Bridge Webhook] MOOLRE_API_KEY is not configured");
      return NextResponse.json({ error: "Configuration error" }, { status: 500 });
    }

    const signature = req.headers.get("x-moolre-signature") || req.headers.get("x-signature");
    if (!verifyHmacSignature(bodyText, signature, apiKey, "sha256")) {
      return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
    }

    // 2. Forward exactly as-is to Jelboost, using the Bridge Secret
    await fetch("https://jelboostgh.com/api/webhooks/moolre", {
      method: "POST",
      headers: {
        "x-bridge-secret": process.env.JELBOOST_BRIDGE_SECRET || "",
        "Content-Type": "application/json",
      },
      body: bodyText,
    });

    return NextResponse.json({ status: "success" }, { status: 200 });
  } catch (_error) {
    return NextResponse.json({ error: "Bridge Webhook Error" }, { status: 500 });
  }
}
