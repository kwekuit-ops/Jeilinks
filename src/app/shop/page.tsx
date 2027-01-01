import prisma from "@/lib/prisma";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
// Revalidate bundle list every 30 seconds — fast for users, fresh enough for admin changes
export const revalidate = 30;

import { BundleTabs } from "@/components/BundleTabs";
import { Metadata } from "next";
import Link from "next/link";
import { Sparkles, ArrowRight } from "lucide-react";
import { getNetworkSettings, filterBundlesByNetwork } from "@/lib/networkSettings";
import { getAfaConfig } from "@/lib/afa";

export const metadata: Metadata = {
  title: "Shop Data Bundles - JEILINKS",
  description: "Select your preferred data bundle and top up instantly.",
};

export default async function ShopPage() {
  const session = await getServerSession(authOptions);
  
  let bundles: any[] = [];
  try {
    const rawBundles = await prisma.bundle.findMany({
      where: { 
        isActive: true,
        supplierProductId: { not: null }
      },
      orderBy: [
        { network: 'asc' },
      ]
    });

    const [customPrices, networkSettings] = await Promise.all([
      session?.user ? prisma.agentBundlePrice.findMany({
        where: { agentId: (session.user as { id: string }).id }
      }) : Promise.resolve([]),
      getNetworkSettings()
    ]);

    // Helper to sort by data size numerically
    const parseSize = (size: string) => {
      const num = parseFloat(size);
      if (size.toUpperCase().includes("GB")) return num * 1024;
      if (size.toUpperCase().includes("TB")) return num * 1024 * 1024;
      return num;
    };

    bundles = rawBundles.sort((a, b) => {
      if (a.network !== b.network) return 0;
      return parseSize(a.size) - parseSize(b.size);
    }).map(bundle => {
      // Add hidden 0.1 service fee to base prices
      const baseUserPrice = Number(bundle.userPrice) + 0.1;
      const baseAgentPrice = Number(bundle.agentPrice) + 0.1;

      const custom = customPrices.find(cp => cp.bundleId === bundle.id);
      if (custom) {
        const flooredCustom = Math.max(Number(custom.customPrice), Number(bundle.agentPrice));
        return {
          ...bundle,
          userPrice: Number((flooredCustom + 0.1).toFixed(2)),
          agentPrice: Number(baseAgentPrice.toFixed(2))
        };
      }
      return {
        ...bundle,
        userPrice: baseUserPrice,
        agentPrice: baseAgentPrice
      };
    });
    
    bundles = filterBundlesByNetwork(bundles, networkSettings);

  } catch (error) {
    console.error("Shop page bundle fetch error:", error);
  }
  const afaConfig = await getAfaConfig();
  const userRole = (session?.user as { role?: string } | undefined)?.role || "USER";
  const afaDisplayPrice = userRole === "AGENT" || userRole === "ADMIN" ? afaConfig.agentPrice : afaConfig.userPrice;

  return (
    <div className="flex flex-col min-h-screen bg-slate-50/50">
      <div className="max-w-7xl mx-auto px-4 py-8 w-full pb-28 space-y-6">
        {afaConfig.enabled && (
          <Link
            href="/afa"
            className="max-w-4xl mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-gradient-to-r from-amber-500 via-yellow-500 to-orange-500 text-black rounded-3xl p-5 md:p-6 shadow-lg hover:brightness-105 transition-all"
          >
            <div className="space-y-1">
              <div className="inline-flex items-center space-x-1.5 bg-black/10 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-widest">
                <Sparkles className="h-3 w-3" />
                <span>Special Offer</span>
              </div>
              <h2 className="text-xl md:text-2xl font-black font-outfit">MTN AFA Registration</h2>
              <p className="text-xs md:text-sm text-black/80 font-medium">
                Register your MTN SIM for AFA talktime & discounted bundles — GHS {afaDisplayPrice.toFixed(2)}
              </p>
            </div>
            <div className="inline-flex items-center justify-center space-x-2 bg-black text-white px-5 py-3 rounded-2xl text-xs font-black uppercase tracking-wider shrink-0">
              <span>Register Now</span>
              <ArrowRight className="h-4 w-4" />
            </div>
          </Link>
        )}
        {bundles.length === 0 ? (
          <div className="text-center py-20">
            <p className="text-lg text-muted-foreground">No bundles available at the moment.</p>
          </div>
        ) : (
          <BundleTabs bundles={JSON.parse(JSON.stringify(bundles))} />
        )}
      </div>
    </div>
  );
}
