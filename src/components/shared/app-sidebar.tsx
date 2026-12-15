"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRef, useState, type PointerEvent } from "react";
import { cn } from "@/lib/utils";
import { signOutAction } from "@/lib/actions/auth";
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet";
import { ThemeToggle } from "@/components/shared/theme-toggle";
import { BrandLogo } from "@/components/shared/brand-logo";
import { MENU_COOKIE, MENU_RECOLHIDO } from "@/lib/menu-cookie";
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
        data-ativo={groupActive && !expanded ? "true" : undefined}
        className={cn(
          "menu-vidro-item w-full flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-left",
          groupActive && "font-medium"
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
        <div id={listId} className="mt-1 ml-5 border-l border-sidebar-foreground/15 pl-2 space-y-0.5 animate-in fade-in slide-in-from-top-1 duration-200">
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
                  data-ativo={active ? "true" : undefined}
                  className="menu-vidro-item block rounded-lg px-3 py-1.5 text-[13px]"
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

// Última escolha feita nesta visita. Ao trocar de área o menu é desenhado de novo, às vezes com um layout guardado
// pelo navegador de antes do clique; esta variável evita que ele volte ao estado antigo. No servidor fica sempre null.
let ultimaEscolha: boolean | null = null;

function guardarEscolha(recolhido: boolean) {
  ultimaEscolha = recolhido;
  document.cookie = `${MENU_COOKIE}=${recolhido ? MENU_RECOLHIDO : "aberto"}; path=/; max-age=31536000; samesite=lax`;
}

// Posição do ponteiro para a luz do vidro; direto no estilo, sem redesenhar o menu a cada movimento.
function seguirPonteiro(event: PointerEvent<HTMLDivElement>) {
  const painel = event.currentTarget;
  const caixa = painel.getBoundingClientRect();
  painel.style.setProperty("--mx", `${event.clientX - caixa.left}px`);
  painel.style.setProperty("--my", `${event.clientY - caixa.top}px`);
}

// Painel de vidro com a logo e o menu. Recolhido, sobra só a logo, que é o próprio botão de abrir.
function SidebarContent({
  role,
  userName,
  recolhido = false,
  onToggle,
  onNavigate,
}: {
  role: "admin" | "camareira" | "manutencao" | "gerente";
  userName: string;
  recolhido?: boolean;
  onToggle: () => void;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const logoRef = useRef<HTMLButtonElement>(null);
  const items =
    role === "admin" ? adminNav : role === "gerente" ? gerenteNav : role === "manutencao" ? manutencaoNav : camareiraNav;
  const rotulo = recolhido ? "Abrir menu" : "Recolher menu";

  return (
    <div className="menu-vidro" data-recolhido={recolhido} onPointerMove={seguirPonteiro}>
      <button ref={logoRef} type="button" className="menu-vidro-logo" aria-label={rotulo} title={rotulo} onClick={onToggle}>
        <BrandLogo size={74} className="shrink-0" />
      </button>

      <div className="menu-vidro-conteudo" inert={recolhido}>
        <div className="flex h-16 shrink-0 items-center gap-2 pl-[60px] pr-2.5">
          <div className="min-w-0 flex-1">
            <p className="font-heading text-[17px] leading-none text-primary whitespace-nowrap">Vila Corada</p>
            <p className="text-[10px] text-muted-foreground tracking-[0.18em] mt-1.5">CAMAREIRAS</p>
          </div>
          <button
            type="button"
            aria-label="Recolher menu"
            title="Recolher menu"
            className="menu-vidro-item grid size-10 shrink-0 place-items-center rounded-xl"
            onClick={() => {
              // O botão some ao recolher: o foco do teclado passa para a logo, que é quem abre de novo.
              logoRef.current?.focus();
              onToggle();
            }}
          >
            <Menu size={20} strokeWidth={1.75} />
          </button>
        </div>
        <div className="menu-vidro-divisor mx-4 shrink-0" />

        <nav aria-label="Menu principal" className="menu-vidro-lista flex-1 min-h-0 overflow-y-auto px-2.5 py-3 space-y-1">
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
                aria-current={active ? "page" : undefined}
                data-ativo={active ? "true" : undefined}
                className="menu-vidro-item flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm"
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

        <div className="menu-vidro-divisor mx-4 shrink-0" />
        <div className="shrink-0 px-2.5 pb-2.5 pt-2.5">
          <div className="mb-1 flex items-center gap-2.5 px-2">
            <span
              aria-hidden
              className="grid size-8 shrink-0 place-items-center rounded-full border border-sidebar-foreground/15 bg-sidebar-foreground/5 font-heading text-sm"
            >
              {userName.trim().charAt(0).toUpperCase()}
            </span>
            <p className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{userName}</p>
            <ThemeToggle className="size-8" />
          </div>
          <form action={signOutAction}>
            <button
              type="submit"
              className="menu-vidro-item w-full flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm"
            >
              <LogOut size={18} strokeWidth={1.75} />
              Sair
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}

export function AppSidebar({
  role,
  userName,
  recolhido: recolhidoInicial = false,
}: {
  role: "admin" | "camareira" | "manutencao" | "gerente";
  userName: string;
  // Como a pessoa deixou o menu da última vez (cookie lido pelo layout).
  recolhido?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [recolhido, setRecolhido] = useState(() => ultimaEscolha ?? recolhidoInicial);

  const alternar = () => {
    guardarEscolha(!recolhido);
    setRecolhido(!recolhido);
  };

  return (
    <>
      {/* Celular e tablet: barra fina de vidro com o hambúrguer na lateral e a logo */}
      <div className="menu-vidro-barra lg:hidden sticky top-0 z-40 grid h-14 grid-cols-[1fr_auto_1fr] items-center px-2">
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetTrigger
            render={
              <button
                type="button"
                aria-label="Abrir menu"
                className="menu-vidro-item grid size-11 place-items-center rounded-xl"
              >
                <Menu size={22} strokeWidth={1.75} />
              </button>
            }
          />
          <SheetContent
            side="left"
            showCloseButton={false}
            aria-label="Menu"
            className="border-0 bg-transparent shadow-none data-[side=left]:w-[272px] data-[side=left]:border-r-0"
          >
            <SidebarContent role={role} userName={userName} onToggle={() => setOpen(false)} onNavigate={() => setOpen(false)} />
          </SheetContent>
        </Sheet>
        <span className="grid size-14 grid-cols-[100%] grid-rows-[100%] place-items-center overflow-hidden">
          <BrandLogo size={66} className="max-w-none" />
        </span>
        <div className="justify-self-end">
          <ThemeToggle className="size-11" />
        </div>
      </div>

      {/* Tela grande: painel de vidro que recolhe até sobrar só a logo */}
      <aside className="menu-vidro-lateral hidden lg:block shrink-0 h-dvh sticky top-0" data-recolhido={recolhido}>
        <SidebarContent role={role} userName={userName} recolhido={recolhido} onToggle={alternar} />
      </aside>
    </>
  );
}
