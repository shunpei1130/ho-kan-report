import { sqliteTable, text, integer, blob, index, primaryKey } from "drizzle-orm/sqlite-core";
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
// station, role and enabled mirror one membership so the previous release can still read them.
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
export const memberships = sqliteTable(
  "memberships",
  {
    user: text("user")
      .notNull()
      .references(() => users.id),
    station: text("station")
      .notNull()
      .references(() => stations.id),
    role: text("role").notNull(),
    enabled: integer("enabled", { mode: "boolean" }).notNull(),
    joined: text("joined").notNull(),
  },
  (t) => [primaryKey({ columns: [t.user, t.station] }), index("station_members").on(t.station)],
);
export const sessions = sqliteTable("sessions", {
  visitor: text("visitor").primaryKey(),
  user: text("user")
    .notNull()
    .references(() => users.id),
  expires: integer("expires").notNull(),
  proof: text("proof").notNull(),
  station: text("station"),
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
export const organizations = sqliteTable("organizations", {
  id: text("id").primaryKey(),
  data: blob("data", { mode: "buffer" }).notNull(),
});
export const branches = sqliteTable(
  "branches",
  {
    station: text("station")
      .primaryKey()
      .references(() => stations.id),
    org: text("org")
      .notNull()
      .references(() => organizations.id),
  },
  (t) => [index("org_branches").on(t.org)],
);
export const audit = sqliteTable(
  "audit",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    station: text("station").notNull(),
    data: blob("data", { mode: "buffer" }).notNull(),
  },
  (t) => [index("audit_station").on(t.station)],
);
export const consents = sqliteTable(
  "consents",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    station: text("station").notNull(),
    data: blob("data", { mode: "buffer" }).notNull(),
  },
  (t) => [index("consent_station").on(t.station)],
);
export const notices = sqliteTable("notices", {
  id: text("id").primaryKey(),
  data: blob("data", { mode: "buffer" }).notNull(),
});

export const patientStates = ["介入中", "一時休止", "入院中", "死亡", "終了"] as const;
export const sexes = ["男性", "女性", "その他", "未回答"] as const;
export const memoKinds = ["一般", "訪問記録", "医師への引き継ぎ", "注意"] as const;
export const methods = ["FAX", "郵送", "メール", "電話", "持参"] as const;
export const requestStates = ["作成済み", "送付済み", "受領済み", "要確認"] as const;
// 「閲覧のみ」 is kept for accounts created before the role change. It cannot be newly assigned.
export const roles = ["事業所管理者", "看護師", "事務職員", "閲覧のみ"] as const;
export type Role = (typeof roles)[number];
export const assignableRoles = ["事業所管理者", "看護師", "事務職員"] as const;
export const roleNotes: Record<Role, string> = {
  事業所管理者:
    "患者・指示書・依頼文の管理に加えて、スタッフ、プラン、バックアップ、監査ログなど事業所全体を管理できます。",
  看護師: "患者・指示書・依頼文の登録、編集、削除ができます。",
  事務職員: "患者・指示書・依頼文の登録と編集ができます。削除はできません。",
  閲覧のみ: "登録内容の閲覧だけができます。",
};
export const mayEdit = (role: string) => role !== "閲覧のみ";
export const mayDelete = (role: string) => role === "事業所管理者" || role === "看護師";
export const isAdmin = (role: string) => role === "事業所管理者";
export const feedbackKinds = ["機能要望", "バグ報告", "使いやすさの改善", "その他"] as const;

