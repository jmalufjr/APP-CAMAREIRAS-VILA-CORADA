"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import styles from "./fiscal-layout.module.css";
import { gestaoPath } from "@/gestao/lib/base-path";

const sections = [
  { href: gestaoPath("/fiscal/sieg"), label: "Documentos", detail: "NF-e e CT-e · SIEG" },
  { href: gestaoPath("/fiscal/notas"), label: "NFS-e nacional", detail: "Emitidas e consulta ADN" },
  { href: gestaoPath("/fiscal/cobertura"), label: "Cobertura", detail: "Fontes e conferência" },
  { href: gestaoPath("/fiscal/emissao"), label: "Emissão", detail: "NFS-e nacional" },
  { href: gestaoPath("/fiscal/produtos"), label: "Produtos", detail: "NFC-e · catálogo contábil" },
] as const;

export function FiscalSectionNav() {
  const pathname = usePathname();
  return <nav className={styles.sectionNav} aria-label="Áreas fiscais">
    {sections.map((section, index) => <Link href={section.href} key={section.href}
      className={pathname === section.href ? styles.current : undefined}
      aria-current={pathname === section.href ? "page" : undefined}>
      <span className={styles.index}>{String(index + 1).padStart(2, "0")}</span>
      <span><strong>{section.label}</strong><small>{section.detail}</small></span>
    </Link>)}
  </nav>;
}
