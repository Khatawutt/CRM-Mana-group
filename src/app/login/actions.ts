"use server";

import { AuthError } from "next-auth";
import { signIn, signOut } from "@/auth";

export async function loginAction(_prev: string | null, formData: FormData) {
  try {
    await signIn("credentials", {
      email: String(formData.get("email") ?? ""),
      password: String(formData.get("password") ?? ""),
      redirectTo: "/",
    });
    return null;
  } catch (e) {
    if (e instanceof AuthError) return "อีเมลหรือรหัสผ่านไม่ถูกต้อง";
    throw e; // redirect on success is thrown as an error and must bubble up
  }
}

export async function logoutAction() {
  await signOut({ redirectTo: "/login" });
}
