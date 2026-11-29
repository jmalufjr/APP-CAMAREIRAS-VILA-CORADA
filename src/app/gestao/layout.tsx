import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { AppShell } from "@/gestao/components/layout/app-shell";
import { SESSION_COOKIE, getSessionIdentity } from "@/gestao/lib/auth/session-auth.server";
import { gestaoEnabled } from "@/gestao/lib/flag";
import "@/gestao/styles/gestao-scoped.css";

export const metadata: Metadata = {
  title: "Vila Corada",
  description: "Sistema interno da Pousada Vila Corada",
  robots: { index: false, follow: false, nocache: true },
};

export const viewport: Viewport = {
  themeColor: "#35101D",
};

export default async function GestaoLayout({ children }: Readonly<{ children: ReactNode }>) {
  // segunda trava: a primeira e o proxy da area (src/gestao/proxy.ts)
  if (!gestaoEnabled()) notFound();
  const cookieStore = await cookies();
  const identity = getSessionIdentity(cookieStore.get(SESSION_COOKIE)?.value, process.env.APP_SESSION_SECRET);
  // O <div class="gestao-root"> agora e colocado pelo AppShell, que o dispensa na pagina central (/gestao).
  return <AppShell pageAccess={identity?.pageAccess ?? []} readOnly={identity?.readOnly === true}>{children}</AppShell>;
}