export type Tier = {
  name: string;
  patients: number;
  orders: number;
  ocr: number;
  monthly: number;
  annual: number;
};
// A practice tries the service for 30 days, then pays one flat price up to 50 patients and another
// above that. A year paid at once costs 20% less than twelve monthly payments.
export const trialDays = 30;
export const yearlyOff = 20;
const yearly = (monthly: number) => (monthly * 12 * (100 - yearlyOff)) / 100;
export const tiers: Tier[] = [
  { name: "トライアル", patients: 5, orders: 5, ocr: 5, monthly: 0, annual: 0 },
  { name: "スタンダード", patients: 50, orders: Infinity, ocr: 50, monthly: 980, annual: yearly(980) },
  { name: "無制限", patients: Infinity, orders: Infinity, ocr: Infinity, monthly: 5000, annual: yearly(5000) },
];
export const policy = "先行利用版 2.0";
export const stages = ["未対応", "連絡済み", "商談中", "契約意思を確認", "対応終了"] as const;
export type Interest = {
  at: string;
  name: string;
  email: string;
  tier: 1 | 2;
  cycle: "月払い" | "年払い";
  price: number;
};
export const declineReasons = [
  "実際の患者情報が使えない",
  "価格が合わない",
  "今の管理方法で足りる",
  "必要な機能がない",
  "銀行振込では支払えない",
  "事業所内で承認が得られない",
  "その他",
] as const;
export type Decline = { at: string; reason: (typeof declineReasons)[number] };
// A deadline is an office work date, never a patient key. No free text or attachments.
export type Batch = { due: string; open: number; sent: number; done: number };
export type BatchUse = { first: string; last: string; days: number };
export type Seller = { name: string; owner: string; address: string; tel: string; email: string };
export type Bank = { bank: string; branch: string; kind: "普通" | "当座"; number: string; holder: string };
export type BillingConfig = { version: number; seller: Seller; bank: Bank; at: string };
export type Payment = { at: string; day: string; start: string; end: string };
export type Invoice = Interest & {
  id: string;
  buyer: string;
  patients: number;
  daysAtOrder: number;
  workAtOrder?: boolean;
  due: string;
  terms: string;
  seller: Seller;
  bank: Bank;
  cancelled?: string;
  paid?: Payment;
  refunded?: { at: string; day: string };
};
// Only the operator receives the full journal and bank statement references.
export type Ledger = {
  station: string;
  account: string;
  config: number;
  version: number;
  offeredAt: string;
  firstUse?: string;
  workConfirmed?: boolean;
  seenAt?: string;
  declined?: Decline;
  invoices: Invoice[];
  matches: { invoice: string; kind: "入金" | "返金"; ref: string; at: string }[];
};
export type BillingView = {
  offer?: { seller: Seller; version: number; seen: boolean };
  declined?: Decline;
  invoices: Invoice[];
};
export type SalesRecord = {
  interest?: Interest;
  stage?: (typeof stages)[number];
  memo?: string;
  version?: number;
  lastDay?: string;
};
export type Customer = {
  id: string;
  name: string;
  contact: string;
  email: string;
  created: string;
  trial: string;
  plan: string;
  logins: number;
  patients: number;
  orders: number;
  ocr: number;
  last: string;
  admins: { id: string; name: string; email: string }[];
  batchDays: number;
  workConfirmed?: boolean;
  interest?: Interest;
  stage: (typeof stages)[number];
  memo: string;
  version: number;
};
export const ruleLink = "https://kouseikyoku.mhlw.go.jp/tokaihokuriku/000433602.pdf";
export const soonDays = 30;
export const pageSizes = [10, 20, 50, 100] as const;

// ---- Dates ----
const pad = (n: number) => String(n).padStart(2, "0");
export const dateAt = (time = Date.now()) => new Date(time + 9 * 3600000).toISOString().slice(0, 10);
export const stamp = (time = Date.now()) => new Date(time + 9 * 3600000).toISOString().slice(0, 16).replace("T", " ");
export const dateValid = (s: string) =>
  /^(18|19|20|21)\d\d-\d\d-\d\d$/.test(s) &&
  !Number.isNaN(Date.parse(s)) &&
  new Date(s).toISOString().slice(0, 10) === s;
export const shift = (s: string, n: number) =>
  dateValid(s) ? new Date(Date.parse(s) + 86400000 * n).toISOString().slice(0, 10) : "";
