import NextAuth, { type DefaultSession } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { users, type Role } from "@/db/schema";

declare module "next-auth" {
  interface Session {
    user: { id: string; role: Role; branchId: number | null } & DefaultSession["user"];
  }
  interface User {
    role?: Role;
    branchId?: number | null;
  }
}

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export const { handlers, auth, signIn, signOut } = NextAuth({
  session: { strategy: "jwt", maxAge: 60 * 60 * 12 },
  pages: { signIn: "/login" },
  providers: [
    Credentials({
      credentials: { email: {}, password: {} },
      async authorize(raw) {
        const parsed = loginSchema.safeParse(raw);
        if (!parsed.success) return null;
        const [u] = await db.select().from(users).where(eq(users.email, parsed.data.email.toLowerCase()));
        if (!u || !u.active) return null;
        if (!(await bcrypt.compare(parsed.data.password, u.passwordHash))) return null;
        return { id: String(u.id), name: u.name, email: u.email, role: u.role, branchId: u.branchId };
      },
    }),
  ],
  callbacks: {
    jwt({ token, user }) {
      if (user) {
        token.uid = user.id;
        token.role = user.role;
        token.branchId = user.branchId ?? null;
      }
      return token;
    },
    session({ session, token }) {
      session.user.id = token.uid as string;
      session.user.role = token.role as Role;
      session.user.branchId = (token.branchId as number | null) ?? null;
      return session;
    },
  },
});
