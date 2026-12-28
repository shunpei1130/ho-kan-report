import {
  dateAt,
  days,
  inclusiveMonthEnd,
  shift,
  tiers,
  type Batch,
  type Book,
  type Interest,
  type Invoice,
  type Ledger,
} from "./schema";

export const payDays = 7;
export const renewDays = 14;
export const charge = (tier: number, cycle: Interest["cycle"]) =>
  cycle === "年払い" ? tiers[tier].annual : tiers[tier].monthly;
export const isPending = (v: Invoice, today: string) => !v.cancelled && !v.paid && v.due >= today;
export const isPaid = (v: Invoice) => !!v.paid && !v.refunded;
export const billStatus = (v: Invoice, today: string) =>
  v.refunded
    ? "返金済み"
    : v.paid
      ? "入金確認済み"
      : v.cancelled
        ? "取消済み"
        : v.due < today
          ? "期限切れ"
          : "入金待ち";
export const term = (cycle: Interest["cycle"]) => (cycle === "年払い" ? "1年間" : "1か月間");
export const paymentDue = (today: string) => shift(today, payDays);
export const workload = (rows: Batch[]) => rows.reduce((n, b) => n + b.open + b.sent, 0);
export const eligibleTier = (patients: number) => (patients > tiers[1].patients ? 2 : 1);
type Contract = Pick<Book, "paidThrough" | "settings" | "trialEnd">;
export function cannotOrder(b: Contract, tier: number, today: string) {
  if (!b.paidThrough || b.paidThrough < today) return "";
  if (b.settings.tier !== tier) return "別のプランへの変更は現在の利用期間が終わってから申し込めます。";
  return days(b.paidThrough, today) > renewDays ? "更新は利用終了日の" + renewDays + "日前から申し込めます。" : "";
}
// Paid limits take effect immediately. A remaining trial or an unexpired paid term is never lost.
export function serviceDates(b: Contract, cycle: Interest["cycle"], confirmation: string) {
  const previous = b.paidThrough || b.trialEnd;
  const start = previous >= confirmation ? shift(previous, 1) : confirmation;
  return { start, end: inclusiveMonthEnd(start, cycle === "年払い" ? 12 : 1) };
}
export const billingTerms = {
  scope:
    "実務には更新チェック表の作業期限と集計人数だけを使えます。患者別の台帳、書類の読み取り、依頼文は架空データ専用です。",
  method: "請求書に記載の口座へ銀行振込で前払いしてください。振込手数料は事業所負担です。",
  start:
    "運営者が着金を確認した日に有料機能が使えます。利用期間は確認日から、無料または有料の残り期間があればその翌日から数えます。",
  stop: "自動更新はありません。継続には再申込と入金が必要です。期間終了後は閲覧と出力のみ可能です。",
  cancel:
    "振込前はプラン管理から取り消せます。期限までに着金がなければ失効します。振込後の都合による返金はありません。誤振込やサービスを利用できない場合は請求元にご連絡ください。",
};

// One trial practice is one observation, even after closure. Never infer payment from a
// selected plan, an operator sales stage, a receipt request, or a simulated demo.
export function funnel(all: Ledger[], today = dateAt()) {
  const paid = all.map((l) => l.invoices.filter(isPaid)).filter((a) => a.length);
  const invoices = all.flatMap((l) => l.invoices);
  const first = paid.map((list) => list.at(-1)!);
  // Capture saves when the order is submitted, not when the operator checks the bank.
  // Late activity must not turn a direct purchase into a conversion after use.
  const usedBeforePayment = first.filter((v) => v.daysAtOrder > 0).length;
  const notPaid = all.filter((l) => l.firstUse && !l.invoices.some(isPaid));
  const tried = usedBeforePayment + notPaid.length;
  const workPaid = first.filter((v) => v.daysAtOrder > 0 && v.workAtOrder).length;
  const workTotal = workPaid + notPaid.filter((l) => l.workConfirmed).length;
  const rate = (n: number, total: number) => (total ? ((100 * n) / total).toFixed(1) + "%" : "未集計");
  return {
    offered: all.length,
    seen: all.filter((l) => l.seenAt).length,
    ordered: all.filter((l) => l.invoices.length).length,
    pending: invoices.filter((v) => isPending(v, today)).length,
    declined: all.filter((l) => l.declined && !l.invoices.some(isPaid)).length,
    paid: paid.length,
    usedBeforePayment,
    tried,
    rateAfterUse: rate(usedBeforePayment, tried),
    workPaid,
    workTotal,
    rateAfterWork: rate(workPaid, workTotal),
    repeatUsePaid: first.filter((v) => v.daysAtOrder >= 2).length,
    standard: first.filter((v) => v.tier === 1).length,
    unlimited: first.filter((v) => v.tier === 2).length,
    firstPayments: tiers.slice(1).flatMap((tier, index) =>
      (["月払い", "年払い"] as const).map((cycle) => ({
        name: tier.name,
        cycle,
        amount: charge(index + 1, cycle),
        count: first.filter((v) => v.tier === index + 1 && v.cycle === cycle).length,
      })),
    ),
    renewed: paid.filter((list) => list.length > 1).length,
    amount: paid.flat().reduce((sum, v) => sum + v.price, 0),
    refunds: invoices.filter((v) => v.refunded).reduce((sum, v) => sum + v.price, 0),
    rate: rate(paid.length, all.length),
  };
}
