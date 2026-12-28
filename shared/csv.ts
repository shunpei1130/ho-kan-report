import {
  blankOrder,
  blankPatient,
  batchInput,
  type Batch,
  clean,
  dateAt,
  kindOf,
  longDate,
  longest,
  livePatients,
  orderInput,
  parseDate,
  patientInput,
  patientStates,
  sexes,
  splitName,
  templateInput,
  toKana,
  type Kind,
  type Order,
  type OrderInput,
  type Patient,
  type PatientInput,
  type Template,
} from "./schema";

export type CsvKind = "patients" | "orders" | "templates";
type Column = [key: string, title: string, ...also: string[]];
export const patientColumns: Column[] = [
  ["last", "姓"],
  ["first", "名"],
  ["lastKana", "セイ", "姓カナ", "姓フリガナ"],
  ["firstKana", "メイ", "名カナ", "名フリガナ"],
  ["birth", "生年月日", "誕生日"],
  ["sex", "性別"],
  ["status", "状態", "ステータス"],
  ["phone", "電話番号", "電話", "TEL"],
  ["insurance", "保険情報"],
  ["care", "介護保険情報", "介護保険"],
  ["medical", "医療保険情報", "医療保険"],
  ["address", "住所"],
  ["emergencyName", "緊急連絡先名前", "緊急連絡先氏名", "緊急連絡先", "連絡先"],
  ["emergencyRelation", "緊急連絡先続柄", "続柄"],
  ["emergencyPhone", "緊急連絡先電話番号", "緊急連絡先電話"],
  ["note", "備考"],
  ["name", "患者名", "患者氏名", "氏名"],
  ["kana", "フリガナ", "患者名フリガナ", "カナ"],
  ["number", "患者番号"],
  ["clinic", "医療機関"],
  ["doctor", "担当医"],
  ["fax", "医療機関FAX"],
  ["disease", "主な疾患"],
];
export const orderColumns: Column[] = [
  ["patient", "患者名", "患者氏名", "氏名"],
  ["birth", "生年月日"],
  ["kind", "指示書種類", "種類"],
  ["start", "指示開始日", "開始日"],
  ["end", "指示終了日", "終了日"],
  ["doctor", "発行医師名", "医師名"],
  ["clinic", "発行医療機関名", "医療機関名", "医療機関"],
  ["raw", "原文", "原文（指示事項）", "指示事項"],
  ["summary", "要約"],
  ["supplement", "補足・未分類事項", "補足"],
];
export const templateColumns: Column[] = [
  ["name", "テンプレート名", "名前"],
  ["body", "テンプレート内容", "内容", "本文"],
  ["description", "説明", "説明（任意）"],
];

// A cell that begins with a formula character is stored with a leading apostrophe,
// which is removed again when the same file is imported.
const quote = (value: unknown) => {
  const s = String(value ?? "");
  return '"' + (/^\s*[=+@\-\t\r]/.test(s) ? "'" : "") + s.replaceAll('"', '""') + '"';
};
export const csvText = (rows: unknown[][]) => "\ufeff" + rows.map((r) => r.map(quote).join(",")).join("\r\n") + "\r\n";
export const patientsCsv = (list: PatientInput[]) => {
  const extra = ["number", "clinic", "doctor", "fax", "disease"];
  const columns = patientColumns.filter(
    ([key]) =>
      !["name", "kana"].includes(key) &&
      (!extra.includes(key) || list.some((p) => (p as Record<string, unknown>)[key])),
  );
  return csvText([
    columns.map((c) => c[1]),
    ...list.map((p) => columns.map(([key]) => (p as Record<string, unknown>)[key])),
  ]);
};
export const batchColumns = ["作業期限", "未依頼", "返送待ち", "受領済み"];
export const batchesCsv = (rows: Batch[]) =>
  csvText([batchColumns, ...rows.map((r) => [r.due, r.open, r.sent, r.done])]);
// Read in the browser. Do not forward an entire spreadsheet, cells or the original filename.
export function readBatches(data: Record<string, string>[]): Batch[] {
  if (!data.length || data.length > 400) throw Error("作業期限は1回につき1〜400行にしてください。");
  const seen = new Set<string>();
  return data.map((row, i) => {
    if (Object.keys(row).length !== 4 || !batchColumns.every((k) => Object.hasOwn(row, k)))
      throw Error(
        "作業期限、未依頼、返送待ち、受領済みの4列だけを使用してください。氏名や患者番号のある台帳は使えません。",
      );
    const values = batchColumns.map((key) => row[key].trim().normalize("NFKC"));
    const [due, open, sent, done] = values;
    const result = batchInput.safeParse({
      due: parseDate(due),
      open: Number(open),
      sent: Number(sent),
      done: Number(done),
    });
    if (!result.success || !values.slice(1).every((v) => /^\d{1,5}$/.test(v)))
      throw Error(i + 2 + "行目の作業期限と人数を確認してください。人数には0以上の整数を入力します。");
    if (seen.has(result.data.due))
      throw Error(i + 2 + "行目の作業期限が重複しています。期限ごとに1行にまとめてください。");
    seen.add(result.data.due);
    return result.data;
  });
}
export const ordersCsv = (list: Order[], patients: Patient[], kinds: Kind[]) =>
  csvText([
    orderColumns.map((c) => c[1]),
    ...list.map((o) => {
      const p = patients.find((x) => x.id === o.patient);
      return orderColumns.map(([key]) =>
        key === "patient"
          ? p?.name
          : key === "birth"
            ? p?.birth
            : key === "kind"
              ? kindOf(kinds, o.kind).name
              : (o as Record<string, unknown>)[key],
      );
    }),
  ]);
