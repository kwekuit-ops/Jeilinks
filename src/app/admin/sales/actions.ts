"use server";

import prisma from "@/lib/prisma";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";

export interface UserProfitSummary {
  userKey: string;
  userId: string | null;
  name: string;
  email: string;
  role: string;
  orderCount: number;
  totalRevenue: number;
  totalCost: number;
  totalCommission: number;
  netProfit: number;
  agentStoreSales: number;
  agentCommissionEarned: number;
}

export async function getSalesReport(startDate?: Date, endDate?: Date) {
  const session = await getServerSession(authOptions);
  if ((session?.user as any)?.role !== "ADMIN") {
    throw new Error("Unauthorized");
  }

  const where: any = {
    status: { in: ["PROCESSING", "COMPLETED"] },
  };

  if (startDate || endDate) {
    where.createdAt = {};
    if (startDate) {
      where.createdAt.gte = startDate;
    }
    if (endDate) {
      const end = new Date(endDate);
      end.setHours(23, 59, 59, 999);
      where.createdAt.lte = end;
    }
  }

  const orders = await prisma.order.findMany({
    where,
    include: {
      bundle: true,
      user: {
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
        },
      },
    },
    orderBy: {
      createdAt: "desc",
    },
  });

  const agentIds = Array.from(
    new Set(orders.map((o) => o.agentId).filter((id): id is string => Boolean(id)))
  );
  const agents = agentIds.length
    ? await prisma.user.findMany({
        where: { id: { in: agentIds } },
        select: { id: true, name: true, email: true, role: true },
      })
    : [];
  const agentById = new Map(agents.map((a) => [a.id, a]));

  const userMap = new Map<string, UserProfitSummary>();

  const getOrCreateUser = (
    key: string,
    info: { userId: string | null; name: string; email: string; role: string }
  ) => {
    let entry = userMap.get(key);
    if (!entry) {
      entry = {
        userKey: key,
        userId: info.userId,
        name: info.name,
        email: info.email,
        role: info.role,
        orderCount: 0,
        totalRevenue: 0,
        totalCost: 0,
        totalCommission: 0,
        netProfit: 0,
        agentStoreSales: 0,
        agentCommissionEarned: 0,
      };
      userMap.set(key, entry);
    }
    return entry;
  };

  const stats = orders.reduce(
    (acc, order) => {
      const revenue = Number(order.amount);
      const commission = Number(order.commissionEarned || 0);
      const cost = Number(order.bundle?.supplierPrice || 0);
      const profit = revenue - commission - cost;

      const buyerKey = order.userId || "GUEST";
      const buyerEntry = getOrCreateUser(buyerKey, {
        userId: order.userId || null,
        name: order.user?.name || "Guest Customers",
        email: order.user?.email || "No account",
        role: order.user?.role || "GUEST",
      });

      buyerEntry.orderCount += 1;
      buyerEntry.totalRevenue += revenue;
      buyerEntry.totalCost += cost;
      buyerEntry.totalCommission += commission;
      buyerEntry.netProfit += profit;

      if (order.agentId) {
        const agent = agentById.get(order.agentId);
        if (agent) {
          const agentEntry = getOrCreateUser(order.agentId, {
            userId: agent.id,
            name: agent.name || "Agent",
            email: agent.email || "",
            role: agent.role || "AGENT",
          });
          agentEntry.agentStoreSales += 1;
          agentEntry.agentCommissionEarned += commission;
        }
      }

      return {
        totalRevenue: acc.totalRevenue + revenue,
        totalCost: acc.totalCost + cost,
        totalProfit: acc.totalProfit + profit,
        totalCommission: acc.totalCommission + commission,
        orderCount: acc.orderCount + 1,
      };
    },
    { totalRevenue: 0, totalCost: 0, totalProfit: 0, totalCommission: 0, orderCount: 0 }
  );

  const userProfits = Array.from(userMap.values()).sort(
    (a, b) => b.netProfit - a.netProfit
  );

  return {
    orders: JSON.parse(JSON.stringify(orders)),
    stats,
    userProfits,
  };
}