export const days = (s: string, t = dateAt()) => Math.round((Date.parse(s) - Date.parse(t)) / 86400000);
export const longDate = (s: string) => {
  const [y, m, d] = String(s || "")
    .slice(0, 10)
    .split("-")
    .map(Number);
  return dateValid(String(s || "").slice(0, 10)) ? `${y}年${m}月${d}日` : "";
};
export const longStamp = (s: string) => (longDate(s) ? longDate(s) + (s.length > 10 ? " " + s.slice(11, 16) : "") : s);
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
const eras: [string, string, number][] = [
  ["令和", "2019-05-01", 2018],
  ["平成", "1989-01-08", 1988],
  ["昭和", "1926-12-25", 1925],
  ["大正", "1912-07-30", 1911],
  ["明治", "1868-01-25", 1867],
];
// A calendar year can span two eras, so list every era name used in that year.
export function eraYear(y: number) {
  const names = eras.flatMap(([name, from], i) => {
    const until = i ? eras[i - 1][1] : "9999-12-31";
    if (from > y + "-12-31" || until <= y + "-01-01") return [];
    const n = y - eras[i][2];
    return [name + (n === 1 ? "元" : n) + "年"];
  });
  return names.reverse().join("・");
}
export const birthLine = (s: string) => (dateValid(s) ? longDate(s) + "（" + jp(s) + "）" : "未登録");
export function age(birth: string, today = dateAt()) {
  if (!dateValid(birth)) return "";
  const n = Number(today.slice(0, 4)) - Number(birth.slice(0, 4));
  return String(today.slice(5) < birth.slice(5) ? n - 1 : n);
}
export function parseDate(s: string) {
  const raw = String(s || "")
    .normalize("NFKC")
    .replace(/[\s　]/g, "")
    .replace(/^([mtshr])\./i, "$1")
    .replace(/^(\d{4})(\d\d)(\d\d)$/, "$1/$2/$3");
  const m = raw.match(/^(明治|大正|昭和|平成|令和|[mtshr])?(\d{1,4}|元)[年./-](\d{1,2})[月./-](\d{1,2})日?$/i);
  if (!m) return "";
  const letters: Record<string, string> = { M: "明治", T: "大正", S: "昭和", H: "平成", R: "令和" };
  const eraName = m[1] ? letters[m[1].toUpperCase()] || m[1] : "";
  const base = eras.find(([name]) => name === eraName)?.[2] || 0;
  const out = Number(m[2] === "元" ? 1 : m[2]) + base + "-" + pad(+m[3]) + "-" + pad(+m[4]);
  if (!dateValid(out) || (eraName && !jp(out).startsWith(eraName))) return "";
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
// The same day n months later, or the last day of that month if there is no such day.
export function addMonths(s: string, months: number) {
  if (!dateValid(s)) return "";
  const [y, m, d] = s.split("-").map(Number);
  const last = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + months, Math.min(d, last))).toISOString().slice(0, 10);
}

// ---- Kinds of instruction ----
export type Kind = { id: number; name: string; days: number; deleted?: boolean };
export const defaultKinds = (): Kind[] => [
  { id: 0, name: "訪問看護指示書", days: 180 },
  { id: 3, name: "精神科訪問看護指示書", days: 180 },
  { id: 4, name: "精神科特別訪問看護指示書", days: 14 },
  { id: 1, name: "特別訪問看護指示書", days: 14 },
  { id: 2, name: "在宅患者訪問点滴注射指示書", days: 7 },
];
export const span = (n: number) => (n % 30 === 0 ? n / 30 + "ヶ月" : n + "日");
export const longest = (n: number, start: string) =>
  n % 30 === 0 ? inclusiveMonthEnd(start, n / 30) : shift(start, n - 1);
export const kindOf = (kinds: Kind[], id: number): Kind =>
  kinds.find((k) => k.id === id) || { id, name: "削除された種類", days: 180, deleted: true };

// ---- Inputs ----
export const clean = (s: string) =>
  String(s || "")
    .normalize("NFKC")
    .trim()
    .replace(/[\s　]/g, "")
    .toLowerCase()
    .replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 96));
export const toKana = (s: string) =>
  String(s || "")
    .normalize("NFKC")
    .trim()
    .replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 96));
const id = z.string().max(80);
const line = (max = 180) =>
  z
    .string()
    .trim()
    .max(max, max + "文字以内で入力してください。");
const need = (label: string, max = 100) =>
  z
    .string()
    .trim()
    .min(1, label + "を入力してください。")
    .max(max, label + "は" + max + "文字以内で入力してください。");
