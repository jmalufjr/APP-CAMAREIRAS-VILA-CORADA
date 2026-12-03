"use client";

import { useId, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { BRAZIL_STATES, cepDigits, formatCep, GUEST_FORM_FILE_MAX, type GuestFormField } from "@/gestao/lib/guest-form/guest-form";
import styles from "./ficha.module.css";

type Prefill = { name: string; email: string; phone: string };
type Values = Record<"name" | "cpf" | "passport" | "email" | "phone" | "cep" | "street" | "number" | "complement" | "district" | "city" | "state"
  | "countryName" | "addressText" | "invoiceName" | "invoiceDocument", string>;

/** Foto grande demais: reduz no próprio aparelho (lado maior 2000 px, JPG) antes de enviar. PDF não muda. */
async function shrinkImage(file: File): Promise<File> {
  if (!/^image\/(jpeg|png)$/.test(file.type) || file.size <= 2.5 * 1024 * 1024) return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", 0.85));
    return blob ? new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" }) : file;
  } catch {
    return file;
  }
}

export function GuestFormPage({ token, stay, prefill, expiresAt }: {
  token: string; stay: { checkIn: string; checkOut: string } | null; prefill: Prefill; expiresAt: string;
}) {
  const id = useId();
  const [values, setValues] = useState<Values>({ name: prefill.name, cpf: "", passport: "", email: prefill.email, phone: prefill.phone, cep: "",
    street: "", number: "", complement: "", district: "", city: "", state: "", countryName: "", addressText: "", invoiceName: "", invoiceDocument: "" });
  const [documentType, setDocumentType] = useState<"cpf" | "passport">("cpf");
  const [country, setCountry] = useState<"BR" | "other">("BR");
  const [invoiceMode, setInvoiceMode] = useState<"self" | "other">("self");
  const [consent, setConsent] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<{ field: GuestFormField | null; message: string } | null>(null);
  const [cepState, setCepState] = useState<"idle" | "busy" | "notFound">("idle");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const lastCep = useRef("");

  const set = (key: keyof Values) => (event: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setValues(current => ({ ...current, [key]: event.target.value }));
  const fieldError = (field: GuestFormField) => error?.field === field ? error.message : null;
  const invalid = (field: GuestFormField) => error?.field === field ? true : undefined;

  async function findCep(raw: string) {
    const digits = cepDigits(raw);
    if (digits.length !== 8 || digits === lastCep.current) return;
    lastCep.current = digits;
    setCepState("busy");
    try {
      const response = await fetch(`/api/ficha/${token}/cep`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ cep: digits }) });
      const body = await response.json() as { ok?: boolean; found?: boolean; street?: string; district?: string; city?: string; state?: string };
      if (!body.ok || !body.found) { setCepState("notFound"); return; }
      setValues(current => ({ ...current, street: body.street || current.street, district: body.district || current.district,
        city: body.city || current.city, state: body.state || current.state }));
      setCepState("idle");
    } catch {
      setCepState("notFound");
    }
  }

  async function pickFile(event: ChangeEvent<HTMLInputElement>) {
    const chosen = event.target.files?.[0] ?? null;
    if (!chosen) { setFile(null); return; }
    const ready = await shrinkImage(chosen);
    if (ready.size > GUEST_FORM_FILE_MAX) {
      setError({ field: "file", message: "O arquivo pode ter até 4 MB. Tire uma foto do documento ou envie um PDF menor." });
      event.target.value = "";
      setFile(null);
      return;
    }
    if (error?.field === "file") setError(null);
    setFile(ready);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    const form = new FormData();
    for (const [key, value] of Object.entries(values)) form.set(key, value);
    form.set("documentType", documentType);
    form.set("country", country);
    form.set("invoiceMode", invoiceMode);
    if (consent) form.set("consent", "on");
    if (file) form.set("document", file, file.name);
    try {
      const response = await fetch(`/api/ficha/${token}`, { method: "POST", body: form });
      const body = await response.json().catch(() => null) as { ok?: boolean; message?: string; field?: GuestFormField } | null;
      if (body?.ok) { setDone(true); window.scrollTo({ top: 0 }); return; }
      setError({ field: body?.field ?? null, message: body?.message ?? "Não foi possível enviar agora. Tente de novo em instantes." });
    } catch {
      setError({ field: null, message: "Sem conexão. Confira a internet e tente de novo." });
    } finally {
      setBusy(false);
    }
  }

  if (done) return <section className={styles.card}>
    <p className={styles.brand}>Vila Corada</p>
    <h1 className={styles.title}>Ficha enviada</h1>
    <p className={styles.text}>Obrigado! Seus dados chegaram à recepção. Se precisar corrigir algo, fale com a gente.</p>
  </section>;

  const recipientName = invoiceMode === "other" ? values.invoiceName.trim() : values.name.trim();
  const recipientDocument = invoiceMode === "other" ? values.invoiceDocument.trim()
    : documentType === "cpf" ? values.cpf.trim() : "";
  const expires = new Date(expiresAt);
  const text = (key: keyof Values, label: string, field: GuestFormField, options: { type?: string; autoComplete?: string; inputMode?: "numeric" | "tel" | "email" | "text"; max?: number; required?: boolean } = {}) =>
    <div className={styles.field}>
      <label htmlFor={`${id}-${key}`}>{label}</label>
      <input id={`${id}-${key}`} className={styles.input} type={options.type ?? "text"} value={values[key]} onChange={set(key)} maxLength={options.max ?? 150}
        autoComplete={options.autoComplete} inputMode={options.inputMode} required={options.required ?? true} aria-invalid={invalid(field)}
        aria-describedby={fieldError(field) ? `${id}-${key}-error` : undefined}/>
      {fieldError(field) ? <p id={`${id}-${key}-error`} className={styles.error}>{fieldError(field)}</p> : null}
    </div>;

  return <form className={styles.card} onSubmit={submit} noValidate>
    <p className={styles.brand}>Vila Corada</p>
    <h1 className={styles.title}>Ficha do hóspede</h1>
    <p className={styles.text}>Preencha ou confira seus dados para a sua estadia{stay?.checkIn ? <> de <strong>{stay.checkIn}</strong> a <strong>{stay.checkOut}</strong></> : null}.
      Leva menos de dois minutos.</p>
    <p className={styles.muted}>Este link vale até {expires.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })} e só aceita um envio.</p>

    <div className={styles.section}>
      <h2 className={styles.sectionTitle}>Seus dados</h2>
      <div className={styles.grid}>
        {text("name", "Nome completo", "name", { autoComplete: "name" })}
        <div className={styles.field}>
          <span className={styles.label}>Documento</span>
          <div className={styles.choices} role="radiogroup" aria-label="Tipo de documento">
            <label className={styles.choice}><input type="radio" name="documentType" checked={documentType === "cpf"} onChange={() => setDocumentType("cpf")}/>CPF</label>
            <label className={styles.choice}><input type="radio" name="documentType" checked={documentType === "passport"} onChange={() => setDocumentType("passport")}/>Passaporte (estrangeiro)</label>
          </div>
        </div>
        {documentType === "cpf"
          ? text("cpf", "CPF", "document", { inputMode: "numeric", max: 14, autoComplete: "off" })
          : text("passport", "Número do passaporte", "document", { max: 20, autoComplete: "off" })}
        <div className={`${styles.grid} ${styles.grid2}`}>
          {text("email", "E-mail", "email", { type: "email", inputMode: "email", autoComplete: "email", max: 80 })}
          {text("phone", "Telefone com DDD", "phone", { type: "tel", inputMode: "tel", autoComplete: "tel", max: 30 })}
        </div>
      </div>
    </div>

    <div className={styles.section}>
      <h2 className={styles.sectionTitle}>Endereço</h2>
      <div className={styles.choices} role="radiogroup" aria-label="País do endereço" style={{ marginBottom: 12 }}>
        <label className={styles.choice}><input type="radio" name="country" checked={country === "BR"} onChange={() => setCountry("BR")}/>No Brasil</label>
        <label className={styles.choice}><input type="radio" name="country" checked={country === "other"} onChange={() => setCountry("other")}/>Em outro país</label>
      </div>
      {country === "BR" ? <div className={styles.grid}>
        <div className={styles.field}>
          <label htmlFor={`${id}-cep`}>CEP</label>
          <input id={`${id}-cep`} className={styles.input} inputMode="numeric" autoComplete="postal-code" maxLength={9} value={values.cep}
            onChange={event => { const digits = cepDigits(event.target.value); setValues(current => ({ ...current, cep: formatCep(digits) })); if (digits.length === 8) void findCep(digits); }}
            onBlur={event => void findCep(event.target.value)} aria-invalid={invalid("cep")}/>
          {fieldError("cep") ? <p className={styles.error}>{fieldError("cep")}</p>
            : <p className={styles.muted}>{cepState === "busy" ? "Buscando o endereço…" : cepState === "notFound" ? "Não achamos este CEP: preencha o endereço abaixo." : "Digite o CEP: o endereço é preenchido sozinho."}</p>}
        </div>
        <div className={`${styles.grid} ${styles.grid3}`}>
          {text("street", "Rua", "street", { autoComplete: "address-line1", max: 120 })}
          {text("number", "Número", "number", { max: 20 })}
          {text("complement", "Complemento", "complement", { autoComplete: "address-line2", max: 80, required: false })}
        </div>
        <div className={`${styles.grid} ${styles.grid3}`}>
          {text("district", "Bairro", "district", { max: 80 })}
          {text("city", "Cidade", "city", { autoComplete: "address-level2", max: 80 })}
          <div className={styles.field}>
            <label htmlFor={`${id}-state`}>Estado</label>
            <select id={`${id}-state`} className={styles.input} value={values.state} onChange={set("state")} aria-invalid={invalid("state")}>
              <option value="">—</option>
              {BRAZIL_STATES.map(state => <option key={state} value={state}>{state}</option>)}
            </select>
            {fieldError("state") ? <p className={styles.error}>{fieldError("state")}</p> : null}
          </div>
        </div>
      </div> : <div className={styles.grid}>
        {text("countryName", "País", "countryName", { autoComplete: "country-name", max: 60 })}
        <div className={styles.field}>
          <label htmlFor={`${id}-addressText`}>Endereço completo</label>
          <textarea id={`${id}-addressText`} className={styles.input} rows={3} maxLength={300} value={values.addressText} onChange={set("addressText")} aria-invalid={invalid("addressText")}/>
          {fieldError("addressText") ? <p className={styles.error}>{fieldError("addressText")}</p> : null}
        </div>
      </div>}
    </div>

    <div className={styles.section}>
      <h2 className={styles.sectionTitle}>Documento de identidade</h2>
      <div className={styles.field}>
        <label htmlFor={`${id}-file`}>Foto ou PDF do documento (RG, CNH ou passaporte) <small>· opcional, até 4 MB</small></label>
        <input id={`${id}-file`} className={styles.input} type="file" accept="application/pdf,image/jpeg,image/png" onChange={event => void pickFile(event)} aria-invalid={invalid("file")}/>
        {fieldError("file") ? <p className={styles.error}>{fieldError("file")}</p> : null}
      </div>
    </div>

    <div className={styles.section}>
      <h2 className={styles.sectionTitle}>Notas fiscais</h2>
      <div className={styles.notice}>
        Ao fim da estadia, a Vila Corada emite:
        <ul>
          <li><strong>nota fiscal de serviço</strong> da hospedagem;</li>
          <li><strong>nota fiscal de consumo</strong> (frigobar, bar e restaurante), caso haja consumo.</li>
        </ul>
        Diga em nome de quem as notas devem sair.
      </div>
      <div className={styles.choices} role="radiogroup" aria-label="Em nome de quem saem as notas" style={{ margin: "12px 0" }}>
        <label className={styles.choice}><input type="radio" name="invoiceMode" checked={invoiceMode === "self"} onChange={() => setInvoiceMode("self")}/>No meu nome</label>
        <label className={styles.choice}><input type="radio" name="invoiceMode" checked={invoiceMode === "other"} onChange={() => setInvoiceMode("other")}/>Outra pessoa ou empresa</label>
      </div>
      {invoiceMode === "other" ? <div className={`${styles.grid} ${styles.grid2}`}>
        {text("invoiceName", "Nome ou razão social", "invoiceName", { autoComplete: "organization" })}
        {text("invoiceDocument", "CPF ou CNPJ", "invoiceDocument", { inputMode: "numeric", max: 18, autoComplete: "off" })}
      </div> : null}
      <p className={styles.recipient}>As notas sairão em nome de: {recipientName || "—"}{recipientDocument ? ` · ${invoiceMode === "other" ? "CPF/CNPJ" : "CPF"} ${recipientDocument}` : ""}</p>
      {invoiceMode === "self" && documentType === "passport"
        ? <p className={styles.muted}>Sem CPF, a nota sai com o seu nome; a recepção confere com você na saída.</p> : null}
    </div>

    <div className={styles.section}>
      <label className={styles.consent}>
        <input type="checkbox" checked={consent} onChange={event => setConsent(event.target.checked)} aria-invalid={invalid("consent")}/>
        <span>Confirmo que os dados estão corretos e autorizo a Vila Corada a usá-los no cadastro da estadia e na emissão das notas fiscais.</span>
      </label>
      {fieldError("consent") ? <p className={styles.error}>{fieldError("consent")}</p> : null}
    </div>

    {error ? <p className={styles.alert} role="alert">{error.message}</p> : null}
    <button type="submit" className={styles.submit} disabled={busy}>{busy ? "Enviando…" : "Enviar ficha"}</button>
  </form>;
}
