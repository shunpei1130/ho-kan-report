import { z } from "zod";
import {
  dateAt,
  dateValid,
  declineReasons,
  isAdmin,
  policy,
  stamp,
  tiers,
  usage,
  type Book,
  type Invoice,
  type Ledger,
} from "@shared/schema";
import {
  cannotOrder,
  charge,
  eligibleTier,
  isPaid,
  isPending,
  paymentDue,
  serviceDates,
  workload,
} from "@shared/billing";
import { book, profile, requireIt, store, uid, type Actor } from "./storage";

const version = z.number().int().nonnegative();
const line = (length = 80) =>
  z
    .string()
    .trim()
    .min(1, "必要な項目をすべて入力してください。")
    .max(length)
    .regex(/^[^\u0000-\u001f\u007f\u2028\u2029]+$/u, "改行や制御文字は入力できません。");
const accepted = z.literal(true, "条件を確認し、同意のチェックを入れてください。");
const cycle = z.enum(["月払い", "年払い"]);
const day = z.string().refine(dateValid, "日付を確認してください。");
const operator = { id: "operator", name: "運営者" };
const stale = "表示後に内容が変わりました。最新の情報を読み込んで、もう一度確認してください。";

function configure(input: unknown) {
  const v = z
    .object({
      version,
      agree: accepted,
      seller: z.strictObject({
        name: line(),
        owner: line(),
        address: line(160),
        tel: z
          .string()
          .trim()
          .regex(/^[+()0-9 -]{9,22}$/, "電話番号は半角数字で入力してください。")
          .refine((s) => s.replace(/\D/g, "").length >= 9, "電話番号を確認してください。"),
        email: z.string().trim().email("問い合わせ先のメールアドレスを確認してください。").max(160),
      }),
      bank: z.strictObject({
        bank: line(),
        branch: line(),
        kind: z.enum(["普通", "当座"]),
        number: z.string().regex(/^[0-9]{7}$/, "口座番号は半角7桁で入力してください。"),
        holder: line(),
      }),
    })
    .parse(input);
  requireIt((store.billingConfig()?.version ?? 0) === v.version, stale, 409);
  // A change invalidates all existing offers. The bank printed on issued invoices never changes.
  store.putConfig({ seller: v.seller, bank: v.bank, version: v.version + 1, at: stamp() });
}

function allowOffice(input: unknown) {
  const v = z
    .object({ id: line(), account: z.string().max(80), version, config: version, enable: z.boolean(), agree: accepted })
    .parse(input);
  const st = store.station(v.id);
  requireIt(st && !st.demoOwner && !book(st).closed, "対象の事業所が見つかりません。", 404);
  const config = store.billingConfig();
  requireIt(
    config && config.version === v.config,
    "請求元が未設定、または変更されています。設定を確認してください。",
    409,
  );
  const ledger = store.ledger(st.id);
  requireIt((ledger?.version ?? 0) === v.version, stale, 409);
  if (v.enable) {
    const member = store.membership(v.account, st.id);
    requireIt(member?.enabled && isAdmin(member.role), "在籍中の事業所管理者を選択してください。", 409);
    requireIt(ledger?.config !== v.config, "担当者変更の前に、現在の受付を停止してください。", 409);
  } else requireIt(ledger && ledger.config === v.config, stale, 409);
  const b = book(st);
  const next: Ledger = ledger ?? {
    station: st.id,
    account: v.account,
    offeredAt: stamp(),
    firstUse: b.batchUse?.first,
    workConfirmed: b.workConfirmed,
    config: 0,
    version: 0,
    invoices: [],
    matches: [],
  };
  if (v.enable) next.account = v.account;
  next.config = v.enable ? v.config : 0;
  next.version++;
  store.putLedger(next);
  store.log(
    st.id,
    operator,
    "更新",
    "プラン",
    v.enable ? "本人確認後に有料申込を許可（請求元設定 " + v.config + "）" : "有料申込の新規受付を停止",
  );
}

