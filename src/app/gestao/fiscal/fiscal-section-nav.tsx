"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import styles from "./fiscal-layout.module.css";
import { gestaoPath } from "@/gestao/lib/base-path";
import { activeFiscalSection, fiscalSections } from "./fiscal-sections";

export function FiscalSectionNav() {
  const active = activeFiscalSection(usePathname() ?? "");
  return <nav className={styles.sectionNav} aria-label="Seções da área fiscal">
    {fiscalSections.map((section, index) => <Link href={gestaoPath(section.path)} key={section.key}
      className={active === section.key ? styles.current : undefined}
      aria-current={active === section.key ? "page" : undefined}>
      <span className={styles.index} aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>
      <span><strong>{section.label}</strong><small>{section.detail}</small></span>
    </Link>)}
  </nav>;
}
