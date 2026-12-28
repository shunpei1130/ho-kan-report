import { sqliteTable, text, integer, blob, index } from "drizzle-orm/sqlite-core";
import { z } from "zod";

// Each practice has an encrypted, revision-controlled record book. Original binaries
// are separate from the book so they can be opened and rotated one page at a time.
export const stations = sqliteTable("stations", {
  id: text("id").primaryKey(),
  version: integer("version").notNull(),
  joinKey: text("join_key").notNull().unique(),
  data: blob("data", { mode: "buffer" }).notNull(),
  demoOwner: text("demo_owner").unique(),
});
export const users = sqliteTable(
  "users",
  {
    id: text("id").primaryKey(),
    station: text("station")
      .notNull()
      .references(() => stations.id),
    login: text("login").notNull().unique(),
    hash: text("hash").notNull(),
    role: text("role").notNull(),
    profile: blob("profile", { mode: "buffer" }).notNull(),
    enabled: integer("enabled", { mode: "boolean" }).notNull(),
  },
  (t) => [index("members").on(t.station)],
);
export const sessions = sqliteTable("sessions", {
  visitor: text("visitor").primaryKey(),
  user: text("user")
    .notNull()
    .references(() => users.id),
  expires: integer("expires").notNull(),
  proof: text("proof").notNull(),
});
export const originals = sqliteTable(
  "originals",
  {
    id: text("id").primaryKey(),
    station: text("station")
      .notNull()
      .references(() => stations.id),
    bytes: blob("bytes", { mode: "buffer" }).notNull(),
  },
  (t) => [index("stored_files").on(t.station)],
);
export const helpdesk = sqliteTable("helpdesk", {
  id: text("id").primaryKey(),
  payload: blob("payload", { mode: "buffer" }).notNull(),
});

export const kinds = [
  "訪問看護指示書",
  "特別訪問看護指示書",
  "在宅患者訪問点滴注射指示書",
  "精神科訪問看護指示書",
  "精神科特別訪問看護指示書",
] as const;
export const labels = ["訪問看護", "特別訪問看護", "在宅点滴", "精神科訪問看護", "精神科特別"] as const;
export const periods = ["6か月", "14日", "7日", "6か月", "14日"];
export const patientStates = ["介入中", "一時休止", "入院中", "介入終了", "死亡"] as const;
export const categories = ["一般", "訪問記録", "医師への引き継ぎ", "注意"] as const;
export const stages = ["未依頼", "返送待ち", "受領", "不備", "差し替え"] as const;
export const roles = ["管理者", "職員", "閲覧のみ"] as const;
export type Role = (typeof roles)[number];
export const sexes = ["未選択", "女性", "男性", "その他"] as const;
export const tiers = [
  { name: "フリー", limit: 10, monthly: 0, annual: 0 },
  { name: "スタンダード30", limit: 30, monthly: 5000, annual: 55000 },
  { name: "スタンダード50", limit: 50, monthly: 10000, annual: 110000 },
  { name: "無制限", limit: Infinity, monthly: 15000, annual: 165000 },
];
export const policy = "検証版 1.0";
export const ruleLink = "https://kouseikyoku.mhlw.go.jp/tokaihokuriku/000433602.pdf";
const pad = (n: number) => String(n).padStart(2, "0");
export const dateAt = (time = Date.now()) => new Date(time + 9 * 3600000).toISOString().slice(0, 10);
export const stamp = (time = Date.now()) =>
  new Date(time + 9 * 3600000).toISOString().slice(0, 16).replace("T", " ");
export const dateValid = (s: string) =>
  /^(18|19|20|21)\d\d-\d\d-\d\d$/.test(s) &&
  !Number.isNaN(Date.parse(s)) &&
  new Date(s).toISOString().slice(0, 10) === s;
export const shift = (s: string, n: number) =>
  dateValid(s) ? new Date(Date.parse(s) + 86400000 * n).toISOString().slice(0, 10) : "";
export const days = (s: string, t = dateAt()) => Math.round((Date.parse(s) - Date.parse(t)) / 86400000);
export const nice = (s: string) => (s ? s.replaceAll("-", "/") : "未設定");
export const jp = (s: string) =>
  dateValid(s)
    ? new Intl.DateTimeFormat("ja-JP-u-ca-japanese", {
        era: "short",
        year: "numeric",
        month: "long",
        day: "numeric",
        timeZone: "Asia/Tokyo",
      }).format(new Date(s))
    : "";