function assigned(actor: Actor) {
  const ledger = store.ledger(actor.station);
  requireIt(isAdmin(actor.role) && ledger?.account === actor.id, "指定された事業所管理者だけが操作できます。", 403);
  return ledger;
}
function offered(actor: Actor) {
  const ledger = assigned(actor),
    config = store.billingConfig();
  requireIt(config && config.version === ledger.config, "この事業所では新しい有料申込を受け付けていません。", 409);
  const person = profile(store.user(actor.id)!);
  requireIt(person.version === policy, "アカウント画面で最新の利用規約とプライバシーポリシーに同意してください。", 409);
  return { ledger, config, person };
}
export function openedOffer(actor: Actor, input: unknown) {
  const { station, version: v } = z.strictObject({ station: line(), version }).parse(input);
  requireIt(station === actor.station, stale, 409);
  const { ledger, config } = offered(actor);
  requireIt(config.version === v, stale, 409);
  if (!ledger.seenAt) {
    ledger.seenAt = stamp();
    store.putLedger(ledger);
  }
}

function clearReservation(station: string) {
  const sales = store.sales(station);
  if (sales.interest) {
    delete sales.interest;
    store.putSales(station, { ...sales, stage: "未対応", version: (sales.version ?? 0) + 1 });
  }
}

export function issue(actor: Actor, b: Book, input: unknown) {
  const { ledger, config, person } = offered(actor);
  const v = z
    .strictObject({
      tier: z.union([z.literal(1), z.literal(2)]),
      patients: z.number().int().min(1).max(99999),
      station: line(),
      cycle,
      price: z.number().int().positive(),
      buyer: line(100),
      due: day,
      version,
      terms: line(),
      agree: accepted,
    })
    .parse(input);
  const at = stamp(),
    today = at.slice(0, 10);
  requireIt(
    v.station === actor.station && v.version === config.version && v.terms === policy && paymentDue(today) === v.due,
    stale,
    409,
  );
  requireIt(
    !ledger.invoices.some((i) => isPending(i, today)),
    "入金待ちの請求書があります。請求・入金履歴をご確認ください。",
    409,
  );
  requireIt(
    ledger.invoices.filter((i) => i.at.startsWith(today)).length < 5,
    "本日の発行上限に達しました。請求元にご連絡ください。",
    429,
  );
  const tier = eligibleTier(v.patients),
    price = charge(tier, v.cycle);
  requireIt(
    v.patients >= Math.max(usage(b).patients, workload(b.batches ?? [])) && v.tier === tier,
    "対象人数とプランが一致しません。登録人数と更新チェック表をご確認ください。",
    409,
  );
  requireIt(v.price === price, stale, 409);
  const blocker = cannotOrder(b, tier, today);
  requireIt(!blocker, blocker, 409);
  const invoice: Invoice = {
    id: "SH-" + today.replaceAll("-", "") + "-" + uid().slice(0, 12).toUpperCase(),
    at,
    due: paymentDue(today),
    tier,
    price,
    cycle: v.cycle,
    patients: v.patients,
    buyer: v.buyer,
    terms: policy,
    daysAtOrder: b.batchUse?.days ?? 0,
    workAtOrder: !!b.batchUse && b.workConfirmed === true,
    name: person.name,
    email: person.email,
    seller: config.seller,
    bank: config.bank,
  };
  ledger.invoices.unshift(invoice);
  ledger.seenAt ||= at;
  delete ledger.declined;
  ledger.version++;
  store.putLedger(ledger);
  clearReservation(actor.station);
  return invoice;
}

export function withdrawInvoice(actor: Actor, input: unknown) {
  const { id } = z.strictObject({ id: line(), unpaid: accepted }).parse(input);
  const ledger = assigned(actor);
  const invoice = ledger.invoices.find((v) => v.id === id);
  requireIt(invoice && isPending(invoice, dateAt()), "取り消せる未入金の請求書がありません。", 409);
  invoice.cancelled = stamp();
  ledger.version++;
  store.putLedger(ledger);
  return id;
}

