import { z } from "zod";
import {
  currentEnd,
  dateAt,
  historyOnly,
  inclusiveMonthEnd,
  limitInfo,
  tiers,
  type Book,
  type Settings,
} from "@shared/schema";
import { requireIt } from "./storage";

// These are practice plan states, not subscriptions to an external provider.
export function selectPlan(
  b: Book,
  { tier, cycle }: Pick<Settings, "tier" | "cycle">,
  code: unknown,
  today = dateAt(),
) {
  const wasPaused = historyOnly(b, today);
  const promo = z
    .string()
    .trim()
    .max(16)
    .parse(code ?? "")
    .toUpperCase();
  requireIt(
    limitInfo(b).used <= tiers[tier].limit,
    "登録患者数がプランの上限を超えています。患者数に合ったプランを選んでください。",
    409,
  );
  if (promo) {
    requireIt(tier > 0 && cycle === "月払い", "特典は月払いプランのみです。");
    requireIt(!b.trialRedeemed && !b.trialUntil, "この事業所ではすでに特典を使っています。");
    requireIt(promo === "TRIAL3" || promo === "TRIAL6", "特典コードが正しくありません。");
    b.trialUntil = inclusiveMonthEnd(today, promo === "TRIAL3" ? 3 : 6);
    b.trialRedeemed = true;
  } else if (b.trialUntil) {
    b.trialRedeemed = true;
    if (historyOnly(b, today) || !tier || cycle !== "月払い") delete b.trialUntil;
  }
  const changed = tier !== b.settings.tier || cycle !== b.settings.cycle;
  if (!b.planStart || changed || promo || wasPaused) b.planStart = today;
  delete b.cancelOn;
  Object.assign(b.settings, { tier, cycle });
}

export function changeCancellation(b: Book, cancel: boolean, today = dateAt()) {
  requireIt(
    b.settings.tier > 0 && !historyOnly(b, today) && !b.trialUntil,
    "このプランは解約予約の対象外です。",
  );
  if (cancel) b.cancelOn = currentEnd(b, today);
  else delete b.cancelOn;
}