const dated = (label = "日付") =>
  z.string().superRefine((v, ctx) => {
    if (!dateValid(v))
      ctx.addIssue({ code: "custom", message: label + (v ? "を確認してください。" : "を入力してください。") });
  });
const longText = z.string().max(8000, "8,000文字以内で入力してください。");
const kana = (label: string) =>
  z
    .string()
    .transform(toKana)
    .pipe(need(label).regex(/^[ァ-ヶー・゠\s]+$/, "フリガナはカタカナで入力してください。"));

export const patientInput = z.object({
  id,
  last: need("姓", 50),
  first: need("名", 50),
  lastKana: kana("セイ"),
  firstKana: kana("メイ"),
  birth: dated("生年月日"),
  sex: z.enum(sexes, "性別を選択してください。"),
  status: z.enum(patientStates, "状態を選択してください。"),
  phone: line(),
  insurance: line(500),
  care: line(500),
  medical: line(500),
  address: line(500),
  emergencyName: line(),
  emergencyRelation: line(),
  emergencyPhone: line(),
  note: z.string().max(3000, "備考は3,000文字以内で入力してください。"),
  // Items registered in the previous version. Shown only when they hold a value.
  number: line().default(""),
  clinic: line().default(""),
  doctor: line().default(""),
  fax: line().default(""),
  contact: line().default(""),
  disease: line(1500).default(""),
});
export type PatientInput = z.infer<typeof patientInput>;
// A backup can hold patients from the previous version, which had one name field and needed no birthday.
export const keptPatient = patientInput.extend({
  last: line(),
  first: line(),
  lastKana: line(),
  firstKana: line(),
  birth: z.union([dated("生年月日"), z.literal("")], "生年月日を確認してください。"),
});
export type Memo = {
  id: string;
  body: string;
  category: (typeof memoKinds)[number];
  at: string;
  author: string;
};
export type Patient = PatientInput & {
  name: string;
  kana: string;
  memos: Memo[];
  deleted: boolean;
  createdAt: string;
  mergedInto?: string;
};
export const legacyPatientFields = [
  ["number", "患者番号"],
  ["clinic", "医療機関"],
  ["doctor", "担当医"],
  ["fax", "医療機関FAX"],
  ["contact", "連絡先"],
  ["disease", "主な疾患"],
] as const;
export const blankPatient = (): PatientInput => ({
  id: "",
  last: "",
  first: "",
  lastKana: "",
  firstKana: "",
  birth: "",
  sex: "" as PatientInput["sex"],
  status: "介入中",
  phone: "",
  insurance: "",
  care: "",
  medical: "",
  address: "",
  emergencyName: "",
  emergencyRelation: "",
  emergencyPhone: "",
  note: "",
  number: "",
  clinic: "",
  doctor: "",
  fax: "",
  contact: "",
  disease: "",
});
export const joinName = (a: string, b: string) => [a, b].filter(Boolean).join(" ");
export function splitName(value: string): [string, string] {
  const [first = "", ...rest] = String(value || "")
    .normalize("NFC")
    .trim()
    .split(/[\s　]+/);
  return [first, rest.join(" ")];
}

export const fileInput = z.object({ name: need("ファイル名", 200), data: z.string().max(9100000) });
export type Attachment = z.infer<typeof fileInput>;
export type Original = { id: string; name: string; type: string; pages: number; size: number };
export const orderInput = z.object({
  id,
  patient: id.min(1, "患者を選択してください。"),
  kind: z.number().int().min(0).max(9999),
  start: dated("指示開始日"),
  // Only a CSV row can leave the end blank. It is then listed as 期間未定.
  end: z.union([dated("指示終了日"), z.literal("")], "指示終了日を確認してください。"),
  doctor: line(),
  clinic: line(),
  raw: longText,
  summary: longText,
  supplement: longText,
  issued: z.union([dated("指示日"), z.literal("")]).default(""),
  form: line().default(""),
  assignee: line().default(""),
});
export type OrderInput = z.infer<typeof orderInput>;
export type Order = OrderInput & {
  closed: boolean;
  deleted: boolean;
  files: Original[];
  createdAt: string;
  createdBy: string;
};
export const blankOrder = (kinds: Kind[] = defaultKinds(), start = dateAt()): OrderInput => {
  const kind = kinds.find((k) => k.id === 0 && !k.deleted) || kinds.find((k) => !k.deleted) || kinds[0];
  return {
    id: "",
    patient: "",
    kind: kind.id,
    start,
    end: longest(kind.days, start),
    doctor: "",
    clinic: "",
    raw: "",
    summary: "",
    supplement: "",
    issued: "",
    form: "",
    assignee: "",
  };
};

