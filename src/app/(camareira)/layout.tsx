import { getCurrentProfile } from "@/lib/actions/session";
import { AppSidebar } from "@/components/shared/app-sidebar";
import { menuRecolhido } from "@/lib/menu-recolhido";

export default async function CamareiraLayout({ children }: { children: React.ReactNode }) {
  const profile = await getCurrentProfile();

  return (
    <div className="flex flex-col lg:flex-row min-h-screen bg-background">
      <AppSidebar role={profile.role === "admin" ? "admin" : profile.role === "gerente_operacional" ? "gerente" : "camareira"} userName={profile.name} recolhido={await menuRecolhido()} />
      <main className="flex-1 min-w-0 p-4 sm:p-6 lg:p-8 max-w-5xl">{children}</main>
    </div>
  );
}