export const templatesCsv = (list: Template[]) =>
  csvText([
    templateColumns.map((c) => c[1]),
    ...list.map((t) => templateColumns.map(([key]) => (t as Record<string, unknown>)[key])),
  ]);

export function sampleCsv(kind: CsvKind, today = dateAt()) {
  if (kind === "templates")
    return templatesCsv([
      {
        id: "",
        name: "継続のお願い（サンプル）",
        body: "いつもお世話になっております。\n現在の指示期間がまもなく満了となります。次回分の指示書の発行をお願いいたします。",
        description: "指示期間の満了前に使います",
      },
    ]);
  if (kind === "orders")
    return csvText([
      orderColumns.map((c) => c[1]),
      [
        "若葉 つばさ",
        "1952-09-12",
        "訪問看護指示書",
        today,
        longest(180, today),
        "青空 まこと",
        "若葉サンプル医院",
        "訪問時に体調と服薬状況を確認する。",
        "体調と服薬状況の確認",
        "",
      ],
      ["白野 そら", "1949-10-22", "特別訪問看護指示書", today, longest(14, today), "", "あおば医院", "", "", ""],
    ]);
  const base = blankPatient();
  return patientsCsv([
    {
      ...base,
      last: "若葉",
      first: "つばさ",
      lastKana: "ワカバ",
      firstKana: "ツバサ",
      birth: "1952-09-12",
      sex: "女性",
      phone: "000-0000-0011",
      medical: "後期高齢者医療（サンプル）",
      address: "みどり県若葉市1-1-1",
      emergencyName: "若葉 みのる",
      emergencyRelation: "長男",
      emergencyPhone: "000-0000-0012",
    },
    {
      ...base,
      last: "白野",
      first: "そら",
      lastKana: "シラノ",
      firstKana: "ソラ",
      birth: "1949-10-22",
      sex: "男性",
      care: "要介護2（サンプル）",
    },
  ]);
}

export type CsvRow<T> = { line: number; title: string; detail: string; value?: T; problems: string[] };
type Table = Record<string, string>[];
const header = (s: string) =>
  String(s)
    .normalize("NFKC")
    .replace(/[\s\ufeff*]/g, "");