export const requestInput = z.object({
  id,
  patient: id.min(1, "患者を選択してください。"),
  clinic: line(),
  doctor: line(),
  method: z.enum(methods, "連絡方法を選択してください。"),
  due: dated("返信期限"),
  template: id.min(1, "テンプレートを選択してください。"),
  body: need("依頼内容", 5000),
});
export type RequestInput = z.infer<typeof requestInput>;
export type Request = RequestInput & {
  status: (typeof requestStates)[number];
  createdAt: string;
  createdBy: string;
  patientName: string;
  birth: string;
  station: { name: string; address: string; phone: string; fax: string; email: string };
  note?: string;
  deleted?: boolean;
};
export const templateInput = z.object({
  id,
  name: need("テンプレート名"),
  body: need("テンプレート内容", 3000),
  description: line(300).default(""),
});
export type Template = z.infer<typeof templateInput> & { standard?: boolean };
export const kindInput = z.object({
  id: z.number().int().min(-1).max(9999),
  name: need("種類名"),
  days: z
    .number("有効期間は1〜366日の整数で入力してください。")
    .int("有効期間は1〜366日の整数で入力してください。")
    .min(1, "有効期間は1〜366日の整数で入力してください。")
    .max(366, "有効期間は1〜366日の整数で入力してください。"),
});
export const stationInput = z.object({
  address: line(),
  phone: line(),
  fax: line(),
  email: z.union([z.literal(""), z.string().trim().email("メールアドレスを確認してください。").max(180)]),
});
export const inviteInput = z.object({
  name: z.string().trim().max(70, "氏名は70文字以内で入力してください。").default(""),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .min(1, "メールアドレスを入力してください。")
    .email("メールアドレスを確認してください。")
    .max(180),
  role: z.enum(assignableRoles, "役割を選択してください。"),
});
export type Settings = {
  name: string;
  address: string;
  phone: string;
  fax: string;
  email: string;
  tier: number;
  cycle: "月払い" | "年払い";
  // Unused by this version, but required if the previous release is restored.
  manager: string;
  lead: number[];
  emails: string[];
  mailing: boolean;
  hour: number;
};
export type Invite = {
  id: string;
  name: string;
  email: string;
  role: Role;
  at: string;
  until: string;
  by: string;
  key?: string;
};
export type BackupItem = { id: string; at: string; kind: string; file: string; by: string; detail: string };
type LegacyLetter = {
  id: string;
  order: string;
  stage: string;
  date: string;
  doctor: string;
  clinic: string;
  body: string;
  owner: string;
  note: string;
  from: string;
  tel: string;
  senderFax: string;
  address: string;
  patientName: string;
  birth: string;
  updated: string;
  history: { at: string; author: string }[];
};
export type LogItem = { at: string; actor: string; event: string };
export type Book = {
  format: number;
  createdAt: string;
  settings: Settings;
  code: string;
  patients: Patient[];
  orders: Order[];
  kinds: Kind[];
  templates: Template[];
  requests: Request[];
  invites: Invite[];
  backups: BackupItem[];
  trialEnd: string;
  paidThrough?: string;
  batches?: Batch[];
  batchUse?: BatchUse;
  workConfirmed?: boolean;
  planStart?: string;
  cancelOn?: string;
  trialUntil?: string;
  trialRedeemed?: boolean;
  ocr?: { month: string; count: number };
  closed?: boolean;
  touched?: string;
  letters: LegacyLetter[];
  history: LogItem[];
  outbox: unknown[];
  lastRun: string;
};
export const standardTemplate = (): Template => ({
  id: "standard-v2",
  name: "標準テンプレート",
  body: "いつもお世話になっております。\n訪問看護の指示書の発行をお願いいたします。",
  description: "",
  standard: true,
});

