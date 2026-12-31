"use client";

import { useState, useMemo } from "react";
import { getSalesReport, UserProfitSummary } from "./actions";
import { formatCurrency, cn } from "@/lib/utils";
import {
  Calendar,
  TrendingUp,
  ArrowDownRight,
  DollarSign,
  ShoppingCart,
  Filter,
  Users,
  Search,
  X,
} from "lucide-react";

export default function SalesClient({ initialData }: { initialData: any }) {
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [data, setData] = useState(initialData);
  const [loading, setLoading] = useState(false);

  const [userSearch, setUserSearch] = useState("");
  const [userSort, setUserSort] = useState<"netProfit" | "agentCommission" | "revenue" | "orders">("netProfit");
  const [selectedUserKey, setSelectedUserKey] = useState<string | null>(null);

  const handleFilter = async () => {
    setLoading(true);
    try {
      const result = await getSalesReport(
        startDate ? new Date(startDate) : undefined,
        endDate ? new Date(endDate) : undefined
      );
      setData(result);
      setSelectedUserKey(null);
    } catch (error) {
      console.error(error);
    } finally {
      setLoading(false);
    }
  };

  const userProfits: UserProfitSummary[] = useMemo(() => {
    const list: UserProfitSummary[] = data.userProfits || [];
    const q = userSearch.trim().toLowerCase();
    return list
      .filter(
        (u) =>
          !q ||
          u.name.toLowerCase().includes(q) ||
          u.email.toLowerCase().includes(q) ||
          u.role.toLowerCase().includes(q)
      )
      .sort((a, b) => {
        if (userSort === "agentCommission") return b.agentCommissionEarned - a.agentCommissionEarned;
        if (userSort === "revenue") return b.totalRevenue - a.totalRevenue;
        if (userSort === "orders") return b.orderCount - a.orderCount;
        return b.netProfit - a.netProfit;
      });
  }, [data.userProfits, userSearch, userSort]);

  const filteredOrders = useMemo(() => {
    const orders: any[] = data.orders || [];
    if (!selectedUserKey) return orders;
    if (selectedUserKey === "GUEST") {
      return orders.filter((o) => !o.userId);
    }
    return orders.filter((o) => o.userId === selectedUserKey || o.agentId === selectedUserKey);
  }, [data.orders, selectedUserKey]);

  const selectedUserObj = useMemo(
    () => (data.userProfits || []).find((u: UserProfitSummary) => u.userKey === selectedUserKey),
    [data.userProfits, selectedUserKey]
  );

  return (
    <div className="space-y-8 animate-in">
      <header className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-black font-outfit">Sales & Profits</h1>
          <p className="text-muted-foreground">Track your business performance, margins, and per-user profits.</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center space-x-2 bg-card border rounded-xl px-3 py-2 shadow-sm">
            <Calendar className="h-4 w-4 text-muted-foreground" />
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="bg-transparent border-none text-sm focus:ring-0 outline-none"
            />
            <span className="text-muted-foreground">to</span>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="bg-transparent border-none text-sm focus:ring-0 outline-none"
            />
          </div>
          <button
            onClick={handleFilter}
            disabled={loading}
            className="bg-primary text-white px-4 py-2 rounded-xl font-bold text-sm flex items-center space-x-2 hover:brightness-110 disabled:opacity-50 transition-all shadow-lg shadow-primary/20"
          >
            <Filter className="h-4 w-4" />
            <span>{loading ? "Filtering..." : "Filter"}</span>
          </button>
        </div>
      </header>

      {/* Stats Grid */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
        <div className="glass p-6 rounded-3xl border border-border/50 shadow-sm">
          <div className="flex items-center justify-between mb-4">
            <div className="p-2 bg-blue-100 text-blue-600 rounded-xl">
              <DollarSign className="h-5 w-5" />
            </div>
            <span className="text-[10px] font-black uppercase text-blue-600 bg-blue-50 px-2 py-0.5 rounded">Revenue</span>
          </div>
          <h3 className="text-2xl font-black font-outfit">{formatCurrency(data.stats.totalRevenue.toString())}</h3>
          <p className="text-xs text-muted-foreground mt-1">Total incoming payments</p>
        </div>

        <div className="glass p-6 rounded-3xl border border-border/50 shadow-sm">
          <div className="flex items-center justify-between mb-4">
            <div className="p-2 bg-red-100 text-red-600 rounded-xl">
              <ArrowDownRight className="h-5 w-5" />
            </div>
            <span className="text-[10px] font-black uppercase text-red-600 bg-red-50 px-2 py-0.5 rounded">Cost</span>
          </div>
          <h3 className="text-2xl font-black font-outfit">{formatCurrency(data.stats.totalCost.toString())}</h3>
          <p className="text-xs text-muted-foreground mt-1">Total supplier expenses</p>
        </div>

        <div className="glass p-6 rounded-3xl border border-primary/20 shadow-xl shadow-primary/5 ring-2 ring-primary/5">
          <div className="flex items-center justify-between mb-4">
            <div className="p-2 bg-green-100 text-green-600 rounded-xl">
              <TrendingUp className="h-5 w-5" />
            </div>
            <span className="text-[10px] font-black uppercase text-green-600 bg-green-50 px-2 py-0.5 rounded">Net Profit</span>
          </div>
          <h3 className="text-2xl font-black font-outfit text-green-600">{formatCurrency(data.stats.totalProfit.toString())}</h3>
          <p className="text-xs text-muted-foreground mt-1">Your take-home margin</p>
        </div>

        <div className="glass p-6 rounded-3xl border border-border/50 shadow-sm">
          <div className="flex items-center justify-between mb-4">
            <div className="p-2 bg-purple-100 text-purple-600 rounded-xl">
              <ShoppingCart className="h-5 w-5" />
            </div>
            <span className="text-[10px] font-black uppercase text-purple-600 bg-purple-50 px-2 py-0.5 rounded">Orders</span>
          </div>
          <h3 className="text-2xl font-black font-outfit">{data.stats.orderCount}</h3>
          <p className="text-xs text-muted-foreground mt-1">Successfully delivered</p>
        </div>
      </div>

      {/* Profit by User Breakdown */}
      <div className="glass rounded-3xl border border-border/50 overflow-hidden shadow-xl shadow-black/5">
        <div className="p-6 border-b border-border/50 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center space-x-3">
            <div className="p-2 bg-primary/10 text-primary rounded-xl">
              <Users className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-bold font-outfit text-lg">Profit by User</h2>
              <p className="text-xs text-muted-foreground">
                Click any user to filter the order history below.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <input
                type="text"
                placeholder="Search user..."
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                className="pl-9 pr-8 py-2 rounded-xl border border-border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 w-48"
              />
              {userSearch && (
                <button
                  onClick={() => setUserSearch("")}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <select
              value={userSort}
              onChange={(e) => setUserSort(e.target.value as any)}
              className="px-3 py-2 rounded-xl border border-border bg-background text-sm font-medium text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/30 cursor-pointer"
            >
              <option value="netProfit">Highest Platform Profit</option>
              <option value="agentCommission">Highest Agent Profit</option>
              <option value="revenue">Highest Revenue</option>
              <option value="orders">Most Orders</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-muted/30 text-[10px] font-black uppercase tracking-widest text-muted-foreground">
                <th className="px-6 py-4">User</th>
                <th className="px-6 py-4 text-center">Orders</th>
                <th className="px-6 py-4">Revenue</th>
                <th className="px-6 py-4">Cost</th>
                <th className="px-6 py-4">Agent Profit</th>
                <th className="px-6 py-4 text-right">Platform Profit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/50">
              {userProfits.map((u) => {
                const isSelected = selectedUserKey === u.userKey;
                return (
                  <tr
                    key={u.userKey}
                    onClick={() => setSelectedUserKey(isSelected ? null : u.userKey)}
                    className={cn(
                      "cursor-pointer transition-colors text-sm",
                      isSelected ? "bg-primary/10" : "hover:bg-muted/20"
                    )}
                  >
                    <td className="px-6 py-4">
                      <div className="flex items-center space-x-2">
                        <span className="font-bold">{u.name}</span>
                        <span
                          className={cn(
                            "px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider",
                            u.role === "ADMIN"
                              ? "bg-red-100 text-red-600"
                              : u.role === "AGENT"
                                ? "bg-indigo-100 text-indigo-600"
                                : "bg-slate-100 text-slate-600"
                          )}
                        >
                          {u.role}
                        </span>
                      </div>
                      <p className="text-[11px] text-muted-foreground">{u.email}</p>
                    </td>
                    <td className="px-6 py-4 text-center font-bold">
                      {u.orderCount}
                      {u.agentStoreSales > 0 && (
                        <p className="text-[10px] font-normal text-indigo-600">
                          +{u.agentStoreSales} store
                        </p>
                      )}
                    </td>
                    <td className="px-6 py-4 font-bold">
                      {formatCurrency(u.totalRevenue.toFixed(2))}
                    </td>
                    <td className="px-6 py-4 text-muted-foreground">
                      {formatCurrency(u.totalCost.toFixed(2))}
                    </td>
                    <td className="px-6 py-4 font-bold text-indigo-600">
                      {u.agentCommissionEarned > 0
                        ? formatCurrency(u.agentCommissionEarned.toFixed(2))
                        : "—"}
                    </td>
                    <td
                      className={cn(
                        "px-6 py-4 text-right font-black",
                        u.netProfit >= 0 ? "text-green-600" : "text-red-500"
                      )}
                    >
                      {formatCurrency(u.netProfit.toFixed(2))}
                    </td>
                  </tr>
                );
              })}

              {userProfits.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-6 py-12 text-center text-muted-foreground text-sm">
                    No user profit data found for this period.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Orders Table */}
      <div className="glass rounded-3xl border border-border/50 overflow-hidden shadow-xl shadow-black/5">
        <div className="p-6 border-b border-border/50 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-bold font-outfit">
            Detailed History
            {selectedUserObj && (
              <span className="ml-2 text-xs font-semibold text-primary">
                ({selectedUserObj.name})
              </span>
            )}
          </h2>
          {selectedUserKey && (
            <button
              onClick={() => setSelectedUserKey(null)}
              className="inline-flex items-center space-x-1 text-xs font-bold bg-primary/10 text-primary px-3 py-1.5 rounded-full hover:bg-primary/20 transition-colors"
            >
              <span>Show All Users</span>
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-muted/30 text-[10px] font-black uppercase tracking-widest text-muted-foreground">
                <th className="px-6 py-4">Date</th>
                <th className="px-6 py-4">User</th>
                <th className="px-6 py-4">Bundle</th>
                <th className="px-6 py-4">Revenue</th>
                <th className="px-6 py-4">Cost</th>
                <th className="px-6 py-4 text-right">Profit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/50">
              {filteredOrders.map((order: any) => {
                const revenue = Number(order.amount);
                const commission = Number(order.commissionEarned || 0);
                const cost = Number(order.bundle?.supplierPrice || 0);
                const profit = revenue - commission - cost;

                return (
                  <tr key={order.id} className="hover:bg-muted/20 transition-colors text-sm">
                    <td className="px-6 py-4 whitespace-nowrap">
                      <p className="font-bold">{new Date(order.createdAt).toLocaleDateString()}</p>
                      <p className="text-[10px] text-muted-foreground">
                        {new Date(order.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                      </p>
                    </td>
                    <td className="px-6 py-4">
                      <p className="font-medium">{order.user?.name || "Guest"}</p>
                      <p className="text-[10px] text-muted-foreground">{order.phone}</p>
                    </td>
                    <td className="px-6 py-4">
                      <div className="flex items-center space-x-2">
                        <span className="px-2 py-0.5 bg-primary/10 text-primary rounded text-[10px] font-bold uppercase">
                          {order.bundle?.network || "Data"}
                        </span>
                        <span className="font-medium">{order.bundle?.size || "Bundle"}</span>
                      </div>
                    </td>
                    <td className="px-6 py-4 font-bold">
                      {formatCurrency(revenue.toString())}
                    </td>
                    <td className="px-6 py-4 text-muted-foreground">
                      {formatCurrency(cost.toString())}
                    </td>
                    <td
                      className={cn(
                        "px-6 py-4 text-right font-black",
                        profit >= 0 ? "text-green-600" : "text-red-500"
                      )}
                    >
                      {formatCurrency(profit.toFixed(2))}
                    </td>
                  </tr>
                );
              })}

              {filteredOrders.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-6 py-12 text-center text-muted-foreground">
                    No sales records found for this period.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