export function decline(actor: Actor, b: Book, input: unknown) {
  const { ledger } = offered(actor);
  requireIt(
    !b.paidThrough && !ledger.invoices.some((v) => isPending(v, dateAt())),
    "入金済み、または入金待ちのため、見送りを記録できません。",
    409,
  );
  const v = z
    .union([z.strictObject({ reason: z.enum(declineReasons) }), z.strictObject({ clear: z.literal(true) })])
    .parse(input);
  if ("clear" in v) delete ledger.declined;
  else {
    ledger.declined = { at: stamp(), reason: v.reason };
    clearReservation(actor.station);
  }
  ledger.seenAt ||= stamp();
  ledger.version++;
  store.putLedger(ledger);
}

function restoreEntitlement(b: Book, ledger: Ledger) {
  const previous = ledger.invoices.find(isPaid);
  b.settings.tier = previous?.tier ?? 0;
  b.settings.cycle = previous?.cycle ?? "月払い";
  b.planStart = previous?.paid?.start ?? b.createdAt;
  b.paidThrough = previous?.paid?.end;
  delete b.cancelOn;
  delete b.trialUntil;
}

// This matches a completed external transfer, never instructs a bank to move funds.
// The journal, audit and entitlement share a transaction and a cloud compare-and-swap.
function match(input: unknown, refund: boolean) {
  const v = z
    .object({
      id: line(),
      invoice: line(),
      version,
      agree: accepted,
      day,
      amount: z.number().int().positive(),
      ref: z
        .string()
        .trim()
        .toUpperCase()
        .regex(/^[A-Z0-9-]{4,60}$/, "照合番号は半角英数字とハイフンで4〜60文字にしてください。"),
    })
    .parse(input);
  const ledger = store.ledger(v.id),
    st = store.station(v.id);
  requireIt(ledger && !st?.demoOwner, "請求履歴がありません。", 404);
  requireIt(ledger.version === v.version, stale, 409);
  const invoice = ledger.invoices.find((i) => i.id === v.invoice);
  requireIt(invoice && !invoice.cancelled && !invoice.refunded, "取り消し・返金済みの請求書は使用できません。", 409);
  requireIt(invoice.price === v.amount, "請求額と一致しません。実際の入出金額を確認してください。", 409);
  requireIt(
    !store.ledgers().some((l) => l.matches.some((m) => m.ref === v.ref)),
    "この照合番号はすでに記録されています。",
    409,
  );
  const at = stamp(),
    today = at.slice(0, 10);
  requireIt(v.day <= today && v.day >= invoice.at.slice(0, 10), "明細の日付を確認してください。");
  const b = st && book(st);
  if (refund) {
    requireIt(
      invoice.paid && v.day >= invoice.paid.day && ledger.invoices.find(isPaid) === invoice,
      "直近の入金から順に、着金日以降の全額返金を記録してください。",
      409,
    );
    invoice.refunded = { at, day: v.day };
  } else {
    requireIt(b && !b.closed, "閉鎖済みの事業所には有料枠を付与できません。", 409);
    requireIt(
      !invoice.paid && ledger.invoices[0] === invoice,
      "すでに入金済みか、後から別の請求書が発行されています。",
      409,
    );
    requireIt(v.day <= invoice.due, "期限後の着金は利用者に連絡し、個別に精算してください。", 409);
    requireIt(
      !cannotOrder(b, invoice.tier, today) &&
        Math.max(usage(b).patients, workload(b.batches ?? [])) <= tiers[invoice.tier].patients,
      "現在の利用状況が請求時の条件と異なります。事業所にご確認ください。",
      409,
    );
    invoice.paid = { at, day: v.day, ...serviceDates(b, invoice.cycle, today) };
  }
  const kind = refund ? "返金" : "入金";
  ledger.matches.push({ invoice: invoice.id, kind, ref: v.ref, at });
  ledger.version++;
  store.putLedger(ledger);
  if (st && b && !b.closed) {
    restoreEntitlement(b, ledger);
    store.saveStation(st, b);
    store.log(
      st.id,
      operator,
      "更新",
      "プラン",
      kind + "確認：" + invoice.id + " ／ " + invoice.price + "円 ／ " + v.day,
    );
  }
}

export function operateBilling(action: "issuer" | "offer" | "receive" | "refund", input: unknown) {
  store.atomic(() => {
    if (action === "issuer") configure(input);
    else if (action === "offer") allowOffice(input);
    else match(input, action === "refund");
  });
}
