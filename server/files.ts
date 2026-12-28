import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { z } from "zod";
import {
  birthLine,
  dateAt,
  defaultKinds,
  fileInput,
  jp,
  longDate,
  longest,
  tiers,
  type Invoice,
  type Order,
  type Original,
  type Patient,
  type Request,
} from "@shared/schema";
import type { Paper, Work } from "./documents";
import { parsePages } from "./language";
import { cloud, Fail, requireIt, store, uid } from "./storage";

// Rendering and OCR are heavy, so run only a few at once and load them on first use.
let running = 0;
const queue: Array<() => void> = [];
// A repeated request can use the papers it has already read or rendered.
export const reuse = new AsyncLocalStorage<Map<string, unknown>>();
async function task<T>(work: Work): Promise<T> {
  const known = reuse.getStore(),
    key = known ? createHash("sha256").update(JSON.stringify(work)).digest("hex") : "";
  if (known?.has(key)) return known.get(key) as T;
  const result = await run<T>(work);
  known?.set(key, result);
  return result;
}
async function run<T>(work: Work) {
  if (running >= 3)
    await new Promise<void>((ready, reject) => {
      if (queue.length > 15)
        reject(new Fail("ファイルの処理が混み合っています。しばらくしてからもう一度お試しください。", 429));
      else queue.push(ready);
    });
  running++;
  try {
    return (await (await import("./documents")).processDocument(work)) as T;
  } catch (error) {
    if (error instanceof Fail) throw error;
    throw new Fail("書類を処理できませんでした。枚数やファイル形式を確認してください。", 422);
  } finally {
    running--;
    queue.shift()?.();
  }
}

