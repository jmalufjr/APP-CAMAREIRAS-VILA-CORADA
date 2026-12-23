import { notFound } from "next/navigation";
import { PageHeader } from "@/components/shared/page-header";
import { BackLink } from "@/components/shared/back-link";
import { getInboxItem, listInbox } from "@/lib/actions/purchase-inbox";
import { createClient } from "@/lib/supabase/server";
import { findDuplicates, describeMatch, type DupCandidate } from "@/lib/purchase-duplicates";
import { getExpenseCategories, getIngredients, getExpenseSettings } from "@/lib/actions/expense-model";
import { todayKey } from "@/lib/date";
import { getCurrentProfile } from "@/lib/actions/session";
import { PurchaseForm } from "../../nova/purchase-form";
import { DiscardButton } from "./discard-button";
import { RereadButton } from "../reread-button";

export default async function ConferirNotaPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const profile = await getCurrentProfile();
  const item = await getInboxItem(id);
  if (!item || item.status !== "aguardando") notFound();

  const [categories, ingredients, settings] = await Promise.all([getExpenseCategories(), getIngredients(), getExpenseSettings()]);
  const ai = item.ai_data;
  const all = await listInbox();
  const cands: DupCandidate[] = all.map((it) => ({
    key: it.id,
    date: it.ai_data?.date ?? it.message_date,
    supplier: it.ai_data?.supplier_name ?? "",
    docNumber: it.ai_data?.document_number ?? "",
    total: it.ai_data ? (it.ai_data.total_amount ?? it.ai_data.lines.reduce((sum, l) => sum + l.amount, 0)) : null,
  }));
  const allMatches = (await findDuplicates(await createClient(), cands, { compareAmongThemselves: true }))[item.id] ?? [];
  const dups = allMatches.filter((m) => m.source !== "conta_recorrente" && m.source !== "recorrente");
  const payableMatches = allMatches.filter((m) => m.source === "conta_recorrente");

  const lines = (ai?.lines ?? []).map((l) => ({
    description: l.description,
    categoryId: l.category_id ?? "",
    ingredientId: l.ingredient_id ?? "",
    quantity: String(l.quantity),
    amount: l.amount ? String(l.amount) : "",
    usefulLife: l.useful_life_months ? String(l.useful_life_months) : "",
  }));
  // Sem itens lidos mas com total: uma linha só com o total.
  if (lines.length === 0 && ai?.total_amount) {
    lines.push({ description: ai.supplier_name ?? "Compra", categoryId: "", ingredientId: "", quantity: "1", amount: String(ai.total_amount), usefulLife: "" });
  }

  return (
    <div className="space-y-6">
      <BackLink href="/contabil/compras/caixa" />
      <PageHeader
        title="Conferir nota"
        subtitle={`Mensagem de ${item.sender ?? "—"} em ${item.message_date.split("-").reverse().join("/")}. Os campos foram preenchidos pela IA: confira com a foto, corrija e lance.`}
      />
      {item.date_note && (
        <p className="rounded-lg bg-amber-500/15 px-3 py-2 text-sm text-amber-700 dark:text-amber-400">⚠ {item.date_note}</p>
      )}
      <div className="grid lg:grid-cols-2 gap-6 items-start">
        <div className="space-y-3">
          {item.image_url ? (
            item.is_pdf ? (
              <iframe src={item.image_url} className="w-full h-[70vh] rounded-lg border border-border" title="Nota" />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={item.image_url} alt="Foto da nota" className="w-full rounded-lg border border-border" />
            )
          ) : (
            <p className="text-sm text-muted-foreground">Esta mensagem não tem foto.</p>
          )}
          {item.note_text && (
            <div className="rounded-lg border border-border bg-card p-3 text-sm whitespace-pre-wrap">
              <p className="text-xs text-muted-foreground mb-1">Mensagem que acompanhou a nota</p>
              {item.note_text}
            </div>
          )}
          {dups.length > 0 && (
            <div className="rounded-lg border border-amber-500/50 bg-amber-500/10 p-3 text-sm">
              <p className="font-medium">⚠ Possível duplicata</p>
              <ul className="mt-1 list-disc pl-5 text-xs">
                {dups.map((m, i) => (
                  <li key={i}>{describeMatch(m)}</li>
                ))}
              </ul>
              <p className="text-xs mt-1 text-muted-foreground">Se for outra compra, lance normalmente (o sistema pede confirmação); se for a mesma, descarte.</p>
            </div>
          )}
          {payableMatches.length > 0 && (
            <div className="rounded-lg border border-amber-500/60 bg-amber-500/10 p-3 text-xs">
              <p className="font-medium">⚠ Esta nota parece ser de uma conta recorrente</p>
              <ul className="mt-1 list-disc pl-5">
                {payableMatches.map((m, i) => (
                  <li key={i}>{describeMatch(m)}</li>
                ))}
              </ul>
            </div>
          )}
          {item.ai_status === "erro" && <p className="text-sm text-red-600">A IA não conseguiu ler esta nota: {item.ai_error}</p>}
          {item.ai_status !== "lida" && (item.image_url || item.note_text) ? <RereadButton ids={[item.id]} label="Ler novamente com a IA" fullReload /> : null}
          <DiscardButton id={item.id} />
        </div>
        <PurchaseForm
          categories={categories.filter((c) => c.active)}
          ingredients={ingredients.filter((i) => i.active)}
          settings={settings}
          today={todayKey()}
          inboxId={item.id}
          isAdmin={profile.role === "admin"}
          initial={{
            date: ai?.date ?? item.message_date,
            supplier: ai?.supplier_name ?? "",
            docNumber: ai?.document_number ?? "",
            payment: ai?.payment_method ?? "pix",
            notes: item.note_text ?? "",
            lines,
          }}
        />
      </div>
    </div>
  );
}
