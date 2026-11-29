import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import {
  CalendarDays,
  CalendarRange,
  ChevronRight,
  ConciergeBell,
  FileText,
  Landmark,
  Layers,
  ArrowLeftRight,
  Receipt,
} from "lucide-react";
import { AppSidebar } from "@/components/shared/app-sidebar";
import { PageHeader } from "@/components/shared/page-header";
import { gestaoPath } from "@/gestao/lib/base-path";
import { gestaoEnabled } from "@/gestao/lib/flag";

// Pagina central do "Modulo de gestao", no mesmo padrao de /operacional e /contabil:
// moldura do sistema principal (menu lateral) + lista de telas. O proxy da area ja garantiu
// administrador ativo; a conferencia abaixo e a segunda trava e fornece o nome para o menu.
const menuItems = [
  { href: gestaoPath("/reservas"), label: "Reservas", icon: CalendarDays },
  { href: gestaoPath("/reservas/mapa"), label: "Mapa de reservas", icon: CalendarRange },
  { href: gestaoPath("/recepcao"), label: "Recepção", icon: ConciergeBell },
  { href: gestaoPath("/consumo"), label: "Consumo", icon: Receipt },
  { href: gestaoPath("/lotes"), label: "Lotes", icon: Layers },
  { href: gestaoPath("/financeiro/contas"), label: "Contas", icon: Landmark },
  { href: gestaoPath("/financeiro/transacoes"), label: "Transações", icon: ArrowLeftRight },
  { href: gestaoPath("/fiscal/emissao"), label: "Notas fiscais", icon: FileText },
];

export default async function GestaoCentralPage() {
  if (!gestaoEnabled()) notFound();
  // import dinamico: com a area desligada nada do sistema principal e carregado por esta pagina
  const { getCurrentProfile } = await import("@/lib/actions/session");
  const profile = await getCurrentProfile();
  if (profile.role !== "admin" || !profile.active) redirect("/");

  return (
    <div className="flex flex-col lg:flex-row min-h-screen bg-background">
      <AppSidebar role="admin" userName={profile.name} />
      <main className="flex-1 min-w-0 p-4 sm:p-6 lg:p-8 max-w-7xl">
        <div className="space-y-6">
          <PageHeader
            title="Módulo de gestão"
            subtitle="Reservas, recepção, consumo, lotes das agências, contas, transações e notas fiscais."
          />
          <nav className="max-w-md space-y-1.5">
            {menuItems.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="flex items-center gap-3 rounded-lg border border-border bg-card px-4 py-3 text-sm transition-colors hover:bg-accent hover:text-accent-foreground"
              >
                <item.icon size={18} strokeWidth={1.75} className="text-muted-foreground" />
                <span className="flex-1">{item.label}</span>
                <ChevronRight size={16} className="text-muted-foreground" />
              </Link>
            ))}
          </nav>
        </div>
      </main>
    </div>
  );
}
