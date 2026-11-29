"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { signOutAction } from "@/lib/actions/auth";
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/shared/theme-toggle";
import { BrandLogo } from "@/components/shared/brand-logo";
import {
  LayoutDashboard,
  Coffee,
  ClipboardList,
  Users,
  LogOut,
  Menu,
  CalendarClock,
  Wrench,
  CalendarCheck2,
  Wine,
  Martini,
  HelpCircle,
  BookOpen,
  RefreshCw,
  Plug,
  Languages,
  Hotel,
} from "lucide-react";

interface NavItem {
  href: string;
  label: string;
  icon: React.ElementType;
  // Uso diário mais frequente no fluxo de trabalho do admin — recebe um
  // leve realce visual no menu para se destacar dos demais itens.
  frequent?: boolean;
  // Rotas que também marcam este item como ativo (o item é um módulo que
  // agrupa várias telas, cada uma com seu próprio caminho).
  matchPrefixes?: string[];
  // Só fica ativo na própria página (não nas telas que moram sob o mesmo prefixo).
  exact?: boolean;
}

const adminNav: NavItem[] = [
  { href: "/dashboard", label: "Resumo executivo", icon: LayoutDashboard, exact: true },
  {
    href: "/operacional",
    label: "Módulo operacional",
    icon: ClipboardList,
    matchPrefixes: [
      "/operacional",
      "/planejamento",
      "/chegadas-saidas",
      "/mesas",
      "/frigobar",
      "/checklists",
      "/manutencao-preventiva",
      "/historico",
      "/ocorrencias",
      "/dashboard/calendario-stays",
      "/dashboard/servicos-suites",
      "/dashboard/suites-disponiveis",
      "/dashboard/tarefas",
    ],
  },
  {
    href: "/contabil",
    label: "Módulo gerencial",
    icon: BookOpen,
    matchPrefixes: [
      "/contabil",
      "/compras",
      "/despesas",
      "/ativo-permanente",
      "/dashboard/indicadores",
      "/dashboard/ticket-medio-canais",
      "/dashboard/avaliacoes",
    ],
  },
  { href: "/sincronizacao", label: "Sincronização", icon: RefreshCw },
  { href: "/tradutor", label: "Tradutor", icon: Languages },
  { href: "/integracao", label: "Integração", icon: Plug, matchPrefixes: ["/integracao", "/dashboard/api-tokens", "/dashboard/email-envio"] },
  { href: "/usuarios", label: "Usuários", icon: Users },
  { href: "/questoes-respostas", label: "Questões e Respostas", icon: HelpCircle },
  ...(process.env.NEXT_PUBLIC_GESTAO_ENABLED === "true" ? [{ href: "/gestao", label: "Módulo de gestão", icon: Hotel, matchPrefixes: ["/gestao"] }] : []),
];

const gerenteNav: NavItem[] = [
  adminNav[0], // Resumo executivo
  adminNav[1], // Módulo operacional
  adminNav[2], // Módulo gerencial
  { href: "/sincronizacao", label: "Sincronização", icon: RefreshCw },
  { href: "/tradutor", label: "Tradutor", icon: Languages },
];

const camareiraNav: NavItem[] = [
  { href: "/tarefas", label: "Minhas suítes", icon: ClipboardList },
  { href: "/mesas", label: "Mesas do café", icon: Coffee },
  { href: "/chegadas-saidas", label: "Chegadas & saídas", icon: CalendarClock },
  { href: "/comanda", label: "Comandas de Bar da Piscina", icon: Martini },
  { href: "/bar-piscina", label: "Consumo total por suíte", icon: Wine },
  { href: "/tradutor", label: "Tradutor", icon: Languages },
];

const manutencaoNav: NavItem[] = [
  { href: "/manutencao/ocorrencias", label: "Ocorrências de Manutenção", icon: Wrench },
  { href: "/manutencao/preventiva", label: "Manutenção Preventiva", icon: CalendarCheck2 },
];

