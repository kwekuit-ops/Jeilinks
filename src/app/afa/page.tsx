import prisma from "@/lib/prisma";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { getAfaConfig } from "@/lib/afa";
import { AfaForm } from "./AfaForm";
import { Metadata } from "next";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "MTN AFA Registration - JEILINKS",
  description: "Register your MTN SIM for AFA talktime and discounted data bundles instantly.",
};

export default async function AfaPage() {
  const session = await getServerSession(authOptions);
  const userId = (session?.user as { id?: string } | undefined)?.id || null;

  const [config, registrations] = await Promise.all([
    getAfaConfig(),
    userId
      ? prisma.afaRegistration.findMany({
          where: { userId },
          orderBy: { createdAt: "desc" },
          take: 20,
        })
      : Promise.resolve([]),
  ]);

  return (
    <div className="min-h-screen bg-slate-50/50 py-8 px-4 pb-28">
      <div className="max-w-4xl mx-auto">
        <AfaForm
          config={config}
          initialRegistrations={JSON.parse(JSON.stringify(registrations))}
        />
      </div>
    </div>
  );
}
