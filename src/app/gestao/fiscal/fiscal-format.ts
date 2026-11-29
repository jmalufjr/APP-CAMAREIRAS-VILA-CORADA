/** Formatação de tela da área fiscal. Só funções puras, sem servidor: valem em página, componente e teste. */

const ZONE = "America/Fortaleza";

export function money(cents: number | null | undefined, fallback = "—"): string {
  return typeof cents === "number" && Number.isFinite(cents)
    ? new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100)
    : fallback;
}

export function count(value: number): string {
  return value.toLocaleString("pt-BR");
}

/** "noun" no singular; o plural é passado quando não é só acrescentar "s". */
export function plural(value: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count(value)} ${value === 1 ? singular : pluralForm}`;
}

function valid(value: string | null | undefined): value is string {
  return !!value && Number.isFinite(Date.parse(value));
}

/** Data e hora de um instante, no horário da pousada. */
export function dateTime(value: string | null | undefined, fallback = "—"): string {
  if (!valid(value)) return fallback;
  return new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: ZONE }).format(new Date(value));
}

/** Só a data de um instante, no horário da pousada. */
export function dateOnly(value: string | null | undefined, fallback = "—"): string {
  if (!valid(value)) return fallback;
  return new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeZone: ZONE }).format(new Date(value));
}

/** "AAAA-MM-DD" → "DD/MM/AAAA" (dia de calendário, sem fuso). */
export function calendarDay(value: string | null | undefined, fallback = "—"): string {
  return value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value.split("-").reverse().join("/") : fallback;
}

/** Dia de calendário (AAAA-MM-DD) de um instante, no horário da pousada. */
export function dayKey(value: Date | string): string {
  const date = typeof value === "string" ? new Date(value) : value;
  const parts = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: ZONE }).formatToParts(date);
  const part = (type: string) => parts.find(item => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

export function monthKey(value: Date | string = new Date()): string {
  return dayKey(value).slice(0, 7);
}

export function isMonthKey(value: string | undefined | null): value is string {
  return !!value && /^20\d{2}-(0[1-9]|1[0-2])$/.test(value);
}

/** "2026-11" → "novembro de 2026". */
export function monthLabel(month: string): string {
  if (!isMonthKey(month)) return "—";
  const [year, index] = month.split("-").map(Number);
  return new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(year, index - 1, 1)));
}

/** Os últimos meses, do atual para trás, para o seletor "Mês". */
export function recentMonths(total: number, now: Date = new Date()): string[] {
  const [year, month] = monthKey(now).split("-").map(Number);
  return Array.from({ length: total }, (_, offset) => {
    const date = new Date(Date.UTC(year, month - 1 - offset, 1));
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
  });
}

/** Dia de calendário N dias antes de hoje (horário da pousada). */
export function daysAgoKey(days: number, now: Date = new Date()): string {
  const [year, month, day] = dayKey(now).split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day - days)).toISOString().slice(0, 10);
}

/** Quanto tempo faz, em palavras: "agora há pouco", "há 40 minutos", "há 3 horas", "há 2 dias". */
export function elapsed(value: string | null | undefined, now: Date = new Date()): string {
  if (!valid(value)) return "nunca";
  const minutes = Math.floor((now.getTime() - Date.parse(value)) / 60_000);
  if (minutes < 2) return "agora há pouco";
  if (minutes < 60) return `há ${minutes} minutos`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours === 1 ? "há 1 hora" : `há ${hours} horas`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "há 1 dia" : `há ${days} dias`;
}

/** Quanto falta, em palavras: "em 25 minutos", "em 2 horas". Passado ou ausente devolve null. */
export function remaining(value: string | null | undefined, now: Date = new Date()): string | null {
  if (!valid(value)) return null;
  const minutes = Math.ceil((Date.parse(value) - now.getTime()) / 60_000);
  if (minutes <= 0) return null;
  if (minutes < 60) return minutes === 1 ? "em 1 minuto" : `em ${minutes} minutos`;
  const hours = Math.round(minutes / 60);
  return hours === 1 ? "em 1 hora" : `em ${hours} horas`;
}

/**
 * CNPJ ou CPF com o miolo escondido: só o começo e os dois dígitos finais aparecem.
 * Qualquer outro texto volta só como "documento informado".
 */
export function maskTaxDocument(value: string | null | undefined): string {
  const digits = (value ?? "").replace(/\D/g, "");
  if (digits.length === 14) return `${digits.slice(0, 2)}.•••.•••/${digits.slice(8, 12)}-${digits.slice(12)}`;
  if (digits.length === 11) return `•••.•••.${digits.slice(6, 9)}-${digits.slice(9)}`;
  return digits ? "documento informado" : "—";
}

/** CNPJ ou CPF de fornecedor com a pontuação de costume. Texto fora do padrão volta vazio. */
export function formatTaxDocument(value: string | null | undefined): string {
  const digits = (value ?? "").replace(/\D/g, "");
  if (digits.length === 14) return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8, 12)}-${digits.slice(12)}`;
  if (digits.length === 11) return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}`;
  return "";
}

/** Chave de acesso longa mostrada só pelo final, para conferência. */
export function keyTail(value: string | null | undefined, size = 8): string {
  const digits = (value ?? "").replace(/\D/g, "");
  return digits.length >= size ? `…${digits.slice(-size)}` : "—";
}

/** Texto de busca sem acento e em minúsculas. */
export function normalizeText(value: string | null | undefined): string {
  return (value ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}

/** Página pedida na URL: inteiro de 1 em diante; qualquer outra coisa vira 1. */
export function pageParam(value: string | undefined): number {
  return value && /^[1-9]\d{0,4}$/.test(value) ? Number(value) : 1;
}

export function paginate<T>(items: readonly T[], requestedPage: number, pageSize: number) {
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
  const page = Math.min(pageCount, Math.max(1, Number.isSafeInteger(requestedPage) ? requestedPage : 1));
  return { page, pageCount, total: items.length, items: items.slice((page - 1) * pageSize, page * pageSize) };
}
