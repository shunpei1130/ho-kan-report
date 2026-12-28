import { addMonths, dateAt, periodEnd, readOnly, tiers, usage, type Book, type Settings } from "@shared/schema";
import { requireIt } from "./storage";

// These are practice plan states, not subscriptions to an external provider.
export function selectPlan(b: Book, { tier, cycle }: Pick<Settings, "tier" | "cycle">, today = dateAt()) {
  requireIt(
    tier > 0 || b.trialEnd >= today,
    "無料期間は終了しています。ご利用を続けるには有料プランを選択してください。",
    409,
  );
  requireIt(
    usage(b, today).patients <= tiers[tier].patients,
    "登録患者数がプランの上限を超えています。患者数に合ったプランを選択してください。",
    409,
  );
  const changed = tier !== b.settings.tier || cycle !== b.settings.cycle;
  if (!b.planStart || changed || readOnly(b, today)) b.planStart = today;
  delete b.cancelOn;
  delete b.trialUntil;
  Object.assign(b.settings, { tier, cycle });
}

export function applyPromo(b: Book, value: string, today = dateAt()) {
  const code = value.normalize("NFKC").trim().toUpperCase();
  requireIt(code, "プロモコードを入力してください。");
  const months = { TRIAL3: 3, TRIAL6: 6 }[code];
  requireIt(months, "プロモコードが正しくありません。");
  requireIt(!b.trialRedeemed, "この事業所では、すでにプロモコードを使用しています。", 409);
  requireIt(!b.settings.tier, "プロモコードは、トライアルの利用中に適用できます。", 409);
  b.trialEnd = addMonths(b.trialEnd > today ? b.trialEnd : today, months);
  b.trialRedeemed = true;
}

export function changeCancellation(b: Book, cancel: boolean, today = dateAt()) {
  requireIt(b.settings.tier > 0 && !readOnly(b, today), "このプランは解約予約の対象外です。");
  if (cancel) b.cancelOn = periodEnd(b, today);
  else delete b.cancelOn;
}

export function requirePatients(b: Book, adding: number) {
  requireIt(
    usage(b).patients + adding <= tiers[b.settings.tier].patients,
    "登録できる患者数の上限（" + tiers[b.settings.tier].patients + "名）を超えます。プラン管理をご確認ください。",
    409,
  );
}
export function requireOrders(b: Book, adding: number) {
  requireIt(
    usage(b).orders + adding <= tiers[b.settings.tier].orders,
    "今月作成できる指示書の上限（" + tiers[b.settings.tier].orders + "件）を超えます。プラン管理をご確認ください。",
    409,
  );
}
export function requireOcr(b: Book) {
  requireIt(
    usage(b).ocr < tiers[b.settings.tier].ocr,
    "今月のAI読み取りの上限（" + tiers[b.settings.tier].ocr + "回）に達しました。プラン管理をご確認ください。",
    409,
  );
}