// Bring a book written by an earlier version up to date in memory. Nothing is removed, and
// the result is written back only when the practice next saves a change.
export function normalizeBook(raw: any): Book {
  if (raw.format >= 3) return raw;
  const b = raw.format >= 2 ? (raw as Book) : separate(raw);
  // Format 3 has one standard plan where there were two, for up to 30 and up to 50 patients.
  // A trial that has already begun keeps the end date it was given.
  b.settings.tier = [0, 1, 1, 2][b.settings.tier] ?? 0;
  b.format = 3;
  return b;
}
// Format 2 splits names into family and given names, and keeps requests apart from instructions.
function separate(raw: any): Book {
  const b = raw as Book;
  const first = b.history?.at(-1)?.at?.slice(0, 10) || "";
  b.createdAt ||= [b.planStart || "", first].filter(dateValid).sort()[0] || dateAt();
  b.settings.email ??= "";
  b.kinds ??= defaultKinds();
  b.patients = b.patients.map((p: any) => {
    const [last, given] = splitName(p.name),
      [lastKana, firstKana] = splitName(p.kana);
    return {
      ...blankPatient(),
      last,
      first: given,
      lastKana,
      firstKana,
      ...p,
      status: p.status === "介入終了" ? "終了" : p.status,
      sex: p.sex === "未選択" ? "未回答" : p.sex,
      createdAt: p.createdAt || "",
    };
  });
  b.orders = b.orders.map((o: any) => ({
    supplement: "",
    createdBy: o.assignee || "",
    createdAt: (o.issued || o.start) + " 00:00",
    ...o,
  }));
  b.templates = b.templates.map((t) => ({ ...t, description: t.description || "" }));
  if (!b.templates.some((t) => t.standard)) b.templates.unshift(standardTemplate());
  const owner = new Map(b.orders.map((o) => [o.id, o.patient]));
  const status: Record<string, Request["status"]> = {
    未依頼: "作成済み",
    返送待ち: "送付済み",
    受領: "受領済み",
    不備: "要確認",
    差し替え: "要確認",
  };
  b.requests ??= (b.letters || []).map((l) => ({
    id: l.id,
    patient: owner.get(l.order) || "",
    clinic: l.clinic,
    doctor: l.doctor,
    method: "FAX",
    due: shift(l.date, 7) || dateAt(),
    template: "",
    body: l.body,
    status: status[l.stage] || "作成済み",
    createdAt: l.history?.at(-1)?.at || l.updated || l.date,
    createdBy: l.owner,
    patientName: l.patientName,
    birth: l.birth,
    station: { name: l.from, address: l.address, phone: l.tel, fax: l.senderFax, email: "" },
    note: l.note,
  }));
  b.invites ??= [];
  b.backups ??= [];
  b.trialEnd ||= addMonths(b.createdAt, 12);
  return b;
}

// ---- Plan and usage ----
type Contract = Pick<Book, "settings" | "trialEnd" | "cancelOn" | "trialUntil" | "planStart" | "paidThrough">;
export function planEnd(b: Contract) {
  if (!b.settings.tier) return b.trialEnd;
  return b.paidThrough || b.cancelOn || b.trialUntil || "";
}
export const readOnly = (b: Contract, today = dateAt()) => !!planEnd(b) && planEnd(b) < today;
export function periodEnd(b: Contract, today = dateAt()) {
  const start = b.planStart || today,
    size = b.settings.cycle === "年払い" ? 12 : 1;
  const months =
    (Number(today.slice(0, 4)) - Number(start.slice(0, 4))) * 12 +
    Number(today.slice(5, 7)) -
    Number(start.slice(5, 7));
  const n = Math.max(1, Math.ceil(months / size));
  const end = inclusiveMonthEnd(start, n * size);
  return end < today ? inclusiveMonthEnd(start, (n + 1) * size) : end;
}
export const livePatients = (b: Pick<Book, "patients">) => b.patients.filter((p) => !p.deleted);
const peopleCount = z.number().int().min(0).max(99999);
export const batchInput = z
  .strictObject({
    due: z.string().refine(dateValid, "作業期限を確認してください。"),
    open: peopleCount,
    sent: peopleCount,
    done: peopleCount,
  })
  .refine(
    (v) => v.open + v.sent + v.done > 0 && v.open + v.sent + v.done <= 99999,
    "1日あたりの合計は1〜99,999名にしてください。",
  );
