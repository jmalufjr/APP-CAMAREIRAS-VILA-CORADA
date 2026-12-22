"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { signOutAction } from "@/lib/actions/auth";
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet";
import { ThemeToggle } from "@/components/shared/theme-toggle";
import { BrandLogo } from "@/components/shared/brand-logo";
import { LenteDeVidro } from "@/components/shared/lente-de-vidro";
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
  X,
  BedDouble,
  Wallet,
  ReceiptText,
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
  // Movimento do ícone ao passar o mouse (menu-vidro.css). Sem valor, ele só cresce um pouco.
  gesto?: "gira" | "balanca" | "abre" | "encaixa";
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
    icon: BookOpen, gesto: "abre",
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
  { href: "/sincronizacao", label: "Sincronização", icon: RefreshCw, gesto: "gira" },
  { href: "/tradutor", label: "Tradutor", icon: Languages },
  { href: "/integracao", label: "Integração", icon: Plug, gesto: "encaixa", matchPrefixes: ["/integracao", "/dashboard/api-tokens", "/dashboard/email-envio"] },
  { href: "/usuarios", label: "Usuários", icon: Users },
  { href: "/questoes-respostas", label: "Questões e Respostas", icon: HelpCircle, gesto: "balanca" },
  ...(gestaoChildren.length > 0
    ? [{ href: GESTAO_MENU_PREFIX, label: GESTAO_MENU_LABEL, icon: Hotel, matchPrefixes: [GESTAO_MENU_PREFIX], children: gestaoChildren }]
    : []),
];

const gerenteNav: NavItem[] = [
  adminNav[0], // Resumo executivo
  adminNav[1], // Módulo operacional
  adminNav[2], // Módulo gerencial
  { href: "/sincronizacao", label: "Sincronização", icon: RefreshCw, gesto: "gira" },
  { href: "/tradutor", label: "Tradutor", icon: Languages },
];

const camareiraNav: NavItem[] = [
  { href: "/tarefas", label: "Minhas suítes", icon: ClipboardList },
  { href: "/mesas", label: "Mesas do café", icon: Coffee, gesto: "balanca" },
  { href: "/chegadas-saidas", label: "Chegadas & saídas", icon: CalendarClock },
  { href: "/comanda", label: "Comandas de Bar da Piscina", icon: Martini, gesto: "balanca" },
  { href: "/bar-piscina", label: "Consumo total por suíte", icon: Wine, gesto: "balanca" },
  { href: "/tradutor", label: "Tradutor", icon: Languages },
  { href: "/escala", label: "Escala de Trabalho", icon: CalendarDays },
];

const manutencaoNav: NavItem[] = [
  { href: "/manutencao/ocorrencias", label: "Ocorrências de Manutenção", icon: Wrench, gesto: "balanca" },
  { href: "/manutencao/preventiva", label: "Manutenção Preventiva", icon: CalendarCheck2 },
  { href: "/manutencao/escala", label: "Escala de trabalho", icon: CalendarDays },
];

// Ao entrar numa tela do grupo, o subitem marcado pode estar abaixo da parte visível do menu
// (a lista é longa): rola só o necessário para ele aparecer.
function showActiveSubitem(node: HTMLAnchorElement | null) {
  node?.scrollIntoView?.({ block: "nearest" });
}

// O que a pessoa abriu ou fechou nesta visita (grupo). Fica fora do componente porque o menu é desenhado de
// novo ao trocar de área; sem isto, tudo voltaria ao padrão a cada troca. No servidor fica sempre vazio.
const abertos = new Map<string, boolean>();

// Aberto ou fechado de um grupo: vale o clique da pessoa; sem clique, vale o padrão.
function useAbreFecha(chave: string, padrao: boolean) {
  const [manual, setManual] = useState<boolean | null>(() => abertos.get(chave) ?? null);
  const expanded = manual ?? padrao;
  const toggle = () => {
    abertos.set(chave, !expanded);
    setManual(!expanded);
  };
  return [expanded, toggle] as const;
}

// Seção aberta de cada grupo: uma por vez, abrir outra fecha a anterior. Vale o clique da pessoa (null = fechou todas)
// até a tela atual passar para outra seção; aí volta a valer a seção da tela.
const secoesAbertas = new Map<string, { secao: string | null; naTelaDe: string | null }>();

