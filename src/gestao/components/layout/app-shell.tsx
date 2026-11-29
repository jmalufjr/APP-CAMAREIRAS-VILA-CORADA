"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Fragment, useState, type ReactNode } from "react";
import { appPages, type AppPageKey } from "@/gestao/lib/auth/app-access";
import logo from "@/gestao/assets/brand/vila-corada-logo-vertical-public-source.png";
import { gestaoPath } from "@/gestao/lib/base-path";

const icon = (name: "menu" | "close" | "logout") => {
  if (name === "menu") return <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 7h16M4 12h16M4 17h16"/></svg>;
  if (name === "close") return <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m6 6 12 12M18 6 6 18"/></svg>;
  return <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M10 5H5v14h5M14 8l4 4-4 4M8 12h10"/></svg>;
};

function navigationIcon(page: AppPageKey) {
  if (page === "batches") return <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m12 3 9 5-9 5-9-5 9-5ZM3 12l9 5 9-5M3 16l9 5 9-5"/></svg>;
  if (page === "fiscal_documents") return <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M6 3h9l3 3v15H6zM15 3v4h4M9 12h6M9 16h6M9 9h2"/></svg>;
  if (page === "overview") return <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M5 13.5 10 18l9-12"/><path d="M4 5h16v14H4z"/></svg>;
  if (page === "users") return <svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="9" cy="8" r="3"/><path d="M3.5 19c.8-3.1 2.7-4.7 5.5-4.7s4.7 1.6 5.5 4.7M16 7h4M18 5v4M16.5 15.2c2.2.4 3.6 1.7 4 3.8"/></svg>;
  if (page === "integrations") return <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M8.5 8.5 6.8 6.8a2.3 2.3 0 0 0-3.3 3.3L5.2 12l-1.7 1.9a2.3 2.3 0 0 0 3.3 3.3l1.7-1.7M15.5 8.5l1.7-1.7a2.3 2.3 0 1 1 3.3 3.3L18.8 12l1.7 1.9a2.3 2.3 0 0 1-3.3 3.3l-1.7-1.7M8 12h8"/></svg>;
  if (page === "reservations") return <svg aria-hidden="true" viewBox="0 0 24 24"><rect height="15" rx="2" width="16" x="4" y="5"/><path d="M8 3v4M16 3v4M4 10h16M8 14h3"/></svg>;
  if (page === "reception") return <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 19h16M6 16h12M7 16a5 5 0 0 1 10 0M12 11V8M10 8h4M5 21h14"/></svg>;
  if (page === "consumption") return <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M7 3h10l2 2v16l-3-2-4 2-4-2-3 2V5zM9 8h6M9 12h6M9 16h3"/></svg>;
  if (page === "lodging_revenue" || page === "bar_revenue") return <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M5 19V9M12 19V5M19 19v-7"/><path d="M3 19h18"/></svg>;
  if (page === "financial_receipts") return <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 5h16M4 10h16M4 15h16M4 20h16M7 8V7m0 6v-1m0 6v-1"/><path d="m14 8 2-2 2 2"/></svg>;
  if (page === "financial_accounts") return <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 9 12 4l9 5M5 10v9M9 10v9M15 10v9M19 10v9M3 20h18"/></svg>;
  if (page === "lodging_expenses" || page === "bar_expenses") return <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M6 3h9l3 3v15H6zM15 3v4h4M9 12h6M9 16h4"/></svg>;
  if (page === "lodging_indices" || page === "bar_indices" || page.startsWith("dashboard_")) return <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 19V5M4 19h16M8 15l3-4 3 2 5-7"/><circle cx="19" cy="6" r="1"/></svg>;
  if (page === "bar_hub") return <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M7 3h10M9 3v4l-4 6a5 5 0 0 0 4.2 8h5.6a5 5 0 0 0 4.2-8l-4-6V3M8.5 14h7"/></svg>;
  if (page === "bar_pdv") return <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 4h2l2 11h9l2-7H7M10 19.5h.01M17 19.5h.01"/></svg>;
  return <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M5 7h14v12H5zM8 7V4h8v3M8 12h8M8 16h5"/></svg>;
}

