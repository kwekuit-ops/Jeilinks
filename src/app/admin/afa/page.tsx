import prisma from "@/lib/prisma";
import { formatCurrency } from "@/lib/utils";
import { CheckCircle2, Clock, XCircle, UserCheck } from "lucide-react";

export const dynamic = "force-dynamic";

export default async function AdminAfaPage() {
  const registrations = await prisma.afaRegistration.findMany({
    orderBy: { createdAt: "desc" },
    take: 100,
    include: {
      user: { select: { name: true, email: true } },
    },
  });

  const completed = registrations.filter((r) => r.status === "COMPLETED");
  const totalRevenue = registrations
    .filter((r) => r.status !== "FAILED")
    .reduce((sum, r) => sum + Number(r.amount), 0);
  const totalProfit = registrations
    .filter((r) => r.status !== "FAILED")
    .reduce((sum, r) => sum + (Number(r.amount) - Number(r.supplierCost)), 0);

  return (
    <div className="space-y-8 animate-in">
      <div>
        <h1 className="text-3xl font-bold font-outfit">AFA Registrations</h1>
        <p className="text-muted-foreground">
          Monitor automated MTN AFA registrations submitted via JustBuyGH
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        <div className="bg-card border rounded-2xl p-5">
          <div className="text-xs font-black uppercase tracking-widest text-muted-foreground">Total Requests</div>
          <div className="text-2xl font-black font-outfit mt-1">{registrations.length}</div>
        </div>
        <div className="bg-card border rounded-2xl p-5">
          <div className="text-xs font-black uppercase tracking-widest text-muted-foreground">Completed</div>
          <div className="text-2xl font-black font-outfit text-green-600 mt-1">{completed.length}</div>
        </div>
        <div className="bg-card border rounded-2xl p-5">
          <div className="text-xs font-black uppercase tracking-widest text-muted-foreground">Revenue</div>
          <div className="text-2xl font-black font-outfit mt-1">{formatCurrency(totalRevenue)}</div>
        </div>
        <div className="bg-card border rounded-2xl p-5">
          <div className="text-xs font-black uppercase tracking-widest text-muted-foreground">Est. Profit</div>
          <div className="text-2xl font-black font-outfit text-primary mt-1">{formatCurrency(totalProfit)}</div>
        </div>
      </div>

      <div className="bg-card border rounded-2xl overflow-hidden">
        {registrations.length === 0 ? (
          <div className="p-12 text-center text-muted-foreground space-y-2">
            <UserCheck className="h-10 w-10 mx-auto opacity-40" />
            <p>No AFA registrations yet.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/40 border-b text-xs uppercase font-black text-muted-foreground">
                <tr>
                  <th className="text-left px-4 py-3">Applicant</th>
                  <th className="text-left px-4 py-3">ID & Location</th>
                  <th className="text-left px-4 py-3">Payment</th>
                  <th className="text-left px-4 py-3">Supplier Ref</th>
                  <th className="text-left px-4 py-3">Status</th>
                  <th className="text-left px-4 py-3">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {registrations.map((reg) => (
                  <tr key={reg.id} className="hover:bg-muted/20">
                    <td className="px-4 py-3">
                      <div className="font-bold">{reg.fullName}</div>
                      <div className="text-xs text-primary font-semibold">{reg.phoneNumber}</div>
                      <div className="text-[11px] text-muted-foreground">
                        {reg.occupation} • {reg.cropProduce}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-mono text-xs">{reg.idNumber}</div>
                      <div className="text-xs text-muted-foreground">
                        {reg.town}, {reg.region}
                      </div>
                      <div className="text-[11px] text-muted-foreground">DOB: {reg.dateOfBirth}</div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-bold">{formatCurrency(Number(reg.amount))}</div>
                      <div className="text-[11px] text-muted-foreground">
                        {reg.paymentMethod} • Cost: {formatCurrency(Number(reg.supplierCost))}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-mono text-xs">{reg.supplierRegId || "—"}</div>
                      {reg.failureReason && (
                        <div className="text-[11px] text-red-600 max-w-xs truncate" title={reg.failureReason}>
                          {reg.failureReason}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-black uppercase ${
                          reg.status === "COMPLETED"
                            ? "bg-green-100 text-green-700"
                            : reg.status === "FAILED"
                            ? "bg-red-100 text-red-700"
                            : "bg-amber-100 text-amber-700"
                        }`}
                      >
                        {reg.status === "COMPLETED" ? (
                          <CheckCircle2 className="h-3 w-3" />
                        ) : reg.status === "FAILED" ? (
                          <XCircle className="h-3 w-3" />
                        ) : (
                          <Clock className="h-3 w-3" />
                        )}
                        {reg.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground whitespace-nowrap">
                      {new Date(reg.createdAt).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