function useSecaoAberta(grupo: string, secaoAtual: string | null) {
  const [clique, setClique] = useState(() => secoesAbertas.get(grupo) ?? null);
  const aberta = clique && clique.naTelaDe === secaoAtual ? clique.secao : secaoAtual;
  const alternar = (secao: string) => {
    const novo = { secao: aberta === secao ? null : secao, naTelaDe: secaoAtual };
    secoesAbertas.set(grupo, novo);
    setClique(novo);
  };
  return [aberta, alternar] as const;
}

const idDaLista = (chave: string) => `nav-group-${chave.replace(/[^a-z0-9]+/gi, "-")}`;

function Seta({ expanded, size }: { expanded: boolean; size: number }) {
  return (
    <ChevronDown
      size={size}
      strokeWidth={1.75}
      className={cn("shrink-0 opacity-70 transition-transform duration-200", expanded && "rotate-180")}
    />
  );
}

// Ícone e cor (menu-vidro.css) de cada seção da Gestão. Seção sem registro aqui fica sem ícone e com a cor do tema.
const SECOES: Record<string, { icon: React.ElementType; tom: string }> = {
  Hospedagem: { icon: BedDouble, tom: "hospedagem" },
  Financeiro: { icon: Wallet, tom: "financeiro" },
  Fiscal: { icon: ReceiptText, tom: "fiscal" },
};

const TEMPO_DOBRA = 280;

// Lista que desliza ao abrir e ao fechar. Fechada, sai da página (os links dela não existem).
function Dobra({ aberta, id, className, children }: { aberta: boolean; id: string; className?: string; children: React.ReactNode }) {
  // Já nasceu aberta (tela atual, troca de área): aparece pronta, sem deslizar.
  const [desliza] = useState(!aberta);
  const [montada, setMontada] = useState(aberta);
  if (aberta && !montada) setMontada(true);
  const ref = useRef<HTMLDivElement>(null);

  // Aberta pelo clique perto do fim do menu: rola o necessário para a lista aparecer inteira.
  useEffect(() => {
    if (!aberta || !desliza) return;
    const espera = setTimeout(() => ref.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }), TEMPO_DOBRA);
    return () => clearTimeout(espera);
  }, [aberta, desliza]);

  useEffect(() => {
    if (aberta || !montada) return;
    const espera = setTimeout(() => setMontada(false), TEMPO_DOBRA);
    return () => clearTimeout(espera);
  }, [aberta, montada]);

  if (!montada) return null;
  return (
    <div ref={ref} className="menu-vidro-dobra" data-aberta={aberta} data-desliza={desliza || undefined} inert={!aberta}>
      <div id={id} className={className}>
        {children}
      </div>
    </div>
  );
}

// Onde estava a pastilha do item atual, para a próxima sair dali. Fora do componente porque o menu é desenhado de novo
// ao trocar de área.
let ultimaPastilha: { x: number; y: number; largura: number; altura: number } | null = null;

// Pastilha de vidro atrás do item atual. Ao trocar de tela, desliza do item antigo até o novo.
function Pastilha() {
  const ref = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const pastilha = ref.current;
    const lista = pastilha?.closest(".menu-vidro-lista");
    if (!pastilha || !lista) return;
    const medir = () => {
      const a = pastilha.getBoundingClientRect();
      const b = lista.getBoundingClientRect();
      return { x: a.left - b.left, y: a.top - b.top + lista.scrollTop, largura: a.width, altura: a.height };
    };
    const agora = medir();
    const antes = ultimaPastilha;
    if (agora.largura > 0) ultimaPastilha = agora;
    if (antes && agora.largura > 0 && antes.y !== agora.y && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      pastilha.animate(
        [
          {
            transform: `translate(${antes.x - agora.x}px, ${antes.y - agora.y}px)`,
            width: `${antes.largura}px`,
            height: `${antes.altura}px`,
          },
          { transform: "none", width: `${agora.largura}px`, height: `${agora.altura}px` },
        ],
        { duration: 420, easing: "cubic-bezier(0.3, 1.25, 0.4, 1)" }
      );
    }
    return () => {
      // O item pode ter mudado de lugar (seção aberta ou fechada acima dele) desde que a pastilha apareceu.
      if (pastilha.isConnected) ultimaPastilha = medir();
    };
  }, []);

  return <span ref={ref} aria-hidden="true" className="menu-vidro-pastilha" />;
}

