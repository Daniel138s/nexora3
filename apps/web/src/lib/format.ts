export function greeting(date = new Date()): string {
  const hour = date.getHours();
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

export function formatTimeRange(startIso: string, endIso: string, timeZone: string, locale: "fa" | "en" = "en"): string {
  const fmt = new Intl.DateTimeFormat(locale === "fa" ? "fa-IR" : "en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone });
  return `${fmt.format(new Date(startIso))} – ${fmt.format(new Date(endIso))}`;
}

export function formatLongDate(date: Date, timeZone: string, locale: "fa" | "en" = "en"): string {
  return new Intl.DateTimeFormat(locale === "fa" ? "fa-IR-u-ca-persian" : "en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone }).format(date);
}

export function formatDue(iso: string | null, timeZone: string, locale: "fa" | "en" = "en"): string {
  if (!iso) return locale === "fa" ? "بدون مهلت" : "No deadline";
  const text = new Intl.DateTimeFormat(locale === "fa" ? "fa-IR-u-ca-persian" : "en-US", { month: "short", day: "numeric", year: "numeric", timeZone }).format(new Date(iso));
  return locale === "fa" ? `مهلت ${text}` : `Due ${text}`;
}

export function formatDuration(minutes: number | null | undefined, locale: "fa" | "en" = "en"): string {
  if (!minutes) return "";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (locale === "fa") {
    const number = new Intl.NumberFormat("fa-IR");
    return [h ? `${number.format(h)} ساعت` : "", m ? `${number.format(m)} دقیقه` : ""].filter(Boolean).join(" و ");
  }
  if (h === 0) return `${m}m`;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

export function formatShortDate(iso: string | null, timeZone: string, locale: "fa" | "en" = "en"): string {
  if (!iso) return "";
  return new Intl.DateTimeFormat(locale === "fa" ? "fa-IR-u-ca-persian" : "en-US", { month: "short", day: "numeric", timeZone }).format(new Date(iso));
}

export function formatRelativeDays(iso: string, timeZone: string, today: string, locale: "fa" | "en" = "en"): string {
  const [ty, tm, td] = today.split("-").map(Number) as [number, number, number];
  const [dy, dm, dd] = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" })
    .format(new Date(iso))
    .split("-")
    .map(Number) as [number, number, number];
  const diff = Math.round((Date.UTC(dy, dm - 1, dd) - Date.UTC(ty, tm - 1, td)) / 86_400_000);
  if (locale === "fa") {
    const number = new Intl.NumberFormat("fa-IR");
    if (diff === 0) return "امروز";
    if (diff === 1) return "فردا";
    if (diff === -1) return "دیروز";
    if (diff < 0) return `${number.format(-diff)} روز پیش`;
    return `${number.format(diff)} روز دیگر`;
  }
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  if (diff === -1) return "Yesterday";
  if (diff < 0) return `${-diff} days ago`;
  return `In ${diff} days`;
}