function SidebarContent({
  role,
  userName,
  onNavigate,
}: {
  role: "admin" | "camareira" | "manutencao" | "gerente";
  userName: string;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const items =
    role === "admin" ? adminNav : role === "gerente" ? gerenteNav : role === "manutencao" ? manutencaoNav : camareiraNav;

  return (
    <div className="flex flex-col h-full bg-sidebar text-sidebar-foreground">
      <div className="flex items-center gap-2 px-5 py-6">
        <BrandLogo size={32} />
        <div>
          <p className="font-heading text-base leading-none text-primary">Vila Corada</p>
          <p className="text-[11px] text-muted-foreground tracking-wide mt-1">CAMAREIRAS</p>
        </div>
      </div>

      <nav className="flex-1 min-h-0 overflow-y-auto px-3 space-y-1">
        {items.map((item) => {
          const matches = (href: string) => pathname === href || pathname.startsWith(href + "/");
          // Se outro item do mesmo menu tem um caminho mais específico que
          // também bate (ex.: "/compras/nova" dentro de "/compras"), esse
          // outro item "ganha" o realce — sem isso, "Estoque" (/compras)
          // ficaria marcado como ativo também ao visitar "Lançar Compra"
          // (/compras/nova), que é uma rota promovida ao menu principal
          // mas que continua vivendo sob o mesmo prefixo de URL.
          const moreSpecificItemMatches = items.some(
            (other) => other.href !== item.href && other.href.startsWith(item.href + "/") && matches(other.href)
          );
          const active = item.exact
            ? pathname === item.href
            : item.matchPrefixes
            ? item.matchPrefixes.some(matches)
            : matches(item.href) && !moreSpecificItemMatches;
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={onNavigate}
              className={cn(
                "flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm transition-colors",
                active
                  ? "bg-sidebar-primary text-sidebar-primary-foreground"
                  : "text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
              )}
            >
              <item.icon size={18} strokeWidth={1.75} />
              <span className="flex-1">{item.label}</span>
              {item.frequent && !active && (
                <span className="size-1.5 shrink-0 rounded-full bg-sidebar-primary/55" />
              )}
            </Link>
          );
        })}
      </nav>

      <div className="px-3 pb-5 pt-3 border-t border-sidebar-border">
        <div className="flex items-center justify-between px-3 mb-2">
          <p className="text-xs text-muted-foreground truncate">{userName}</p>
          <ThemeToggle className="size-7 -mr-1" />
        </div>
        <form action={signOutAction}>
          <button
            type="submit"
            className="w-full flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground transition-colors"
          >
            <LogOut size={18} strokeWidth={1.75} />
            Sair
          </button>
        </form>
      </div>
    </div>
  );
}

export function AppSidebar({
  role,
  userName,
}: {
  role: "admin" | "camareira" | "manutencao" | "gerente";
  userName: string;
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      {/* Mobile top bar */}
      <div className="lg:hidden sticky top-0 z-40 flex items-center justify-between border-b border-sidebar-border bg-sidebar px-4 py-3">
        <div className="flex items-center gap-2">
          <BrandLogo size={26} />
          <span className="font-heading text-base text-primary">Vila Corada</span>
        </div>
        <div className="flex items-center gap-1">
          <ThemeToggle />
          <Sheet open={open} onOpenChange={setOpen}>
            <SheetTrigger render={<Button variant="ghost" size="icon"><Menu size={20} /></Button>} />
            <SheetContent side="left" className="p-0 w-64">
              <SidebarContent role={role} userName={userName} onNavigate={() => setOpen(false)} />
            </SheetContent>
          </Sheet>
        </div>
      </div>

      {/* Desktop sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 border-r border-sidebar-border h-screen sticky top-0">
        <SidebarContent role={role} userName={userName} />
      </aside>
    </>
  );
}
