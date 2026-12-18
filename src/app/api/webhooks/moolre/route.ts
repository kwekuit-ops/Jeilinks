import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { sendPushNotification } from "@/lib/notifications";
import { sendAgentWelcomeEmail } from "@/lib/email";
import { getSupplierForBundle } from "@/lib/supplierBridge";
import { normalizeOrderStatus } from "@/lib/utils";
import { processOrderCommission } from "@/lib/commissions";
import { processOrderRefund } from "@/lib/orderUtils";
import { resolveBundlePrice, resolveAgentUpgradeFee, isAmountSufficient, verifyHmacSignature, verifyCheckoutMetadataSignature } from "@/lib/pricing";


export async function POST(req: Request) {
  try {
    const body = await req.text();
    
    // 1. Get Moolre Secret Key from Settings
    const setting = await prisma.systemSetting.findUnique({ where: { key: "MOOLRE_SECRET_KEY" } });
    const moolreSecret = setting?.value || process.env.MOOLRE_SECRET_KEY;

    if (!moolreSecret) {
      console.error("❌ Webhook Error: MOOLRE_SECRET_KEY not configured");
      return NextResponse.json({ error: "Configuration error" }, { status: 500 });
    }

    // 2. Verify Signature (constant-time)
    const signature = req.headers.get("x-moolre-signature") || req.headers.get("moolre-signature");
    if (!verifyHmacSignature(body, signature, moolreSecret, "sha512")) {
      console.warn("⚠️ Webhook Warning: Invalid Moolre signature");
      return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
    }

    const event = JSON.parse(body);

    // 3. Handle Charge Success
    if (event.event === "charge.success") {
      const data = event.data;
      const reference = typeof data.reference === "string" ? data.reference.trim() : "";
      const paidPesewas = Number(data.amount || 0);
      const amountGHS = paidPesewas / 100; // Assuming Moolre amounts are also in pesewas
      const currency = typeof data.currency === "string" ? data.currency.toUpperCase() : "GHS";
      const customerEmail = data.customer?.email || "guest@jeilinks.com";
      const metadata = data.metadata;

      if (!reference || currency !== "GHS" || !Number.isFinite(paidPesewas) || paidPesewas <= 0) {
        console.error(`🚨 [SECURITY] Moolre webhook rejected invalid currency/amount for ref ${reference}: ${currency} ${paidPesewas}`);
        return NextResponse.json({ received: true, rejected: "invalid_payment" }, { status: 200 });
      }

      console.log(`✅ Webhook: Received successful payment ${reference} for ${customerEmail}`);

      // Check if reference has already been processed across WalletTransaction and Order tables
      const [existingTx, existingOrderGlobal] = await Promise.all([
        prisma.walletTransaction.findUnique({ where: { reference } }),
        prisma.order.findUnique({ where: { paymentRef: reference } }),
      ]);

      if (existingTx || existingOrderGlobal) {
        return NextResponse.json({ message: "Already processed" }, { status: 200 });
      }

      // Handle based on type
      if (metadata?.type === "TOPUP") {
        const userId = metadata.userId;
        let user = null;

        if (userId) {
          user = await prisma.user.findUnique({
            where: { id: userId }
          });
        }

        if (!user) {
          user = await prisma.user.findUnique({
            where: { email: customerEmail.toLowerCase() }
          });
        }

        if (!user) {
          // User not found — log for admin manual review
          console.warn(`⚠️ Webhook: No user found for email ${customerEmail} (userId: ${userId}). Logging as failed top-up.`);
          await prisma.failedTopup.upsert({
            where: { reference },
            create: {
              reference,
              amount: amountGHS,
              email: customerEmail,
              reason: `No user account found for email: ${customerEmail} (userId: ${userId || 'N/A'})`
            },
            update: {} // already exists, don't overwrite
          });
        } else {
          try {
            await prisma.$transaction([
              prisma.user.update({
                where: { id: user.id },
                data: { balance: { increment: amountGHS } }
              }),
              prisma.walletTransaction.create({
                data: {
                  userId: user.id,
                  amount: amountGHS,
                  type: "TOPUP",
                  reference: reference,
                  description: `Wallet top-up via Moolre (Webhook)`
                }
              })
            ]);

            await sendPushNotification({
              userId: user.id,
              title: "Top-up Confirmed! 💰",
              message: `Your wallet has been credited with GHS ${amountGHS.toFixed(2)}.`,
              url: "/dashboard"
            });

            console.log(`💰 Webhook: Credited GHS ${amountGHS} to ${customerEmail}`);
          } catch (creditError: any) {
            // Credit transaction failed — log for admin manual review
            console.error(`❌ Webhook: Failed to credit ${customerEmail} for ref ${reference}:`, creditError);
            await prisma.failedTopup.upsert({
              where: { reference },
              create: {
                reference,
                amount: amountGHS,
                email: customerEmail,
                userId: user.id,
                reason: `DB transaction failed: ${creditError?.message || String(creditError)}`
              },
              update: {}
            });
          }
        }
      } else if (metadata?.type === "UPGRADE") {
        const { fee, expectedPesewas } = await resolveAgentUpgradeFee();
        if (!isAmountSufficient(paidPesewas, expectedPesewas)) {
          console.error(
            `🚨 [SECURITY] Moolre webhook rejected underpaid UPGRADE: ref=${reference}, paid=GHS ${amountGHS}, expected=GHS ${fee}, email=${customerEmail}`
          );
          return NextResponse.json({ received: true, rejected: "insufficient_amount" }, { status: 200 });
        }

        const userId = metadata.userId;
        if (
          typeof metadata.sig === "string" &&
          metadata.sig.trim().length > 0 &&
          !verifyCheckoutMetadataSignature(moolreSecret, metadata.sig, {
            reference,
            type: "UPGRADE",
            userId: typeof userId === "string" ? userId : null,
          })
        ) {
          console.error(`🚨 [SECURITY] Moolre webhook rejected tampered UPGRADE signature: ref=${reference}`);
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
                const baseName = (user.name || "agent").toLowerCase().replace(/[^a-z0-9]/g, "-").replace(/-+/g, '-');
                storeSlug = `${baseName}-${Math.floor(1000 + Math.random() * 9000)}`;
            }

            try {
              await prisma.$transaction([
                prisma.user.update({
                  where: { id: userId },
                  data: {
                    role: "AGENT",
                    storeSlug: storeSlug,
                    agentExpiry: newExpiry
                  }
                }),
                prisma.walletTransaction.create({
                  data: {
                    userId: userId,
                    amount: amountGHS,
                    type: "CREDIT",
                    reference: reference,
                    description: "Agent Upgrade (Webhook)"
                  }
                })
              ]);
            } catch (upgradeErr: any) {
              if (upgradeErr?.code === "P2002") {
                return NextResponse.json({ received: true, message: "Already processed" }, { status: 200 });
              }
              throw upgradeErr;
            }

            // Send welcome email with WhatsApp group link
            try {
              const communitySettings = await prisma.systemSetting.findMany({
                where: { key: { in: ["WHATSAPP_CHANNEL_URL"] } }
              });
              const whatsappGroupUrl = communitySettings.find(s => s.key === "WHATSAPP_CHANNEL_URL")?.value || "";

              await sendAgentWelcomeEmail({
                to: user.email!,
                name: user.name || "Agent",
                storeSlug: storeSlug,
                whatsappGroupUrl,
              });
            } catch (emailErr) {
              console.warn("⚠️ Webhook: Failed to send agent welcome email:", emailErr);
            }
            
            console.log(`🎖️ Webhook: Upgraded user ${customerEmail} to AGENT`);
          }
        }
      } else if (metadata?.type === "BUNDLE_PURCHASE") {
          // Check if order already exists for this reference
          const existingOrder = await prisma.order.findUnique({
              where: { paymentRef: reference }
          });

          if (!existingOrder) {
              console.log(`📦 Webhook: Order for ${reference} not found in DB. Creating via webhook fallback.`);
              
              const bundleId = metadata.bundleId;
              const phone = metadata.phone;
              const agentId = metadata.agentId;
              const userId = metadata.userId;

              if (bundleId && phone) {
                const sanitizedPhone = String(phone).replace(/\D/g, "");

                const ghPhoneRegex = /^(02|05)\d{8}$/;
                if (!ghPhoneRegex.test(sanitizedPhone)) {
                  console.error(`⚠️ Webhook: Invalid phone ${sanitizedPhone} in BUNDLE_PURCHASE for ref ${reference}. Skipping order creation.`);
                  return NextResponse.json({ received: true }, { status: 200 });
                }

                const rawAgentId = typeof agentId === "string" && agentId.trim() ? agentId.trim() : null;
                const rawUserId = typeof userId === "string" && userId.trim() ? userId.trim() : null;
                const hasMetaSig = typeof metadata.sig === "string" && metadata.sig.trim().length > 0;
                const hasValidMetaSig =
                  hasMetaSig &&
                  verifyCheckoutMetadataSignature(moolreSecret, metadata.sig, {
                    reference,
                    type: "BUNDLE_PURCHASE",
                    bundleId: String(bundleId),
                    phone: sanitizedPhone,
                    agentId: rawAgentId,
                    userId: rawUserId,
                  });

                if (hasMetaSig && !hasValidMetaSig) {
                  console.error(`🚨 [SECURITY] Moolre webhook rejected tampered BUNDLE_PURCHASE signature: ref=${reference}`);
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
                  console.error(`⚠️ Moolre webhook skipped ref ${reference}: ${resolved.error}`);
                  return NextResponse.json({ received: true, rejected: resolved.error }, { status: 200 });
                }

                if (!isAmountSufficient(paidPesewas, resolved.expectedPesewas)) {
                  console.error(
                    `🚨 [SECURITY] Moolre webhook BLOCKED underpaid BUNDLE_PURCHASE! ref=${reference}, paid=GHS ${amountGHS}, expected=GHS ${resolved.expectedAmount}, bundle=${resolved.bundle.network} ${resolved.bundle.size} (${resolved.bundle.id}), phone=${sanitizedPhone}, email=${customerEmail}`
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
                      paymentMethod: "MOOLRE",
                      agentId: resolved.verifiedAgentId,
                      status: "PENDING",
                    },
                    include: {
                      bundle: true
                    }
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
                        data: { 
                          status: normalizedStatus,
                          supplierStatus: rawStatus,
                          supplierOrderId: supplierOrderId,
                          supplierType: supplierType,
                        },
                      });

                      if (normalizedStatus === "COMPLETED") {
                        await processOrderCommission(order.id);
                      }
                    }
                  } else {
                    await prisma.order.update({
                      where: { id: order.id },
                      data: { supplierType }
                    });

                    // Refund registered users' wallets if payment fails
                    await processOrderRefund(
                      order.id, 
                      supplierRes.error || "Supplier rejection"
                    );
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
    console.error("❌ Webhook Error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