export type Binary = { meta: Original; body: Buffer };
const suffixes: Record<string, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};
export const suffixOf = (type: string) => suffixes[type];
const validatedFiles = (data: unknown) => {
  const files = z.array(fileInput).max(8, "一度に追加できるのは8ファイルまでです。").parse(data);
  const size = files.reduce((n, f) => n + f.data.length, 0);
  // The hosted version can only receive requests of up to 4.5MB.
  requireIt(size <= (cloud ? 4194304 : 9.1e6), `ファイルは合計${cloud ? 3 : 6.5}MBまでです。`);
  for (const f of files)
    requireIt(f.data.length >= 20 && /^[A-Za-z0-9+/]+=*$/.test(f.data), "ファイルの形式が正しくありません。");
  return files;
};
export async function inspect(data: unknown): Promise<Binary[]> {
  const files = validatedFiles(data);
  if (!files.length) return [];
  // The id is kept with the result, so that a repeated request does not store a second copy.
  const { checks } = await task<{ checks: { type: string; pages: number; id?: string }[] }>({
    op: "check",
    data: files.map((f) => f.data),
  });
  return files.map((f, i) => {
    const body = Buffer.from(f.data, "base64");
    const { type, pages } = checks[i],
      id = (checks[i].id ??= uid());
    const title = f.name
      .replace(/[\\/:*?"<>|\x00-\x1f]/g, "")
      .replace(/\.[A-Za-z0-9]{1,8}$/, "")
      .trim()
      .slice(0, 90);
    return {
      meta: { name: (title || "原本") + "." + suffixOf(type), id, size: body.length, pages, type },
      body,
    };
  });
}
export async function scanUploads(data: unknown, mode: "patient" | "order") {
  const files = validatedFiles(data);
  requireIt(files.length, "書類を選んでください。");
  const { pages } = await task<{ pages: Parameters<typeof parsePages>[0] }>({
    op: "scan",
    data: files.map((f) => f.data),
  });
  return parsePages(pages, mode);
}
export const preview = (data: string, page: number, thumb: boolean) =>
  task<{ src: string; pages: number }>({ op: "preview", data, page, thumb });
const render = (paper: Paper) => task<{ data: string }>({ op: "render", paper });
// Issuer and bank are a snapshot, not a lookup of the current operator settings.
export function renderBill(v: Invoice, receipt: boolean) {
  const { seller: s, bank: b, paid: p } = v;
  const amount = v.price.toLocaleString("ja-JP") + "円（税込）";
  const fields: string[][] = [
    [receipt ? "領収金額" : "ご請求金額", amount],
    ["明細", "訪看しおり　" + tiers[v.tier].name + "・" + v.cycle + "　1事業所"],
    ["対象", "更新チェック表の集計利用（患者別の機能は架空データ専用）"],
    ["支払方法", "銀行振込（一括前払い）"],
  ];
  if (receipt && p) {
    fields.push(["着金日", longDate(p.day)], ["利用期間", longDate(p.start) + " 〜 " + longDate(p.end)]);
  } else {
    fields.push(
      ["支払期限", longDate(v.due) + " 着金分まで"],
      ["振込先", b.bank + "　" + b.branch + "　" + b.kind + " " + b.number],
      ["口座名義", b.holder],
    );
  }
  return render({
    accounting: true,
    heading: receipt ? "領収書" : "請求書",
    right: ["請求番号 " + v.id, "発行日 " + longDate(receipt && p ? p.at.slice(0, 10) : v.at.slice(0, 10))],
    to: v.buyer + "　御中",
    from: [s.name, "販売責任者　" + s.owner, s.address, "電話 " + s.tel + " ／ " + s.email],
    fields,
    title: receipt
      ? "上記の金額を領収しました。"
      : p
        ? "入金確認済みです。二重に振り込まないでください。"
        : "お振り込みについて",
    body:
      (!receipt && !p
        ? "振込名義の先頭に「" +
          v.id.slice(-8) +
          "」を付けてください。振込手数料はご負担ください。入金確認後に利用できます。\n"
        : "") + "自動更新はありません。本書は適格請求書ではありません。お問い合わせは請求元にご連絡ください。",
  });
}
// The papers of a demo are kept as text and drawn when someone opens them.
export async function openOriginal(station: string, id: string) {
  const bytes = await store.getFile(station, id);
  if (bytes.toString("latin1", 0, 1) !== "{") return bytes;
  return Buffer.from((await render(JSON.parse(bytes.toString()))).data, "base64");
}

export function renderLetter(r: Request) {
  const { station: s } = r;
  return render({
    heading: r.method === "FAX" ? "FAX送付状" : "指示書発行のご依頼",
    right: [longDate(r.createdAt)],
    to: [r.clinic, r.doctor && r.doctor + " 先生"].filter(Boolean).join("　") || "主治医 先生",
    from: [
      s.name,
      s.address,
      s.phone && "電話：" + s.phone,
      s.fax && "FAX：" + s.fax,
      s.email && "メール：" + s.email,
    ].filter(Boolean),
    fields: [
      ["患者氏名", r.patientName + " 様"],
      ["生年月日", birthLine(r.birth)],
      ["ご返信期限", longDate(r.due)],
      ["連絡方法", r.method],
    ],
    title: "ご依頼内容",
    body: r.body,
  });
}
export function orderPaper(
  p: Pick<Patient, "name" | "kana" | "birth" | "sex" | "address">,
  o: Pick<Order, "doctor" | "clinic" | "issued" | "start" | "end" | "raw">,
  heading: string,
): Paper {
  return {
    heading,
    fields: [
      ["患者氏名", p.name],
      ["フリガナ", p.kana],
      ["生年月日", jp(p.birth)],
      ["性別", p.sex],
      ["患者住所", p.address],
      ["主たる傷病名", "高血圧症（架空）"],
      ["医療機関名", o.clinic],
      ["医師氏名", o.doctor],
      ["指示日", jp(o.issued)],
      ["指示期間", jp(o.start) + " 〜 " + jp(o.end)],
    ],
    title: "指示事項",
    body: o.raw,
  };
}
export const orderSheet = (...args: Parameters<typeof orderPaper>) => render(orderPaper(...args));
// Fictional papers, so reading can be tried without a real patient's documents.
export async function sample(mode: "patient" | "order") {
  const p = {
    name: "若葉 つばさ",
    kana: "ワカバ ツバサ",
    birth: "1952-09-12",
    address: "みどり県若葉市一丁目1番",
    sex: "女性" as const,
  };
  if (mode === "patient") {
    const { data } = await render({
      heading: "医療保険証 読み取り練習用",
      fields: [
        ["氏名", p.name],
        ["フリガナ", p.kana],
        ["生年月日", jp(p.birth)],
        ["性別", p.sex],
        ["住所", p.address],
        ["電話番号", "000-0000-0100"],
        ["保険者番号", "00000000"],
        ["被保険者番号", "00001234"],
      ],
    });
    return { name: "架空の医療保険証.pdf", data };
  }
  const start = dateAt(),
    kind = defaultKinds()[0];
  const order = {
    clinic: "若葉サンプル医院",
    doctor: "青空 まこと",
    issued: start,
    start,
    end: longest(kind.days, start),
    raw: "訪問時に体調と日々の記録を確認する。\n服薬状況を記録する。\n体調の変化がある場合には主治医へ連絡する。",
  };
  const { data } = await orderSheet(p, order, kind.name);
  return { name: "架空の訪問看護指示書.pdf", data };
}
