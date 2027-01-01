"use client";

import { useEffect, useState } from "react";
import { useSession } from "next-auth/react";
import { toast } from "react-hot-toast";
import { formatCurrency, cn } from "@/lib/utils";
import PaystackButton from "@/components/PaystackButton";
import {
  CheckCircle2,
  Clock,
  XCircle,
  Sparkles,
  Wallet,
  CreditCard,
  ShieldCheck,
  UserCheck,
} from "lucide-react";

interface AfaConfig {
  enabled: boolean;
  userPrice: number;
  agentPrice: number;
  supplierCost: number;
}

interface AfaRegistrationRecord {
  id: string;
  fullName: string;
  phoneNumber: string;
  idNumber: string;
  region: string;
  town: string;
  amount: string | number;
  status: string;
  supplierRegId?: string | null;
  failureReason?: string | null;
  createdAt: string;
}

const GHANA_REGIONS = [
  "Greater Accra",
  "Ashanti",
  "Western",
  "Western North",
  "Central",
  "Eastern",
  "Volta",
  "Oti",
  "Northern",
  "Savannah",
  "North East",
  "Upper East",
  "Upper West",
  "Bono",
  "Bono East",
  "Ahafo",
];

export function AfaForm({
  config,
  initialRegistrations,
}: {
  config: AfaConfig;
  initialRegistrations: AfaRegistrationRecord[];
}) {
  const { data: session } = useSession();
  const role = (session?.user as { role?: string } | undefined)?.role || "USER";
  const isAgent = role === "AGENT" || role === "ADMIN";
  const price = isAgent ? config.agentPrice : config.userPrice;

  const [fullName, setFullName] = useState("");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [idNumber, setIdNumber] = useState("");
  const [dateOfBirth, setDateOfBirth] = useState("");
  const [town, setTown] = useState("");
  const [region, setRegion] = useState("Greater Accra");
  const [occupation, setOccupation] = useState("");
  const [cropProduce, setCropProduce] = useState("");
  const [guestEmail, setGuestEmail] = useState("");

  const [userBalance, setUserBalance] = useState<number | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [registrations, setRegistrations] = useState<AfaRegistrationRecord[]>(initialRegistrations);
  const [latestSuccess, setLatestSuccess] = useState<AfaRegistrationRecord | null>(null);

  useEffect(() => {
    if (!session) return;
    fetch("/api/user/balance")
      .then((res) => res.json())
      .then((data) => {
        if (data && typeof data.balance === "number") {
          setUserBalance(data.balance);
        }
      })
      .catch(() => {});
  }, [session]);

  const sanitizedPhone = phoneNumber.replace(/\D/g, "");
  const isPhoneValid = /^(02|05)\d{8}$/.test(sanitizedPhone);
  const effectiveEmail = session?.user?.email || guestEmail.trim() || `${sanitizedPhone || "customer"}@jeilinks.com`;

  const isFormValid =
    fullName.trim().length >= 3 &&
    isPhoneValid &&
    idNumber.trim().length >= 5 &&
    /^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth) &&
    town.trim().length > 0 &&
    region.trim().length > 0 &&
    occupation.trim().length > 0 &&
    cropProduce.trim().length > 0;

  const refreshHistory = async () => {
    try {
      const res = await fetch("/api/afa");
      const data = await res.json();
      if (Array.isArray(data.registrations)) {
        setRegistrations(data.registrations);
      }
    } catch {
      // ignore
    }
  };

  const resetForm = () => {
    setFullName("");
    setPhoneNumber("");
    setIdNumber("");
    setDateOfBirth("");
    setTown("");
    setOccupation("");
    setCropProduce("");
  };

  const handleWalletSubmit = async () => {
    if (!isFormValid) {
      toast.error("Please fill in all required AFA registration fields correctly.");
      return;
    }

    setIsLoading(true);
    try {
      const res = await fetch("/api/afa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          paymentMethod: "WALLET",
          fullName: fullName.trim(),
          phoneNumber: sanitizedPhone,
          idNumber: idNumber.trim(),
          dateOfBirth,
          town: town.trim(),
          region,
          occupation: occupation.trim(),
          cropProduce: cropProduce.trim(),
        }),
      });

      const data = await res.json();
      if (res.ok && data.registration) {
        setLatestSuccess(data.registration);
        toast.success("AFA registration submitted successfully!");
        resetForm();
        refreshHistory();
        fetch("/api/user/balance")
          .then((r) => r.json())
          .then((d) => {
            if (d && typeof d.balance === "number") setUserBalance(d.balance);
          })
          .catch(() => {});
      } else {
        toast.error(data.message || "AFA registration failed.");
        refreshHistory();
      }
    } catch {
      toast.error("Network error submitting AFA registration.");
    } finally {
      setIsLoading(false);
    }
  };

  const handlePaystackSuccess = async (ref: { reference: string }) => {
    setIsLoading(true);
    const toastId = toast.loading("Confirming payment and submitting AFA registration...");
    try {
      const res = await fetch("/api/afa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          paymentMethod: "PAYSTACK",
          paymentRef: ref.reference,
        }),
      });

      const data = await res.json();
      if (res.ok && data.registration) {
        setLatestSuccess(data.registration);
        toast.success("Payment verified! AFA registration submitted.", { id: toastId });
        resetForm();
        refreshHistory();
      } else {
        toast.error(data.message || "Could not complete AFA registration.", { id: toastId });
        refreshHistory();
      }
    } catch {
      toast.error("Network error confirming payment.", { id: toastId });
    } finally {
      setIsLoading(false);
    }
  };

  if (!config.enabled) {
    return (
      <div className="bg-white border rounded-3xl p-10 text-center space-y-3 shadow-sm">
        <UserCheck className="h-12 w-12 text-muted-foreground mx-auto" />
        <h1 className="text-2xl font-black font-outfit">MTN AFA Registration</h1>
        <p className="text-muted-foreground">
          AFA registration is currently unavailable. Please check back shortly.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {/* Header Banner */}
      <div className="bg-gradient-to-br from-amber-500 via-yellow-500 to-orange-500 text-black rounded-3xl p-6 md:p-8 shadow-xl">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-2">
            <div className="inline-flex items-center space-x-2 bg-black/10 px-3 py-1 rounded-full text-xs font-black uppercase tracking-widest">
              <Sparkles className="h-3.5 w-3.5" />
              <span>Special Offer • Automated</span>
            </div>
            <h1 className="text-3xl md:text-4xl font-black font-outfit tracking-tight">
              MTN AFA Registration
            </h1>
            <p className="text-sm md:text-base text-black/80 max-w-xl font-medium">
              Register your MTN SIM for AFA talktime and special discounted bundles. Instant automated submission.
            </p>
          </div>
          <div className="bg-black text-white rounded-2xl px-6 py-4 text-center shrink-0">
            <div className="text-[10px] font-black uppercase tracking-widest text-amber-400">
              {isAgent ? "Agent Price" : "Registration Fee"}
            </div>
            <div className="text-3xl font-black font-outfit mt-1">{formatCurrency(price)}</div>
            {!isAgent && config.agentPrice < config.userPrice && (
              <div className="text-[11px] text-white/70 mt-1">
                Agents pay {formatCurrency(config.agentPrice)}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Latest Success Card */}
      {latestSuccess && (
        <div className="bg-green-50 border border-green-200 rounded-3xl p-6 flex items-start space-x-4">
          <CheckCircle2 className="h-6 w-6 text-green-600 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <h3 className="font-bold text-green-900">AFA Registration Submitted!</h3>
            <p className="text-sm text-green-800">
              Registration for <strong>{latestSuccess.fullName}</strong> ({latestSuccess.phoneNumber}) is{" "}
              <span className="font-bold uppercase">{latestSuccess.status}</span>.
              {latestSuccess.supplierRegId && (
                <span className="block text-xs text-green-700 mt-1">
                  Reference ID: {latestSuccess.supplierRegId}
                </span>
              )}
            </p>
          </div>
        </div>
      )}

      {/* Registration Form */}
      <div className="bg-white border rounded-3xl p-6 md:p-8 shadow-sm space-y-6">
        <div className="flex items-center justify-between border-b pb-4">
          <div>
            <h2 className="text-xl font-black font-outfit">Applicant Details</h2>
            <p className="text-xs text-muted-foreground">
              Ensure all details match the applicant&apos;s Ghana Card to avoid rejection.
            </p>
          </div>
          <ShieldCheck className="h-6 w-6 text-primary shrink-0" />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div className="space-y-1.5">
            <label className="text-xs font-black uppercase tracking-widest text-muted-foreground">
              Full Name *
            </label>
            <input
              type="text"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="e.g. Kwame Mensah"
              className="w-full bg-background border rounded-xl px-4 py-3 text-sm focus:ring-2 focus:ring-primary/20 outline-none"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-black uppercase tracking-widest text-muted-foreground">
              MTN Phone Number *
            </label>
            <input
              type="tel"
              value={phoneNumber}
              onChange={(e) => setPhoneNumber(e.target.value)}
              placeholder="e.g. 0241234567"
              className="w-full bg-background border rounded-xl px-4 py-3 text-sm focus:ring-2 focus:ring-primary/20 outline-none"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-black uppercase tracking-widest text-muted-foreground">
              Ghana Card / ID Number *
            </label>
            <input
              type="text"
              value={idNumber}
              onChange={(e) => setIdNumber(e.target.value)}
              placeholder="e.g. GHA-123456789-0"
              className="w-full bg-background border rounded-xl px-4 py-3 text-sm focus:ring-2 focus:ring-primary/20 outline-none"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-black uppercase tracking-widest text-muted-foreground">
              Date of Birth *
            </label>
            <input
              type="date"
              value={dateOfBirth}
              onChange={(e) => setDateOfBirth(e.target.value)}
              className="w-full bg-background border rounded-xl px-4 py-3 text-sm focus:ring-2 focus:ring-primary/20 outline-none"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-black uppercase tracking-widest text-muted-foreground">
              Town / City *
            </label>
            <input
              type="text"
              value={town}
              onChange={(e) => setTown(e.target.value)}
              placeholder="e.g. Accra"
              className="w-full bg-background border rounded-xl px-4 py-3 text-sm focus:ring-2 focus:ring-primary/20 outline-none"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-black uppercase tracking-widest text-muted-foreground">
              Region *
            </label>
            <select
              value={region}
              onChange={(e) => setRegion(e.target.value)}
              className="w-full bg-background border rounded-xl px-4 py-3 text-sm focus:ring-2 focus:ring-primary/20 outline-none"
            >
              {GHANA_REGIONS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-black uppercase tracking-widest text-muted-foreground">
              Occupation *
            </label>
            <input
              type="text"
              value={occupation}
              onChange={(e) => setOccupation(e.target.value)}
              placeholder="e.g. Farmer, Trader, Teacher"
              className="w-full bg-background border rounded-xl px-4 py-3 text-sm focus:ring-2 focus:ring-primary/20 outline-none"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-black uppercase tracking-widest text-muted-foreground">
              Crop Produce *
            </label>
            <input
              type="text"
              value={cropProduce}
              onChange={(e) => setCropProduce(e.target.value)}
              placeholder="e.g. Maize, Cocoa, Cassava"
              className="w-full bg-background border rounded-xl px-4 py-3 text-sm focus:ring-2 focus:ring-primary/20 outline-none"
            />
          </div>

          {!session && (
            <div className="space-y-1.5 md:col-span-2">
              <label className="text-xs font-black uppercase tracking-widest text-muted-foreground">
                Email Address (for receipt, optional)
              </label>
              <input
                type="email"
                value={guestEmail}
                onChange={(e) => setGuestEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full bg-background border rounded-xl px-4 py-3 text-sm focus:ring-2 focus:ring-primary/20 outline-none"
              />
            </div>
          )}
        </div>

        {/* Payment Actions */}
        <div className="pt-4 border-t flex flex-col sm:flex-row gap-3">
          {session && (
            <button
              type="button"
              disabled={!isFormValid || isLoading}
              onClick={handleWalletSubmit}
              className="flex-1 flex items-center justify-center space-x-2 bg-primary text-primary-foreground py-3.5 px-6 rounded-2xl font-bold text-sm disabled:opacity-50 hover:brightness-110 active:scale-[0.99] transition-all shadow-lg shadow-primary/20"
            >
              <Wallet className="h-4 w-4" />
              <span>
                {isLoading
                  ? "Submitting..."
                  : `Pay ${formatCurrency(price)} with Wallet${
                      userBalance !== null ? ` (Bal: ${formatCurrency(userBalance)})` : ""
                    }`}
              </span>
            </button>
          )}

          <div className="flex-1">
            <PaystackButton
              email={effectiveEmail}
              amount={price}
              disabled={!isFormValid || isLoading}
              onSuccess={handlePaystackSuccess}
              onClose={() => {}}
              label={`Pay ${formatCurrency(price)} via MoMo / Card`}
              metadata={{
                type: "AFA_REGISTRATION",
                fullName: fullName.trim(),
                phoneNumber: sanitizedPhone,
                idNumber: idNumber.trim(),
                dateOfBirth,
                town: town.trim(),
                region,
                occupation: occupation.trim(),
                cropProduce: cropProduce.trim(),
              }}
              className={cn(
                "w-full flex items-center justify-center space-x-2 py-3.5 px-6 rounded-2xl font-bold text-sm transition-all disabled:opacity-50",
                session
                  ? "bg-secondary text-foreground hover:bg-secondary/80 border"
                  : "bg-primary text-primary-foreground hover:brightness-110 shadow-lg shadow-primary/20"
              )}
            />
          </div>
        </div>
        <p className="text-[11px] text-muted-foreground flex items-center gap-1.5">
          <CreditCard className="h-3.5 w-3.5 shrink-0" />
          <span>Wallet payments are automatically refunded if the network rejects the registration.</span>
        </p>
      </div>

      {/* User History */}
      {session && registrations.length > 0 && (
        <div className="bg-white border rounded-3xl p-6 shadow-sm space-y-4">
          <h2 className="text-lg font-black font-outfit">Your AFA Registrations</h2>
          <div className="divide-y">
            {registrations.map((reg) => (
              <div key={reg.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <div className="font-bold text-sm">
                    {reg.fullName} — <span className="text-primary">{reg.phoneNumber}</span>
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {reg.idNumber} • {reg.town}, {reg.region} • {new Date(reg.createdAt).toLocaleString()}
                  </div>
                  {reg.failureReason && (
                    <div className="text-xs text-red-600 mt-0.5">{reg.failureReason}</div>
                  )}
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-bold text-sm">{formatCurrency(Number(reg.amount))}</span>
                  <span
                    className={cn(
                      "inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-black uppercase",
                      reg.status === "COMPLETED"
                        ? "bg-green-100 text-green-700"
                        : reg.status === "FAILED"
                        ? "bg-red-100 text-red-700"
                        : "bg-amber-100 text-amber-700"
                    )}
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
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