export const activePatients = (b: Pick<Book, "patients">) =>
  livePatients(b).filter((p) => p.status !== "死亡" && p.status !== "終了");
export function activeOrders(b: Pick<Book, "patients" | "orders">) {
  const ids = new Set(livePatients(b).map((p) => p.id));
  return b.orders.filter((o) => ids.has(o.patient) && !o.deleted);
}
export function usage(b: Pick<Book, "patients" | "orders" | "ocr">, today = dateAt()) {
  const month = today.slice(0, 7);
  return {
    patients: livePatients(b).length,
    orders: b.orders.filter((o) => !o.deleted && o.createdAt.startsWith(month)).length,
    ocr: b.ocr?.month === month ? b.ocr.count : 0,
  };
}
export type StatusKey = "valid" | "soon" | "late" | "open" | "closed";
export type Status = { key: StatusKey; label: string; rest: string };
export function orderStatus(o: Pick<Order, "end" | "closed">, today = dateAt(), renewed = false): Status {
  const make = (key: StatusKey, label: string, rest = "") => ({ key, label, rest });
  if (o.closed) return make("closed", "終了");
  if (!o.end) return make("open", "期間未定");
  const d = days(o.end, today);
  if (d < 0) return renewed ? make("closed", "終了", "更新済み") : make("late", "期限切れ", -d + "日経過");
  const rest = d ? "残り" + d + "日" : "本日まで";
  if (renewed) return make("valid", "有効", rest + "・更新済み");
  return d <= soonDays ? make("soon", "期限間近", rest) : make("valid", "有効", rest);
}
// Status of every instruction in use. An instruction followed without a gap by the next one of the
// same kind, or belonging to a patient whose care has ended, no longer needs an alert.
export function statuses(b: Pick<Book, "patients" | "orders">, today = dateAt()) {
  const list = activeOrders(b),
    current = new Set(activePatients(b).map((p) => p.id)),
    groups = new Map<string, Order[]>();
  const keyOf = (o: Order) => o.patient + "/" + o.kind;
  for (const o of list) groups.set(keyOf(o), [...(groups.get(keyOf(o)) || []), o]);
  return new Map(
    list.map((o): [string, Status] => {
      if (!current.has(o.patient)) return [o.id, { key: "closed", label: "終了", rest: "" }];
      const limit = o.end && shift(o.end, 1);
      const renewed =
        !!limit && groups.get(keyOf(o))!.some((x) => x !== o && !x.closed && x.end > o.end && x.start <= limit);
      return [o.id, orderStatus(o, today, renewed)];
    }),
  );
}
export function cautions(o: OrderInput, b: Pick<Book, "patients" | "orders" | "kinds">) {
  const list: string[] = [];
  if (!dateValid(o.start) || !dateValid(o.end)) return list;
  const kind = kindOf(b.kinds, o.kind),
    max = longest(kind.days, o.start);
  if (o.end > max) list.push(`終了日が最長有効期間（${span(kind.days)}・${longDate(max)}まで）を超えています。`);
  const other = activeOrders(b).filter((x) => x.id !== o.id && x.patient === o.patient && x.kind === o.kind);
  if (other.some((x) => !x.closed && x.end && x.start <= o.end && x.end >= o.start))
    list.push("同じ種類の指示書と期間が重なっています。");
  if (
    [1, 4].includes(o.kind) &&
    other.some((x) => (x.issued || x.start).slice(0, 7) === (o.issued || o.start).slice(0, 7))
  )
    list.push("同じ月に同じ種類の指示書が登録されています。算定の要件を確認してください。");
  return list;
}
export type DuplicateGroup = { key: string; reason: string; ids: string[] };
export function duplicates(patients: Patient[]): DuplicateGroup[] {
  const groups = new Map<string, DuplicateGroup>();
  const live = patients.filter((p) => !p.deleted);
  const rules: [string, (p: Patient) => string][] = [
    ["氏名と生年月日が一致", (p) => p.birth && clean(p.name) + p.birth],
    ["フリガナと生年月日が一致", (p) => p.birth && p.kana && clean(p.kana) + p.birth],
    ["氏名とフリガナが一致", (p) => p.kana && clean(p.name) + clean(p.kana)],
  ];
  for (const [reason, key] of rules) {
    const found = new Map<string, string[]>();
    for (const p of live) {
      const k = key(p);
      if (k) found.set(k, [...(found.get(k) || []), p.id]);
    }
    for (const ids of Array.from(found.values())) {
      const signature = [...ids].sort().join("/");
      if (ids.length > 1 && !groups.has(signature)) groups.set(signature, { key: signature, reason, ids });
    }
  }
  return Array.from(groups.values());
}