export function AppShell({ children, pageAccess, readOnly = false }: { children: ReactNode; pageAccess: readonly AppPageKey[]; readOnly?: boolean }) {
  const pathname = usePathname();
  const [groupStates, setGroupStates] = useState<Record<string, boolean>>({});
  const [mobileOpen, setMobileOpen] = useState(false);
  // A pagina central (/gestao) usa a moldura do sistema principal: fica FORA de .gestao-root,
  // porque o CSS da area desfaz (all: revert) os estilos do sistema principal ali dentro.
  if (pathname === gestaoPath("/")) return <>{children}</>;
  const visiblePages = appPages.filter((page) => pageAccess.includes(page.key));
  const groups = [...new Set(visiblePages.map((page) => page.group))].map((label) => ({ label, links: visiblePages.filter((page) => page.group === label) }));
  const isPageActive = (page: typeof appPages[number]) => (page.key === "reservations" && pathname.startsWith(gestaoPath("/reservas/mapa"))) ? false
    : pathname === gestaoPath(page.href) || (page.href !== "/" && pathname.startsWith(`${gestaoPath(page.href)}/`)) || (page.key === "financial_receipts" && pathname.startsWith(gestaoPath("/financeiro/conciliacao")));
  return <div className="gestao-root" id="gestao-root"><div className="appShell" data-read-only={readOnly ? "true" : undefined}>
    <a className="skip" href="#main">Ir para o conteúdo</a><button className="mobileMenuButton" aria-controls="main-navigation" aria-expanded={mobileOpen} aria-label="Abrir menu" type="button" onClick={() => setMobileOpen(true)}>{icon("menu")}</button>
    {mobileOpen ? <button className="sidebarScrim" aria-label="Fechar menu" type="button" onClick={() => setMobileOpen(false)}/> : null}
    <aside className={`sidebar ${mobileOpen ? "mobileOpen" : ""}`}>
      <div className="sidebarBrandRow"><Link className="brand" href={gestaoPath("/")} onClick={() => setMobileOpen(false)}><Image src={logo} alt="Vila Corada" priority /><span>GESTÃO · INTERNO</span></Link><button className="sidebarClose" aria-label="Fechar menu" type="button" onClick={() => setMobileOpen(false)}>{icon("close")}</button></div>
      <nav id="main-navigation" className="groupedNav" aria-label="Navegação principal">{groups.map((group) => {
        const active = group.links.some(isPageActive);
        const expanded = group.label in groupStates ? groupStates[group.label] : true;
        const id = `nav-group-${group.label.toLowerCase()}`;
        return <section data-group={group.label} key={group.label} className={active || (group.label === "Hospedagem" && pathname.startsWith(gestaoPath("/reservas/mapa"))) ? "navGroup activeGroup" : "navGroup"}><button type="button" className="navGroupToggle" aria-expanded={expanded} aria-controls={id} onClick={() => setGroupStates((current) => ({ ...current, [group.label]: !expanded }))}><span>{group.label}</span><i aria-hidden="true">⌄</i></button><div id={id} className={expanded ? "navGroupLinks expanded" : "navGroupLinks"}>{group.links.map((link) => <Fragment key={link.key}><Link href={gestaoPath(link.href)} aria-label={link.label} className={isPageActive(link) ? "active" : ""} title={link.label} onClick={() => setMobileOpen(false)}><span className="navLinkIcon">{navigationIcon(link.key)}</span><span>{link.label}</span></Link>{link.key === "reservations" ? <Link href={gestaoPath("/reservas/mapa")} aria-label="Mapa de reservas" className={pathname.startsWith(gestaoPath("/reservas/mapa")) ? "active" : ""} title="Mapa de reservas" onClick={() => setMobileOpen(false)}><span className="navLinkIcon"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 7h18M3 12h18M3 17h18M7 4v16M12 7v5M16 12v5"/></svg></span><span>Mapa de reservas</span></Link> : null}</Fragment>)}</div></section>;
      })}</nav>
      <div className="sidebarMeta"><p className="demoStamp">Dados operacionais protegidos<br />Integrações em modo controlado</p><form action={gestaoPath("/api/auth/logout")} method="post" className="logoutForm"><button type="submit">{icon("logout")}<span>Voltar ao sistema</span></button></form></div>
    </aside><div className="workspace"><header className="topbar"><span><i /> Ambiente protegido</span><b>{readOnly ? "Acesso somente leitura" : "Dados operacionais"}</b></header><main id="main" className={pathname.startsWith(gestaoPath("/reservas/mapa")) ? "reservationMapMain" : undefined}>{children}</main><footer>Vila Corada · sistema interno · acesso restrito</footer></div>
  </div></div>;
}