// A cápsula de vidro que marca o item sob o mouse (o ::after de cada item) escorrega do item anterior até o novo e
// estica um pouco no caminho, como uma gota. Entrando no menu agora, ela só aparece.
function useCapsulaDoMouse() {
  const anterior = useRef<Element | null>(null);

  const aoPassar = (event: React.PointerEvent) => {
    if (event.pointerType === "touch") return;
    const item = event.target instanceof Element ? event.target.closest(".menu-vidro-item") : null;
    const antes = anterior.current;
    if (!item || item === antes) return;
    anterior.current = item;
    if (!antes?.isConnected || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const a = antes.getBoundingClientRect();
    const b = item.getBoundingClientRect();
    if (a.height === 0) return;
    const x = a.left - b.left;
    const y = a.top - b.top;
    const estica = Math.min(12, Math.abs(y) * 0.25);
    item.animate(
      [
        { transform: `translate(${x}px, ${y}px)`, width: `${a.width}px`, height: `${a.height}px` },
        {
          offset: 0.45,
          transform: `translate(${x * 0.5}px, ${y * 0.5 - estica / 2}px)`,
          width: `${(a.width + b.width) / 2}px`,
          height: `${(a.height + b.height) / 2 + estica}px`,
        },
        { transform: "none", width: `${b.width}px`, height: `${b.height}px` },
      ],
      { duration: 360, easing: "cubic-bezier(0.3, 1.2, 0.4, 1)", pseudoElement: "::after" }
    );
  };

  return { onPointerOver: aoPassar, onPointerLeave: () => void (anterior.current = null) };
}

// Seção dentro de um grupo (ex.: Gestão › Financeiro). Começa aberta só a da tela atual, e fica uma aberta por vez.
function NavSection({
  chave,
  titulo,
  items,
  activeHref,
  aberta,
  onToggle,
  onNavigate,
}: {
  chave: string;
  titulo?: string;
  items: readonly NavChild[];
  activeHref: string | null;
  aberta: boolean;
  onToggle: () => void;
  onNavigate?: () => void;
}) {
  const temAtivo = items.some((child) => child.href === activeHref);
  const expanded = aberta || !titulo;
  const visual = titulo ? SECOES[titulo] : undefined;

  return (
    <div data-tom={visual?.tom}>
      {titulo && (
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={idDaLista(chave)}
          onClick={onToggle}
          className={cn(
            "menu-vidro-item flex w-full items-center gap-2 px-3 py-1.5 text-left text-[13px]",
            temAtivo && "font-semibold"
          )}
        >
          {visual && <visual.icon size={15} strokeWidth={1.75} className="menu-vidro-icone menu-vidro-icone-secao" />}
          <span className="flex-1">{titulo}</span>
          <Seta expanded={expanded} size={14} />
        </button>
      )}
      <Dobra aberta={expanded} id={idDaLista(chave)} className="menu-vidro-ramo space-y-0.5 py-0.5">
        {items.map((child, ordem) => {
          const active = child.href === activeHref;
          return (
            <Link
              key={child.href}
              href={child.href}
              // Sem pré-carregamento: abrir o grupo não dispara um pedido por subitem.
              prefetch={false}
              ref={active ? showActiveSubitem : undefined}
              onClick={onNavigate}
              aria-current={active ? "page" : undefined}
              data-ativo={active ? "true" : undefined}
              style={{ "--ordem": ordem } as React.CSSProperties}
              className="menu-vidro-item menu-vidro-folha block py-1.5 pl-7 pr-3 text-[13px]"
            >
              {active && <Pastilha />}
              <span aria-hidden="true" className="menu-vidro-marcador" />
              {child.label}
            </Link>
          );
        })}
      </Dobra>
    </div>
  );
}

// Item que abre/fecha dentro do menu, mostrando os subitens por seção. Começa aberto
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
  const [expanded, toggle] = useAbreFecha(item.href, groupActive);
  const children = item.children ?? [];
  const activeHref = activeChildHref(pathname, children.map((child) => child.href));
  const sections = [...new Set(children.map((child) => child.section))];
  const secaoAtual = children.find((child) => child.href === activeHref)?.section ?? null;
  const [secaoAberta, alternarSecao] = useSecaoAberta(item.href, secaoAtual);

  return (
    <div>
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={idDaLista(item.href)}
        onClick={toggle}
        data-ativo={groupActive && !expanded ? "true" : undefined}
        className={cn(
          "menu-vidro-item w-full flex items-center gap-3 px-3 py-2.5 text-sm text-left",
          groupActive && "font-semibold"
        )}
      >
        {groupActive && !expanded && <Pastilha />}
        <item.icon size={18} strokeWidth={1.75} className="menu-vidro-icone" data-gesto={item.gesto} />
        <span className="flex-1">{item.label}</span>
        <Seta expanded={expanded} size={16} />
      </button>
      <Dobra aberta={expanded} id={idDaLista(item.href)} className="mt-0.5 space-y-0.5 pl-4">
        {sections.map((section) => (
          <NavSection
            key={section ?? ""}
            chave={`${item.href}:${section ?? ""}`}
            titulo={section}
            items={children.filter((child) => child.section === section)}
            activeHref={activeHref}
            aberta={section === secaoAberta}
            onToggle={() => alternarSecao(section ?? "")}
            onNavigate={onNavigate}
          />
        ))}
      </Dobra>
    </div>
  );
}

