import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { sendPushNotification } from "@/lib/notifications";
import { sendAgentWelcomeEmail } from "@/lib/email";
import { getSupplierForBundle } from "@/lib/supplierBridge";
import { normalizeOrderStatus } from "@/lib/utils";
import { processOrderCommission } from "@/lib/commissions";
import { processOrderRefund } from "@/lib/orderUtils";
import { resolveBundlePrice, resolveAgentUpgradeFee, isAmountSufficient, verifyHmacSignature, verifyCheckoutMetadataSignature } from "@/lib/pricing";
import { resolveAfaPrice, submitAfaToSupplier, validateAfaInput } from "@/lib/afa";

export async function POST(req: Request) {
  try {
    const body = await req.text();

    // 1. Get Paystack Secret Key
    const setting = await prisma.systemSetting.findUnique({ where: { key: "PAYSTACK_SECRET_KEY" } });
    const paystackSecret = setting?.value || process.env.PAYSTACK_SECRET_KEY;

    if (!paystackSecret) {
      console.error("❌ Webhook Error: PAYSTACK_SECRET_KEY not configured");
      return NextResponse.json({ error: "Configuration error" }, { status: 500 });
    }

    // 2. Verify Paystack Signature (constant-time)
    const signature = req.headers.get("x-paystack-signature");
    if (!verifyHmacSignature(body, signature, paystackSecret, "sha512")) {
      console.warn("⚠️ Webhook Warning: Invalid Paystack signature");
      return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
    }

    const event = JSON.parse(body);
    console.log(`[Paystack Webhook] Event: ${event.event}`);

    // 3. Handle charge success
    if (event.event === "charge.success") {
      const data = event.data;
      const reference = typeof data.reference === "string" ? data.reference.trim() : "";
      const paidPesewas = Number(data.amount || 0);
      const amountGHS = paidPesewas / 100; // Paystack sends in pesewas
      const currency = typeof data.currency === "string" ? data.currency.toUpperCase() : "GHS";
      const customerEmail = data.customer?.email || "guest@jeilinks.com";
      const metadata = data.metadata;

      if (!reference || currency !== "GHS" || !Number.isFinite(paidPesewas) || paidPesewas <= 0) {
        console.error(`🚨 [SECURITY] Paystack webhook rejected invalid currency/amount for ref ${reference}: ${currency} ${paidPesewas}`);
        return NextResponse.json({ received: true, rejected: "invalid_payment" }, { status: 200 });
      }

      console.log(`✅ Webhook: Received successful payment ${reference} for ${customerEmail}`);

      // Idempotency check across both WalletTransaction and Order tables
      const [existingTx, existingOrderGlobal] = await Promise.all([
        prisma.walletTransaction.findUnique({ where: { reference } }),
        prisma.order.findUnique({ where: { paymentRef: reference } }),
      ]);
      if (existingTx || existingOrderGlobal) {
        return NextResponse.json({ message: "Already processed" }, { status: 200 });
      }

      // --- TOPUP ---
      if (metadata?.type === "TOPUP") {
        const userId = metadata.userId;
        let user = userId
          ? await prisma.user.findUnique({ where: { id: userId } })
          : null;

        if (!user) {
          user = await prisma.user.findUnique({ where: { email: customerEmail.toLowerCase() } });
        }

        if (!user) {
          console.warn(`⚠️ No user found for email ${customerEmail}`);
          await prisma.failedTopup.upsert({
            where: { reference },
            create: { reference, amount: amountGHS, email: customerEmail, reason: `No user found for: ${customerEmail}` },
            update: {}
          });
        } else {
          try {
            await prisma.$transaction([
              prisma.user.update({ where: { id: user.id }, data: { balance: { increment: amountGHS } } }),
              prisma.walletTransaction.create({
                data: { userId: user.id, amount: amountGHS, type: "TOPUP", reference, description: "Wallet top-up via Paystack (Webhook)" }
              })
            ]);

            await sendPushNotification({
              userId: user.id,
              title: "Top-up Confirmed! 💰",
              message: `Your wallet has been credited with GHS ${amountGHS.toFixed(2)}.`,
              url: "/dashboard"
            });
            console.log(`💰 Credited GHS ${amountGHS} to ${customerEmail}`);
          } catch (err: any) {
            console.error(`❌ Failed to credit ${customerEmail}:`, err);
            await prisma.failedTopup.upsert({
              where: { reference },
              create: { reference, amount: amountGHS, email: customerEmail, userId: user.id, reason: err?.message },
              update: {}
            });
          }
        }

      // --- AFA REGISTRATION ---
      } else if (metadata?.type === "AFA_REGISTRATION") {
        const existingAfa = await prisma.afaRegistration.findUnique({ where: { paymentRef: reference } });
        if (existingAfa) {
          return NextResponse.json({ received: true, message: "AFA registration already processed" }, { status: 200 });
        }

        const validated = validateAfaInput(metadata);
        if ("error" in validated) {
          console.error(`❌ Paystack webhook invalid AFA metadata: ref=${reference}, err=${validated.error}`);
          return NextResponse.json({ received: true, rejected: "invalid_afa_metadata" }, { status: 200 });
        }

        const metaUserId = typeof metadata.userId === "string" && metadata.userId.trim() ? metadata.userId.trim() : null;
        if (
          typeof metadata.sig === "string" &&
          metadata.sig.trim().length > 0 &&
          !verifyCheckoutMetadataSignature(paystackSecret, metadata.sig, {
            reference,
            type: "AFA_REGISTRATION",
            phone: validated.data.phoneNumber,
            userId: metaUserId,
          })
        ) {
          console.error(`🚨 [SECURITY] Paystack webhook rejected tampered AFA signature: ref=${reference}`);
          return NextResponse.json({ received: true, rejected: "invalid_metadata_signature" }, { status: 200 });
        }

        const resolved = await resolveAfaPrice({
          userId: metaUserId,
          requireEmailMatch: customerEmail,
        });

        if ("error" in resolved || !isAmountSufficient(paidPesewas, resolved.expectedPesewas)) {
          console.error(`🚨 [SECURITY] Paystack webhook rejected underpaid/disabled AFA: ref=${reference}, paid=GHS ${amountGHS}`);
          return NextResponse.json({ received: true, rejected: "insufficient_amount" }, { status: 200 });
        }

        let createdAfa;
        try {
          createdAfa = await prisma.afaRegistration.create({
            data: {
              userId: resolved.verifiedUserId,
              ...validated.data,
              amount: amountGHS,
              supplierCost: resolved.config.supplierCost,
              paymentMethod: "PAYSTACK",
              paymentRef: reference,
              status: "PENDING",
            },
          });
        } catch (afaErr: any) {
          if (afaErr?.code === "P2002") {
            return NextResponse.json({ received: true, message: "Already processed" }, { status: 200 });
          }
          throw afaErr;
        }

        await submitAfaToSupplier(createdAfa.id);

      // --- UPGRADE ---
      } else if (metadata?.type === "UPGRADE") {
        const { fee, expectedPesewas } = await resolveAgentUpgradeFee();
        if (!isAmountSufficient(paidPesewas, expectedPesewas)) {
          console.error(
            `🚨 [SECURITY] Paystack webhook rejected underpaid UPGRADE: ref=${reference}, paid=GHS ${amountGHS}, expected=GHS ${fee}, email=${customerEmail}`
          );
          return NextResponse.json({ received: true, rejected: "insufficient_amount" }, { status: 200 });
        }

        const userId = metadata.userId;
        if (
          typeof metadata.sig === "string" &&
          metadata.sig.trim().length > 0 &&
          !verifyCheckoutMetadataSignature(paystackSecret, metadata.sig, {
            reference,
            type: "UPGRADE",
            userId: typeof userId === "string" ? userId : null,
          })
        ) {
          console.error(`🚨 [SECURITY] Paystack webhook rejected tampered UPGRADE signature: ref=${reference}`);
          return NextResponse.json({ received: true, rejected: "invalid_metadata_signature" }, { status: 200 });
        }

        if (userId) {
          const user = await prisma.user.findUnique({ where: { id: userId } });
          if (user) {
            let newExpiry = new Date();
            if (user.agentExpiry && new Date(user.agentExpiry) > new Date()) {
              newExpiry = new Date(user.agentExpiry);
            }
            newExpiry.setDate(newExpiry.getDate() + 14);

            let storeSlug = user.storeSlug;
            if (!storeSlug) {
              const baseName = (user.name || "agent").toLowerCase().replace(/[^a-z0-9]/g, "-").replace(/-+/g, "-");
              storeSlug = `${baseName}-${Math.floor(1000 + Math.random() * 9000)}`;
            }

            try {
              await prisma.$transaction([
                prisma.user.update({ where: { id: userId }, data: { role: "AGENT", storeSlug, agentExpiry: newExpiry } }),
                prisma.walletTransaction.create({
                  data: { userId, amount: amountGHS, type: "CREDIT", reference, description: "Agent Upgrade (Paystack Webhook)" }
                })
              ]);
            } catch (upgradeErr: any) {
              if (upgradeErr?.code === "P2002") {
                return NextResponse.json({ received: true, message: "Already processed" }, { status: 200 });
              }
              throw upgradeErr;
            }

            try {
              const communitySettings = await prisma.systemSetting.findMany({ where: { key: { in: ["WHATSAPP_CHANNEL_URL"] } } });
              const whatsappGroupUrl = communitySettings.find(s => s.key === "WHATSAPP_CHANNEL_URL")?.value || "";
              await sendAgentWelcomeEmail({ to: user.email!, name: user.name || "Agent", storeSlug, whatsappGroupUrl });
            } catch (emailErr) {
              console.warn("⚠️ Failed to send welcome email:", emailErr);
            }

            console.log(`🎖️ Upgraded ${customerEmail} to AGENT`);
          }
        }

      // --- BUNDLE PURCHASE ---
      } else if (metadata?.type === "BUNDLE_PURCHASE") {
        const existingOrder = await prisma.order.findUnique({ where: { paymentRef: reference } });

        if (!existingOrder) {
          const { bundleId, phone, agentId, userId } = metadata;

          if (bundleId && phone) {
            const sanitizedPhone = String(phone).replace(/\D/g, "");
            const ghPhoneRegex = /^(02|05)\d{8}$/;

            if (!ghPhoneRegex.test(sanitizedPhone)) {
              console.error(`⚠️ Invalid phone ${sanitizedPhone} for ref ${reference}`);
              return NextResponse.json({ received: true }, { status: 200 });
            }

            const rawAgentId = typeof agentId === "string" && agentId.trim() ? agentId.trim() : null;
            const rawUserId = typeof userId === "string" && userId.trim() ? userId.trim() : null;
            const hasMetaSig = typeof metadata.sig === "string" && metadata.sig.trim().length > 0;
            const hasValidMetaSig =
              hasMetaSig &&
              verifyCheckoutMetadataSignature(paystackSecret, metadata.sig, {
                reference,
                type: "BUNDLE_PURCHASE",
                bundleId: String(bundleId),
                phone: sanitizedPhone,
                agentId: rawAgentId,
                userId: rawUserId,
              });

            if (hasMetaSig && !hasValidMetaSig) {
              console.error(`🚨 [SECURITY] Paystack webhook rejected tampered BUNDLE_PURCHASE signature: ref=${reference}`);
              return NextResponse.json({ received: true, rejected: "invalid_metadata_signature" }, { status: 200 });
            }

            // CRITICAL SECURITY CHECK: Verify paid amount against authoritative DB bundle price.
            // Only honor userId (for wholesale agent pricing) when backed by a valid server-signed metadata HMAC.
            const resolved = await resolveBundlePrice({
              bundleId: String(bundleId),
              userId: hasValidMetaSig ? rawUserId : null,
              agentId: rawAgentId,
              requireEmailMatch: customerEmail,
            });

            if ("error" in resolved) {
              console.error(`⚠️ Paystack webhook skipped ref ${reference}: ${resolved.error}`);
              return NextResponse.json({ received: true, rejected: resolved.error }, { status: 200 });
            }

            if (!isAmountSufficient(paidPesewas, resolved.expectedPesewas)) {
              console.error(
                `🚨 [SECURITY] Paystack webhook BLOCKED underpaid BUNDLE_PURCHASE! ref=${reference}, paid=GHS ${amountGHS}, expected=GHS ${resolved.expectedAmount}, bundle=${resolved.bundle.network} ${resolved.bundle.size} (${resolved.bundle.id}), phone=${sanitizedPhone}, email=${customerEmail}`
              );
              return NextResponse.json({ received: true, rejected: "insufficient_amount" }, { status: 200 });
            }

            const bundle = resolved.bundle;

            let order;
            try {
              order = await prisma.order.create({
                data: {
                  userId: resolved.verifiedUserId,
                  bundleId: bundle.id,
                  phone: sanitizedPhone,
                  amount: amountGHS,
                  paymentRef: reference,
                  paymentMethod: "PAYSTACK",
                  agentId: resolved.verifiedAgentId,
                  status: "PENDING",
                },
                include: { bundle: true }
              });
            } catch (createErr: any) {
              if (createErr?.code === "P2002") {
                return NextResponse.json({ received: true, message: "Already processed" }, { status: 200 });
              }
              throw createErr;
            }

            if (order.userId) {
              await sendPushNotification({
                userId: order.userId,
                title: "Order Placed 🚀",
                message: `Your order for ${bundle.size} ${bundle.network} data to ${sanitizedPhone} has been received.`,
                url: "/dashboard/orders"
              });
            }

            const { supplier, supplierProductId: resolvedProductId, supplierType } = await getSupplierForBundle(bundle.id);
            const effectiveProductId = resolvedProductId || bundle.supplierProductId;

            if (effectiveProductId) {
              const supplierRes = await supplier.placeOrder(
                effectiveProductId,
                sanitizedPhone,
                order.id
              );

              if (supplierRes.success) {
                const res = supplierRes as any;
                const supplierOrderId = res.supplierOrderId || res.supplier_order_id;
                if (supplierOrderId) {
                  const rawStatus = res.status || "PROCESSING";
                  const normalizedStatus = normalizeOrderStatus(rawStatus);
                  await prisma.order.update({
                    where: { id: order.id },
                    data: { status: normalizedStatus, supplierStatus: rawStatus, supplierOrderId, supplierType }
                  });
                  if (normalizedStatus === "COMPLETED") {
                    await processOrderCommission(order.id);
                  }
                }
              } else {
                await prisma.order.update({ where: { id: order.id }, data: { supplierType } });
                await processOrderRefund(order.id, supplierRes.error || "Supplier rejection");
              }
            } else {
              console.error(`Order error: Bundle ${bundle.id} missing supplierProductId`);
              await processOrderRefund(order.id, "Bundle missing supplier product ID");
            }
          }
        }
      }
    }

    return NextResponse.json({ received: true }, { status: 200 });
  } catch (error: any) {
    console.error("❌ Paystack Webhook Error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
