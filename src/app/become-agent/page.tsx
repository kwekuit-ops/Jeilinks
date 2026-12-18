import { Metadata } from "next";
import BecomeAgentPage from "./BecomeAgentClient";
import { resolveAgentUpgradeFee } from "@/lib/pricing";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Become an Agent - JEILINKS",
  description: "Start your mobile data reselling business in Ghana. Get wholesale prices and your own branded store.",
};

export default async function Page() {
  let upgradeFee = 10;
  try {
    const resolved = await resolveAgentUpgradeFee();
    upgradeFee = resolved.fee;
  } catch {
    // Fallback to default fee if DB is temporarily unreachable
  }
  return <BecomeAgentPage upgradeFee={upgradeFee} />;
}
