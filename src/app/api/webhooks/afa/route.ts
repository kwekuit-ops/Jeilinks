import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { refundAfaWalletIfNeeded } from "@/lib/afa";

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const registrationId = String(body.registration_id || body.data?.registration_id || "").trim();
    const rawStatus = String(body.status || body.data?.status || "").trim().toLowerCase();

    if (!registrationId || !rawStatus) {
      return NextResponse.json({ message: "Missing registration_id or status" }, { status: 400 });
    }

    const reg = await prisma.afaRegistration.findFirst({
      where: { supplierRegId: registrationId },
      orderBy: { createdAt: "desc" },
    });

    if (!reg) {
      return NextResponse.json({ message: "AFA registration not found" }, { status: 404 });
    }

    let mappedStatus = reg.status;
    if (["completed", "delivered", "success", "successful"].includes(rawStatus)) {
      mappedStatus = "COMPLETED";
    } else if (["failed", "refunded", "cancelled", "canceled", "rejected"].includes(rawStatus)) {
      mappedStatus = "FAILED";
    } else if (["processing", "pending", "placed", "queued"].includes(rawStatus)) {
      mappedStatus = "PROCESSING";
    }

    await prisma.afaRegistration.update({
      where: { id: reg.id },
      data: {
        status: mappedStatus,
        supplierStatus: rawStatus,
        failureReason: mappedStatus === "FAILED" ? body.message || `AFA registration ${rawStatus}` : null,
      },
    });

    if (mappedStatus === "FAILED") {
      await refundAfaWalletIfNeeded(reg.id, `Supplier status: ${rawStatus}`);
    }

    return NextResponse.json({ success: true, status: mappedStatus });
  } catch (error) {
    console.error("AFA webhook error:", error);
    return NextResponse.json({ message: "Error processing AFA webhook" }, { status: 500 });
  }
}