export function parseDate(s: string) {
  const raw = String(s || "")
    .normalize("NFKC")
    .replace(/[\s　]/g, "")
    .replace(/^([mtshr])\./i, "$1")
    .replace(/^(\d{4})(\d\d)(\d\d)$/, "$1/$2/$3");
  const m = raw.match(
    /^(明治|大正|昭和|平成|令和|[mtshr])?(\d{1,4}|元)[年./-](\d{1,2})[月./-](\d{1,2})日?$/i,
  );
  if (!m) return "";
  const era: Record<string, number> = {
    明治: 1867,
    大正: 1911,
    昭和: 1925,
    平成: 1988,
    令和: 2018,
    M: 1867,
    T: 1911,
    S: 1925,
    H: 1988,
    R: 2018,
  };
  const y = Number(m[2] === "元" ? 1 : m[2]) + (era[(m[1] || "").toUpperCase()] || 0);
  const out = y + "-" + pad(+m[3]) + "-" + pad(+m[4]);
  if (!dateValid(out)) return "";
  if (m[1]) {
    const eraName =
      ({ M: "明治", T: "大正", S: "昭和", H: "平成", R: "令和" } as Record<string, string>)[
        m[1].toUpperCase()
      ] || m[1];
    if (!jp(out).startsWith(eraName)) return "";
  }
  return out;
}
// With a start-inclusive period, Jan 1 through Jun 30 is six months.
// If the anniversary is missing (e.g. Feb 31), stop at the end of the month.
export function inclusiveMonthEnd(s: string, months: number) {
  if (!dateValid(s) || !Number.isInteger(months) || months < 1) return "";
  const [y, m, d] = s.split("-").map(Number);
  const monthEnd = new Date(Date.UTC(y, m + months, 0)).getUTCDate();
  return new Date(Date.UTC(y, m + months - 1, Math.min(d - 1, monthEnd))).toISOString().slice(0, 10);
}
export function maxEnd(kind: number, s: string) {
  if (kind === 1 || kind === 4 || kind === 2) return shift(s, kind === 2 ? 6 : 13);
  return inclusiveMonthEnd(s, 6);
}
const small = z.string().trim().max(180);
const nameVal = z.string().trim().min(1, "名称を入力してください").max(100);
const id = z.string().max(80);
const dated = z.string().refine(dateValid, "日付を確認してください");
const textVal = z.string().max(8000);
export const patientInput = z.object({
  id,
  name: nameVal,
  kana: small,
  birth: z.union([dated, z.literal("")]),
  sex: z.enum(sexes),
  status: z.enum(patientStates),
  phone: small,
  address: z.string().max(500),
  clinic: small,
  doctor: small,
  disease: z.string().max(1500),
  fax: small,
  contact: small,
  number: small,
});
export type PatientInput = z.infer<typeof patientInput>;
export type Memo = {
  id: string;
  body: string;
  category: (typeof categories)[number];
  at: string;
  author: string;
};
export type Patient = PatientInput & { memos: Memo[]; deleted: boolean };
export const blankPatient = (): PatientInput => ({
  id: "",
  name: "",
  birth: "",
  kana: "",
  sex: "未選択",
  status: "介入中",
  phone: "",
  address: "",
  clinic: "",
  doctor: "",
  disease: "",
  fax: "",
  contact: "",
  number: "",
});
export const fileInput = z.object({ name: nameVal, data: z.string().max(9100000) });
export type Attachment = z.infer<typeof fileInput>;
export type Original = { id: string; name: string; type: string; pages: number; size: number };
export const orderInput = z.object({
  id,
  patient: id,
  kind: z.number().int().min(0).max(4),
  start: dated,
  end: dated,
  issued: dated,
  doctor: small,
  clinic: small,
  raw: textVal,
  summary: textVal,
  form: small,
  assignee: small,
});
export type OrderInput = z.infer<typeof orderInput>;
export type Order = OrderInput & { closed: boolean; deleted: boolean; files: Original[] };
export const blankOrder = (p?: PatientInput, start = dateAt(), kind = 0): OrderInput => ({
  id: "",
  patient: p?.id || "",
  kind,
  start,
  end: maxEnd(kind, start),
  issued: start,
  doctor: p?.doctor || "",
  clinic: p?.clinic || "",
  raw: "",
  summary: "",
  assignee: "",
  form: "",
});
export const letterInput = z.object({
  id,
  order: id,
  style: z.enum(["連絡書", "FAX送付状"]),
  stage: z.enum(stages),
  date: dated,
  doctor: nameVal,
  clinic: nameVal,
  fax: small,
  subject: nameVal,
  body: z.string().trim().min(1).max(5000),
  owner: nameVal,
  note: z.string().max(1000),
  from: nameVal,
  tel: small,
  senderFax: small,
  address: small,
  start: dated,
  end: dated,
});
export type LetterInput = z.infer<typeof letterInput>;
export type Letter = LetterInput & {
  patientName: string;
  birth: string;
  kind: number;
  history: { stage: (typeof stages)[number]; note: string; author: string; at: string }[];
  updated: string;
};
export const templateInput = z.object({ id, name: nameVal, body: z.string().trim().min(1).max(3000) });
export type Template = z.infer<typeof templateInput>;
export const settingsInput = z.object({
  name: nameVal,
  address: small,
  manager: small,
  phone: small,
  fax: small,
  lead: z.array(z.number().int().min(0).max(90)).length(5),
  emails: z.array(z.string().email().max(180)).max(10),
  mailing: z.boolean(),
  hour: z.number().int().min(0).max(23),
  tier: z.number().int().min(0).max(3),
  cycle: z.enum(["月払い", "年払い"]),
});
export type Settings = z.infer<typeof settingsInput>;
export type Outbox = {
  id: string;
  at: string;
  to: string;
  subject: string;
  body: string;
  status: string;
  auto: boolean;
};
export type LogItem = { at: string; actor: string; event: string };
export type Book = {
  settings: Settings;
  code: string;
  patients: Patient[];
  orders: Order[];
  templates: Template[];
  letters: Letter[];
  history: LogItem[];
  outbox: Outbox[];
  lastRun: string;
  trialUntil?: string;
  planStart?: string;
  trialRedeemed?: boolean;
  cancelOn?: string;
};
export function historyOnly(b: Book, today = dateAt()) {
  return (
    b.settings.tier !== 0 && !!((b.trialUntil && b.trialUntil < today) || (b.cancelOn && b.cancelOn < today))
  );
}
export function currentEnd(b: Book, today = dateAt()) {
  if (!b.settings.tier) return "";
  if (b.cancelOn || b.trialUntil) return b.cancelOn || b.trialUntil || "";
  const start = b.planStart || today;
  const span = b.settings.cycle === "年払い" ? 12 : 1;
  const months =
    (Number(today.slice(0, 4)) - Number(start.slice(0, 4))) * 12 +
    Number(today.slice(5, 7)) -
    Number(start.slice(5, 7));
  const n = Math.max(1, Math.ceil(months / span));
  const end = inclusiveMonthEnd(start, n * span);
  return end < today ? inclusiveMonthEnd(start, (n + 1) * span) : end;
}
export type Profile = {
  name: string;
  email: string;
  consent: string;
  version: string;
  method: "パスワード" | "Google" | "デモ";
  google?: string;
  seen?: string[];
};
export type Member = Pick<Profile, "name" | "email" | "consent" | "version" | "method"> & {
  id: string;
  role: Role;
  enabled: boolean;
};
export type State = Book & {
  revision: number;
  me: Member;
  members: Member[];
  demo: boolean;
  today: string;
  mailReady: boolean;
  seen: string[];
  org: string;
};
export type Start = { googleId: string; authenticated: boolean; proof?: string; demo?: boolean };
export type ParseResult = Partial<PatientInput & OrderInput> & {
  transcript: string;
  warnings: string[];
  method: string;
  mixed?: boolean;
};
export const systemTemplates = [
  {
    id: "standard",
    name: "継続のお願い",
    body: "平素より大変お世話になっております。\n現在の指示期間がまもなく満了となります。引き続き訪問看護が必要な場合は、次回分の指示書をご発行くださいますようお願いいたします。\nお忙しいところ恐縮ですが、よろしくお願い申し上げます。",
  },
  {
    id: "again",
    name: "返送のご確認",
    body: "先日お願いしました指示書につきまして、進捗を確認させていただきたくご連絡いたしました。行き違いでしたらご容赦ください。",
  },
  {
    id: "missing",
    name: "記載内容のご確認",
    body: "ご返送いただいた指示書につきまして、下記の内容をご確認のうえ、再発行をご検討いただけますと幸いです。\n確認事項：",
  },
];
export function activeOrders(book: Book) {
  const ids = new Set(book.patients.filter((p) => !p.deleted).map((p) => p.id));
  return book.orders.filter((o) => ids.has(o.patient) && !o.deleted);
}
export function phase(o: Order, s: Settings, today = dateAt()) {
  const d = days(o.end, today);
  if (o.closed) return { label: "終了", tone: "gray", key: "closed" };
  if (d < 0) return { label: "期限切れ " + -d + "日", tone: "red", key: "late" };
  if (o.start > today) return { label: "開始前", tone: "blue", key: "future" };
  return {
    label: d ? "残り" + d + "日" : "本日まで",
    tone: d <= s.lead[o.kind] ? "amber" : "green",
    key: d <= s.lead[o.kind] ? "soon" : "ok",
  };
}
export function due(book: Book, today = dateAt()) {
  return activeOrders(book)
    .filter((o) => ["late", "soon"].includes(phase(o, book.settings, today).key))
    .sort((a, b) => a.end.localeCompare(b.end));
}
export const noticeId = (o: Order, t: string) => o.id + "_" + o.end + "_" + t;
export function cautions(o: OrderInput, book: Book) {
  const list: string[] = [];
  if (!dateValid(o.start) || !dateValid(o.end) || !dateValid(o.issued)) return list;
  const max = maxEnd(o.kind, o.start);
  if (o.end > max)
    list.push("終了日が目安の最長期間（" + periods[o.kind] + "・" + nice(max) + "まで）を超えています。");
  if ([1, 2, 4].includes(o.kind) && o.issued !== o.start && o.end > maxEnd(o.kind, o.issued))
    list.push("指示日から数えた期間が" + periods[o.kind] + "を超えています。原本の日付を確認してください。");
  if (o.patient) {
    const other = activeOrders(book).filter(
      (x) => x.id !== o.id && x.patient === o.patient && x.kind === o.kind,
    );
    const count = other.filter((x) => x.issued.slice(0, 7) === o.issued.slice(0, 7)).length;
    if (o.kind === 1 && count >= 1)
      list.push(
        "同月の特別訪問看護指示書は" +
          (count + 1) +
          "件目です。" +
          (count === 1 ? "加算は原則月1回です。例外要件を確認してください。" : "月2件の目安を超えています。"),
      );
    if (o.kind === 4 && count >= 1)
      list.push("同月の精神科特別訪問看護指示書は" + (count + 1) + "件目です。月1件の目安を超えています。");
    if (other.some((x) => !x.closed && x.start <= o.end && x.end >= o.start))
      list.push("同じ種類の指示書と期間が重なっています。");
  }
  return list;
}
export const limitInfo = (book: Book) => ({
  used: book.patients.filter((p) => !p.deleted).length,
  max: tiers[book.settings.tier].limit,
});
export const clean = (s: string) =>
  s
    .normalize("NFKC")
    .trim()
    .replace(/[\s　]/g, "")
    .toLowerCase()
    .replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 96));
export function docBody(o: Order, p: Patient, b: State): LetterInput {
  const start = shift(o.end, 1),
    s = b.settings;
  return {
    id: "",
    order: o.id,
    stage: "未依頼",
    style: "連絡書",
    date: b.today,
    doctor: o.doctor || p.doctor,
    clinic: o.clinic || p.clinic,
    fax: p.fax,
    subject: kinds[o.kind] + "発行のお願い",
    body: b.templates[0]?.body || systemTemplates[0].body,
    owner: o.assignee || b.me.name,
    note: "",
    from: s.name,
    tel: s.phone,
    senderFax: s.fax,
    address: s.address,
    start,
    end: maxEnd(o.kind, start),
  };
}
