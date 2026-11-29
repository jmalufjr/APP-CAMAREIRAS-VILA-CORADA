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
  ChevronDown,
  CalendarDays,
} from "lucide-react";
import { GESTAO_MENU_LABEL, GESTAO_MENU_PREFIX, activeChildHref, gestaoMenuItemsFor } from "@/gestao/lib/navigation/gestao-menu";

// Subitem de um item do menu que abre/fecha dentro do próprio menu.
interface NavChild {
  href: string;
  label: string;
  // Rótulo pequeno mostrado acima do primeiro subitem de cada seção.
  section?: string;
}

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
  // Quando presente, o item não navega: abre/fecha a lista de subitens dentro
  // do menu. Nenhum item sem `children` muda de comportamento.
  children?: readonly NavChild[];
}

// Só existe com a chave ligada; desligada, a lista é vazia e o menu fica
// exatamente como era antes da área de gestão.
const gestaoChildren = gestaoMenuItemsFor(process.env.NEXT_PUBLIC_GESTAO_ENABLED === "true");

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
  ...(gestaoChildren.length > 0
    ? [{ href: GESTAO_MENU_PREFIX, label: GESTAO_MENU_LABEL, icon: Hotel, matchPrefixes: [GESTAO_MENU_PREFIX], children: gestaoChildren }]
    : []),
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
  { href: "/escala", label: "Escala de Trabalho", icon: CalendarDays },
];

const manutencaoNav: NavItem[] = [
  { href: "/manutencao/ocorrencias", label: "Ocorrências de Manutenção", icon: Wrench },
  { href: "/manutencao/preventiva", label: "Manutenção Preventiva", icon: CalendarCheck2 },
];

// Ao entrar numa tela do grupo, o subitem marcado pode estar abaixo da parte visível do menu
// (a lista é longa): rola só o necessário para ele aparecer.
function showActiveSubitem(node: HTMLAnchorElement | null) {
  node?.scrollIntoView?.({ block: "nearest" });
}

// Item que abre/fecha dentro do menu, mostrando os subitens. Começa aberto
// quando o endereço atual pertence ao grupo; o clique no título só abre ou
// fecha (não navega).
function NavGroup({
  item,
  pathname,
  groupActive,
  onNavigate,
}: {
  item: NavItem;
  pathname: string;
  groupActive: boolean;
  onNavigate?: () => void;
}) {
  // null = a pessoa ainda não clicou; vale o padrão (aberto se o grupo está ativo).
  const [manual, setManual] = useState<boolean | null>(null);
  const children = item.children ?? [];
  const expanded = manual ?? groupActive;
  const activeHref = activeChildHref(pathname, children.map((child) => child.href));
  const listId = `nav-group-${item.href.replace(/[^a-z0-9]+/gi, "-")}`;

  return (
    <div>
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={listId}
        onClick={() => setManual(!expanded)}
        className={cn(
          "w-full flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm text-left transition-colors",
          groupActive && !expanded
            ? "bg-sidebar-primary text-sidebar-primary-foreground"
            : groupActive
            ? "text-sidebar-foreground font-medium hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
            : "text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
        )}
      >
        <item.icon size={18} strokeWidth={1.75} />
        <span className="flex-1">{item.label}</span>
        <ChevronDown
          size={16}
          strokeWidth={1.75}
          className={cn("shrink-0 transition-transform", expanded && "rotate-180")}
        />
      </button>
      {expanded && (
        <div id={listId} className="mt-1 ml-5 border-l border-sidebar-border pl-2 space-y-0.5">
          {children.map((child, index) => {
            const active = child.href === activeHref;
            const startsSection = child.section && child.section !== children[index - 1]?.section;
            return (
              <div key={child.href}>
                {startsSection && (
                  <p className="px-3 pt-2 pb-0.5 text-[10px] uppercase tracking-wider text-muted-foreground">
                    {child.section}
                  </p>
                )}
                <Link
                  href={child.href}
                  // Sem pré-carregamento: abrir o grupo não dispara um pedido por subitem.
                  prefetch={false}
                  ref={active ? showActiveSubitem : undefined}
                  onClick={onNavigate}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "block rounded-md px-3 py-1.5 text-[13px] transition-colors",
                    active
                      ? "bg-sidebar-primary text-sidebar-primary-foreground"
                      : "text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
                  )}
                >
                  {child.label}
                </Link>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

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
          if (item.children && item.children.length > 0) {
            return (
              <NavGroup key={item.href} item={item} pathname={pathname} groupActive={active} onNavigate={onNavigate} />
            );
          }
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
