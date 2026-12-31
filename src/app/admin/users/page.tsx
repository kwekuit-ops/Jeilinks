import prisma from "@/lib/prisma";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { redirect } from "next/navigation";
import UserManagementClient from "./UserManagementClient";

export const dynamic = "force-dynamic";

export default async function AdminUsersPage() {
  const session = await getServerSession(authOptions);
  if (!session || (session.user as any).role !== "ADMIN") redirect("/");

  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);

  const [rawUsers, allOrders] = await Promise.all([
    prisma.user.findMany({
      orderBy: { createdAt: "desc" },
      include: {
        _count: {
          select: { orders: true },
        },
      },
    }),
    prisma.order.findMany({
      where: {
        status: { in: ["PROCESSING", "COMPLETED"] },
      },
      select: {
        userId: true,
        agentId: true,
        amount: true,
        commissionEarned: true,
        status: true,
        createdAt: true,
        bundle: {
          select: { supplierPrice: true },
        },
      },
    }),
  ]);

  const metricsByUser = new Map<
    string,
    {
      todayOrderCount: number;
      totalProfit: number;
      todayProfit: number;
      agentCommissionEarned: number;
    }
  >();

  const getMetrics = (id: string) => {
    let m = metricsByUser.get(id);
    if (!m) {
      m = {
        todayOrderCount: 0,
        totalProfit: 0,
        todayProfit: 0,
        agentCommissionEarned: 0,
      };
      metricsByUser.set(id, m);
    }
    return m;
  };

  for (const order of allOrders) {
    const revenue = Number(order.amount);
    const commission = Number(order.commissionEarned || 0);
    const cost = Number(order.bundle?.supplierPrice || 0);
    const profit = revenue - commission - cost;
    const isToday = new Date(order.createdAt) >= startOfToday;

    if (order.userId) {
      const m = getMetrics(order.userId);
      m.totalProfit += profit;
      if (isToday) {
        m.todayProfit += profit;
        if (order.status === "COMPLETED") {
          m.todayOrderCount += 1;
        }
      }
    }

    if (order.agentId && commission > 0) {
      const am = getMetrics(order.agentId);
      am.agentCommissionEarned += commission;
    }
  }

  const users = rawUsers
    .map((u) => {
      const m = metricsByUser.get(u.id);
      return {
        ...u,
        todayOrderCount: m?.todayOrderCount || 0,
        totalProfit: Number((m?.totalProfit || 0).toFixed(2)),
        todayProfit: Number((m?.todayProfit || 0).toFixed(2)),
        agentCommissionEarned: Number((m?.agentCommissionEarned || 0).toFixed(2)),
      };
    })
    .sort((a, b) => {
      if (b.todayOrderCount !== a.todayOrderCount) {
        return b.todayOrderCount - a.todayOrderCount;
      }
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });

  return (
    <div className="space-y-8 animate-in">
      <div className="flex justify-between items-end">
        <div>
          <h1 className="text-3xl font-bold font-outfit">User Management</h1>
          <p className="text-muted-foreground">Manage roles, balances, profits, and user accounts</p>
        </div>
      </div>

      <UserManagementClient users={JSON.parse(JSON.stringify(users))} />
    </div>
  );
}