// Logo, itens e rodapé. Na tela grande fica dentro da tirinha (só a logo aparece com ela fechada); no celular, na gaveta.
function SidebarContent({
  role,
  userName,
  fechado = false,
  onClose,
  onNavigate,
}: {
  role: "admin" | "camareira" | "manutencao" | "gerente";
  userName: string;
  fechado?: boolean;
  // Só na gaveta do celular: mostra o botão de fechar.
  onClose?: () => void;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const capsula = useCapsulaDoMouse();
  const items =
    role === "admin" ? adminNav : role === "gerente" ? gerenteNav : role === "manutencao" ? manutencaoNav : camareiraNav;

  return (
    <>
      <LenteDeVidro ligada={!fechado} />
      <span className="menu-vidro-logo">
        <BrandLogo size={50} className="shrink-0" />
      </span>

      <div className="menu-vidro-conteudo" inert={fechado} {...capsula}>
        <div className="flex h-16 shrink-0 items-center pl-12 pr-2 border-b border-(--mv-fio)">
          <div className="min-w-0 flex-1">
            <p className="font-heading text-base leading-none text-primary whitespace-nowrap">Vila Corada</p>
            <p className="text-[10px] text-sidebar-foreground/75 tracking-wide mt-1">CAMAREIRAS</p>
          </div>
          {onClose && (
            <button
              type="button"
              aria-label="Fechar menu"
              className="menu-vidro-item grid size-11 shrink-0 place-items-center"
              onClick={onClose}
            >
              <X size={20} strokeWidth={1.75} />
            </button>
          )}
        </div>

        <nav aria-label="Menu principal" className="menu-vidro-lista flex-1 min-h-0 overflow-y-auto pl-2 pr-4 pt-3 space-y-0.5">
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
                className="menu-vidro-item flex items-center gap-3 px-3 py-2.5 text-sm"
              >
                {active && <Pastilha />}
                <item.icon size={18} strokeWidth={1.75} className="menu-vidro-icone" data-gesto={item.gesto} />
                <span className="flex-1">{item.label}</span>
                {item.frequent && !active && (
                  <span className="size-1.5 shrink-0 rounded-full bg-sidebar-primary/55" />
                )}
              </Link>
            );
          })}
        </nav>

        <div className="shrink-0 border-t border-(--mv-fio) px-2 pb-3 pt-2">
          <div className="mb-1 flex items-center justify-between pl-3 pr-1">
            <p className="min-w-0 truncate text-xs text-sidebar-foreground/80">{userName}</p>
            <ThemeToggle className="size-8" />
          </div>
          <form action={signOutAction}>
            <button
              type="submit"
              className="menu-vidro-item w-full flex items-center gap-3 px-3 py-2.5 text-sm"
            >
              <LogOut size={18} strokeWidth={1.75} className="menu-vidro-icone" data-gesto="sai" />
              Sair
            </button>
          </form>
        </div>
      </div>
    </>
  );
}

type Role = "admin" | "camareira" | "manutencao" | "gerente";

// Pequenas esperas: passar o mouse de raspão não abre, e escapar um instante do menu não fecha.
const ESPERA_ABRIR = 90;
const ESPERA_FECHAR = 220;

// O menu está aberto agora? Sobrevive à troca de área (quando o menu é desenhado de novo) para ele não fechar e abrir
// debaixo do mouse. No servidor fica sempre false.
let abertoAgora = false;

