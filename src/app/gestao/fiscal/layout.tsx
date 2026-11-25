import type { ReactNode } from "react";
import { FiscalSectionNav } from "./fiscal-section-nav";

export default function FiscalLayout({ children }: { children: ReactNode }) {
  return <div>
    <FiscalSectionNav />
    {children}
  </div>;
}
