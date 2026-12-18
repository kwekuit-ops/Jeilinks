import { NextAuthOptions } from "next-auth"
import CredentialsProvider from "next-auth/providers/credentials"
import GoogleProvider from "next-auth/providers/google"
import prisma from "@/lib/prisma"
import { PrismaAdapter } from "@auth/prisma-adapter"
import bcrypt from "bcryptjs"

export const authOptions: NextAuthOptions = {
  adapter: PrismaAdapter(prisma) as any,
  session: {
    strategy: "jwt",
  },
  providers: [
    GoogleProvider({
      clientId: process.env.GOOGLE_CLIENT_ID || "",
      clientSecret: process.env.GOOGLE_CLIENT_SECRET || "",
    }),
    CredentialsProvider({
      name: "Credentials",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" }
      },
      async authorize(credentials) {
        const rawEmail = credentials?.email?.trim().toLowerCase();
        const rawPassword = credentials?.password?.trim();

        if (!rawEmail || !rawPassword) return null;

        const user = await prisma.user.findFirst({
          where: {
            OR: [
              { email: rawEmail },
              { phone: credentials?.email?.trim() }
            ]
          }
        });

        if (!user || !user.password) return null;

        const isValid = await bcrypt.compare(rawPassword, user.password);

        if (!isValid) return null;

        return {
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role,
        }
      }
    })
  ],
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.id = user.id
        token.role = (user as any).role
      }
      return token
    },
    async session({ session, token }) {
      if (token && session.user) {
        (session.user as any).id = token.id;
        // M8 FIX: Always pull the live role from DB so:
        // (a) newly upgraded agents see agent pricing without re-logging in, and
        // (b) demoted users lose privileges on the next request.
        try {
          const dbUser = await prisma.user.findUnique({
            where: { id: token.id as string },
            select: { role: true, agentExpiry: true }
          });

          if (dbUser?.role === "AGENT" && dbUser.agentExpiry && new Date() > new Date(dbUser.agentExpiry)) {
            await prisma.user.update({
              where: { id: token.id as string },
              data: { role: "USER" }
            });
            (session.user as any).role = "USER";
          } else {
            (session.user as any).role = dbUser?.role ?? token.role;
          }
        } catch {
          // Fallback to token role if DB is unavailable
          (session.user as any).role = token.role;
        }
      }
      return session
    }
  },
  pages: {
    signIn: "/login",
  },
  secret: process.env.NEXTAUTH_SECRET,
}