// Tirinha de vidro no canto da tela grande. Com o mouse em cima, abre para o lado, por cima da página (que não se mexe); ao
// tirar, fecha. Também abre com um toque (tela grande sem mouse) ou com Enter pelo teclado.
function TirinhaLateral({ role, userName }: { role: Role; userName: string }) {
  const [aberto, setAberto] = useState(() => abertoAgora);
  const asideRef = useRef<HTMLElement>(null);
  const botaoRef = useRef<HTMLButtonElement>(null);
  const espera = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const porToque = useRef(false);

  const mudar = (valor: boolean, depois = 0) => {
    clearTimeout(espera.current);
    espera.current = setTimeout(() => {
      abertoAgora = valor;
      setAberto(valor);
    }, depois);
  };

  useEffect(() => () => clearTimeout(espera.current), []);

  useEffect(() => {
    if (!aberto) return;
    // A lista de temas é desenhada fora do menu, mas faz parte dele: com o mouse nela, o menu continua aberto.
    const dentro = (alvo: EventTarget | null) =>
      alvo instanceof Element &&
      (asideRef.current?.contains(alvo) || alvo.closest('[data-slot="dropdown-menu-content"]') !== null);
    const aoPassar = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      if (dentro(event.target)) clearTimeout(espera.current);
      else mudar(false, ESPERA_FECHAR);
    };
    const aoTocar = (event: PointerEvent) => {
      if (!dentro(event.target)) mudar(false);
    };
    const aoSairDaJanela = () => mudar(false, ESPERA_FECHAR);
    const aoTeclar = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || document.querySelector('[data-slot="dropdown-menu-content"]')) return;
      if (asideRef.current?.contains(document.activeElement)) botaoRef.current?.focus();
      mudar(false);
    };
    document.addEventListener("pointerover", aoPassar);
    document.addEventListener("pointerdown", aoTocar);
    document.documentElement.addEventListener("mouseleave", aoSairDaJanela);
    document.addEventListener("keydown", aoTeclar);
    return () => {
      document.removeEventListener("pointerover", aoPassar);
      document.removeEventListener("pointerdown", aoTocar);
      document.documentElement.removeEventListener("mouseleave", aoSairDaJanela);
      document.removeEventListener("keydown", aoTeclar);
    };
  }, [aberto]);

  return (
    <aside
      ref={asideRef}
      className="menu-vidro-lateral hidden lg:block shrink-0 h-dvh sticky top-0 z-40"
      onPointerEnter={(event) => {
        if (event.pointerType !== "touch" && !aberto) mudar(true, ESPERA_ABRIR);
      }}
      onPointerLeave={() => {
        if (!aberto) clearTimeout(espera.current);
      }}
      onPointerDown={(event) => {
        porToque.current = event.pointerType === "touch";
      }}
      onBlur={(event) => {
        // Saiu com Tab para a página. Sem destino conhecido (lista de temas, clique) não fecha.
        const destino = event.relatedTarget;
        if (destino && !event.currentTarget.contains(destino) && !destino.closest('[data-slot="dropdown-menu-content"]')) {
          mudar(false);
        }
      }}
    >
      <div className="menu-vidro" data-aberto={aberto}>
        <button
          ref={botaoRef}
          type="button"
          aria-label="Abrir menu"
          className="menu-vidro-abrir"
          tabIndex={aberto ? -1 : undefined}
          onClick={() => mudar(true)}
        />
        <SidebarContent
          role={role}
          userName={userName}
          fechado={!aberto}
          onNavigate={() => {
            if (porToque.current) mudar(false);
          }}
        />
      </div>
    </aside>
  );
}

export function AppSidebar({ role, userName }: { role: Role; userName: string }) {
  const [open, setOpen] = useState(false);

  return (
    <>
      {/* Celular e tablet: barra no topo, com o hambúrguer na lateral e a logo */}
      <div className="menu-vidro-barra lg:hidden sticky top-0 z-40 grid h-14 grid-cols-[1fr_auto_1fr] items-center px-2">
        <LenteDeVidro />
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetTrigger
            render={
              <button
                type="button"
                aria-label="Abrir menu"
                className="menu-vidro-item grid size-11 place-items-center"
              >
                <Menu size={22} strokeWidth={1.75} />
              </button>
            }
          />
          <SheetContent
            side="left"
            showCloseButton={false}
            aria-label="Menu"
            className="menu-vidro-gaveta border-0 gap-0 bg-transparent shadow-none data-[side=left]:w-64 data-[side=left]:border-r-0"
          >
            <SidebarContent role={role} userName={userName} onClose={() => setOpen(false)} onNavigate={() => setOpen(false)} />
          </SheetContent>
        </Sheet>
        <span className="grid size-14 grid-cols-[100%] grid-rows-[100%] place-items-center overflow-hidden">
          <BrandLogo size={66} className="max-w-none" />
        </span>
        <div className="justify-self-end">
          <ThemeToggle className="size-11" />
        </div>
      </div>

      <TirinhaLateral role={role} userName={userName} />
    </>
  );
}