function lookup(columns: Column[], row: Record<string, string>) {
  const cells = new Map(Object.entries(row).map(([k, v]) => [header(k), String(v ?? "")]));
  const out: Record<string, string> = {};
  for (const [key, ...titles] of columns)
    for (const title of titles) {
      const v = cells.get(header(title));
      if (v !== undefined && !out[key]) out[key] = v.trim().replace(/^'(?=\s*[=+@\-])/, "");
    }
  return out;
}
// One message per item, the first one found.
const messages = (issues: { path: PropertyKey[]; message: string }[]) =>
  issues.filter((x, i) => issues.findIndex((y) => y.path[0] === x.path[0]) === i).map((x) => x.message);
const signature = (name: string, birth: string) => clean(name) + "/" + birth;
// Reports a record that is already registered, or that repeats an earlier line which can be imported.
const repeats = (registered: string[], what: string, there: string) => {
  const seen = new Map(registered.map((key) => [key, 0]));
  return (key: string, line: number, problems: string[]) => {
    if (problems.length) return;
    const at = seen.get(key);
    if (at === undefined) seen.set(key, line);
    else problems.push(at ? `${at}行目と${what}が同じです。` : there);
  };
};

export function readPatients(table: Table, patients: Patient[]): CsvRow<PatientInput>[] {
  const repeat = repeats(
    livePatients({ patients }).map((p) => signature(p.name, p.birth)),
    "氏名・生年月日",
    "同じ氏名と生年月日の患者が登録されています。",
  );
  return table.map((raw, i) => {
    const c = lookup(patientColumns, raw),
      problems: string[] = [];
    const [last, first] = c.last || c.first ? [c.last || "", c.first || ""] : splitName(c.name);
    const [lastKana, firstKana] = c.lastKana || c.firstKana ? [c.lastKana || "", c.firstKana || ""] : splitName(c.kana);
    if (c.name && !c.last && !first) problems.push("氏名の姓と名の間に空白を入れてください。");
    const sex = { 男: "男性", 女: "女性", 未選択: "未回答", "": "未回答" }[c.sex || ""] || c.sex;
    const status = { 介入終了: "終了", "": "介入中" }[c.status || ""] || c.status;
    if (!sexes.includes(sex as any)) problems.push("性別は「" + sexes.join("・") + "」から選んでください。");
    if (!patientStates.includes(status as any))
      problems.push("状態は「" + patientStates.join("・") + "」から選んでください。");
    const birth = parseDate(c.birth);
    if (!birth) problems.push(c.birth ? "生年月日を確認してください。" : "生年月日を入力してください。");
    else if (birth > dateAt()) problems.push("生年月日が未来の日付です。");
    const { name: _n, kana: _k, ...rest } = c;
    const parsed = patientInput.safeParse({
      ...blankPatient(),
      ...rest,
      last,
      first,
      lastKana: toKana(lastKana),
      firstKana: toKana(firstKana),
      birth,
      sex,
      status,
    });
    if (!parsed.success)
      problems.push(
        ...messages(parsed.error.issues.filter((x) => !["birth", "sex", "status"].includes(String(x.path[0])))),
      );
    repeat(signature(last + first, birth), i + 2, problems);
    return {
      line: i + 2,
      title: [last, first].filter(Boolean).join(" ") || "氏名なし",
      detail: longDate(birth) || c.birth || "生年月日なし",
      value: problems.length ? undefined : parsed.data,
      problems: Array.from(new Set(problems)),
    };
  });
}

export function readOrders(
  table: Table,
  book: { patients: Patient[]; kinds: Kind[]; orders: Order[] },
): CsvRow<OrderInput>[] {
  const people = livePatients(book),
    kinds = book.kinds.filter((k) => !k.deleted);
  const repeat = repeats(
    book.orders.filter((o) => !o.deleted).map((o) => [o.patient, o.kind, o.start].join("/")),
    "患者・種類・開始日",
    "同じ患者・種類・開始日の指示書が登録されています。",
  );
  return table.map((raw, i) => {
    const c = lookup(orderColumns, raw),
      problems: string[] = [];
    const birth = c.birth ? parseDate(c.birth) : "";
    const found = people.filter((p) => clean(p.name) === clean(c.patient) && (!birth || p.birth === birth));
    if (!c.patient) problems.push("患者名を入力してください。");
    else if (!found.length) problems.push("登録済みの患者に一致しません。先に患者を登録してください。");
    else if (found.length > 1) problems.push("同じ氏名の患者が複数います。生年月日を入力してください。");
    const kind = c.kind ? kinds.find((k) => clean(k.name) === clean(c.kind)) : kinds[0];
    if (!kind) problems.push("指示書種類がマスタに登録されていません。");
    const start = parseDate(c.start),
      end = c.end ? parseDate(c.end) : "";
    if (!start) problems.push("指示開始日を確認してください。");
    if (c.end && !end) problems.push("指示終了日を確認してください。");
    if (start && end && end < start) problems.push("指示終了日は開始日以降にしてください。");
    const { patient: _p, birth: _b, kind: _k, ...rest } = c;
    const parsed = orderInput.safeParse({
      ...blankOrder(kinds.length ? kinds : undefined),
      ...rest,
      patient: found[0]?.id || "-",
      kind: kind?.id ?? 0,
      start: start || dateAt(),
      end,
    });
    if (!parsed.success) problems.push(...messages(parsed.error.issues));
    repeat([found[0]?.id, kind?.id, start].join("/"), i + 2, problems);
    return {
      line: i + 2,
      title: c.patient || "患者名なし",
      detail: [kind?.name, start && longDate(start) + "〜" + (end ? longDate(end) : "期間未定")]
        .filter(Boolean)
        .join("　"),
      value: problems.length ? undefined : parsed.data,
      problems: Array.from(new Set(problems)),
    };
  });
}

export function readTemplates(table: Table, templates: Template[]): CsvRow<Template>[] {
  const repeat = repeats(
    templates.map((t) => clean(t.name)),
    "テンプレート名",
    "同じ名前のテンプレートがあります。",
  );
  return table.map((raw, i) => {
    const c = lookup(templateColumns, raw);
    const parsed = templateInput.safeParse({ id: "", name: "", body: "", ...c });
    const problems = parsed.success ? [] : messages(parsed.error.issues);
    repeat(clean(c.name || ""), i + 2, problems);
    return {
      line: i + 2,
      title: c.name || "名前なし",
      detail: (c.body || "").replace(/\s+/g, " ").slice(0, 60),
      value: problems.length ? undefined : parsed.data,
      problems,
    };
  });
}