// ---- Accounts and state ----
export type Profile = {
  name: string;
  email: string;
  consent: string;
  version: string;
  method: "パスワード" | "Google" | "デモ";
  google?: string;
  seen?: string[];
};
export type Member = {
  id: string;
  name: string;
  email: string;
  role: Role;
  enabled: boolean;
  joined: string;
};
export type Notice = { id: string; at: string; title: string; body: string };
export type Usage = ReturnType<typeof usage>;
export type State = Pick<
  Book,
  | "settings"
  | "code"
  | "createdAt"
  | "patients"
  | "orders"
  | "kinds"
  | "templates"
  | "requests"
  | "invites"
  | "backups"
  | "trialEnd"
  | "paidThrough"
  | "planStart"
  | "cancelOn"
  | "trialUntil"
  | "trialRedeemed"
> & {
  revision: number;
  station: string;
  me: Member & { method: Profile["method"]; version: string };
  members: Member[];
  mine: { id: string; name: string; role: Role }[];
  org: {
    id: string;
    name: string;
    createdAt: string;
    stations: { id: string; name: string; code: string; address: string; people: Member[] }[];
  } | null;
  notices: Notice[];
  usage: Usage;
  interest?: Interest;
  billing?: BillingView;
  managedBilling?: boolean;
  batches: Batch[];
  workConfirmed?: boolean;
  locked: boolean;
  demo: boolean;
  today: string;
};
// The practice is included when a screen that needs it opens next, which saves a second request.
export type Start = { googleId: string; authenticated: boolean; demo: boolean; state?: State };
export type ParseResult = Partial<PatientInput & OrderInput> & {
  name?: string;
  transcript: string;
  warnings: string[];
  method: string;
  mixed?: boolean;
};
export type AuditItem = { at: string; user: string; name: string; action: string; target: string; detail: string };
export type ConsentItem = { at: string; user: string; name: string; kind: string; version: string; ip: string };
export const auditActions = [
  "登録",
  "更新",
  "削除",
  "復元",
  "統合",
  "取り込み",
  "出力",
  "閲覧",
  "ログイン",
  "ログアウト",
  "その他",
] as const;
export const auditTargets = [
  "患者",
  "指示書",
  "依頼文",
  "テンプレート",
  "指示書種類",
  "事業所",
  "スタッフ",
  "プラン",
  "データ",
  "アカウント",
  "その他",
] as const;
export const consentKinds = ["利用規約", "プライバシーポリシー"] as const;
export const logInput = z.object({
  type: z.enum(["audit", "consent"]),
  action: z.string().max(30).default(""),
  target: z.string().max(30).default(""),
  user: z.string().max(80).default(""),
  from: z.union([dated("開始日"), z.literal("")]).default(""),
  to: z.union([dated("終了日"), z.literal("")]).default(""),
  page: z.number().int().min(1).max(100000).default(1),
});
export type LogQuery = z.input<typeof logInput>;
export type LogPage<T> = {
  rows: T[];
  count: number;
  pages: number;
  page: number;
  users: { id: string; name: string }[];
};
