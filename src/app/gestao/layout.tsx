import type { Metadata } from "next";
import type { ReactNode } from "react";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { AppSidebar } from "@/components/shared/app-sidebar";
import { menuRecolhido } from "@/lib/menu-recolhido";
import { AppShell } from "@/gestao/components/layout/app-shell";
import { getBoundSessionIdentity } from "@/gestao/lib/auth/session-auth.server";
import { gestaoEnabled } from "@/gestao/lib/flag";
import "@/gestao/styles/gestao-scoped.css";
import "@/gestao/styles/gestao-moldura.css";
import "@/gestao/styles/gestao-tema.css";

export const metadata: Metadata = {
  title: "Vila Corada",
  description: "Sistema interno da Pousada Vila Corada",
  robots: { index: false, follow: false, nocache: true },
};

export default async function GestaoLayout({ children }: Readonly<{ children: ReactNode }>) {
  // segunda trava: a primeira e o proxy da area (src/gestao/proxy.ts)
  if (!gestaoEnabled()) notFound();
  const cookieStore = await cookies();
  const identity = getBoundSessionIdentity(cookieStore.getAll());
  // Com a area desligada nada do sistema principal e EXECUTADO por este layout (o proxy ja responde 404
  // antes, e o notFound acima para aqui). O menu (AppSidebar) e importado no topo, mas so e desenhado abaixo.
  const { getCurrentProfile } = await import("@/lib/actions/session");
  const profile = await getCurrentProfile();
  if (profile.role !== "admin" || !profile.active) redirect("/");

  // Moldura do sistema principal (a mesma de src/app/(admin)/layout.tsx): o unico menu e o dele.
  // O menu fica FORA de .gestao-root, porque o CSS da area desfaz (all: revert) os estilos do
  // sistema principal ali dentro; so o conteudo das telas da area fica dentro (ver AppShell).
  return (
    <div className="flex flex-col lg:flex-row min-h-screen bg-background">
      <AppSidebar role="admin" userName={profile.name} recolhido={await menuRecolhido()} />
      <div className="flex-1 min-w-0 flex flex-col">
        <AppShell readOnly={identity?.readOnly === true}>{children}</AppShell>
      </div>
    </div>
  );
}
