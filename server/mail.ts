import nodemailer from "nodemailer";
import { dateAt, due, historyOnly, nice, stamp, type Book, type Outbox } from "@shared/schema";
import { book, log, store, uid } from "./storage";
const env = process.env;
// Sending is opt-in at both deployment and practice levels. Development and
// the demo practice always have a visible local-only delivery path.
export const mailReady = !!(
  env.VERCEL !== "1" &&
  env.SHIORI_ENABLE_MAIL === "1" &&
  env.SHIORI_SMTP_HOST &&
  env.SHIORI_SMTP_USER &&
  env.SHIORI_SMTP_PASS &&
  env.SHIORI_SMTP_FROM
);
const transport = mailReady
  ? nodemailer.createTransport({
      host: env.SHIORI_SMTP_HOST,
      port: Number(env.SHIORI_SMTP_PORT || 465),
      secure: Number(env.SHIORI_SMTP_PORT || 465) === 465,
      requireTLS: true,
      connectionTimeout: 12000,
      socketTimeout: 25000,
      auth: { user: env.SHIORI_SMTP_USER, pass: env.SHIORI_SMTP_PASS },
    })
  : null;
export function createMessage(b: Book, auto: boolean, real: boolean, now = Date.now()) {
  const today = dateAt(now),
    entries = due(b, today),
    late = entries.filter((o) => o.end < today).length;
  const msg: Outbox = {
    id: uid(),
    at: stamp(now),
    auto,
    to: b.settings.emails.join(", "),
    subject: (auto ? "" : "【テスト】") + "訪看しおり：指示書の期限を確認してください",
    body:
      nice(today) +
      " 時点の更新対象です。\n\n期限切れ：" +
      late +
      "件\n期限間近：" +
      (entries.length - late) +
      "件\n\n訪看しおりの「指示書一覧」で期限と依頼状況をご確認ください。\nこの通知には患者氏名や指示内容を記載していません。",
    status: real && mailReady ? "送信準備中" : "アプリ内に保存（未送信）",
  };
  b.outbox.unshift(msg);
  b.outbox = b.outbox.slice(0, 80);
  return msg;
}
export async function deliver(station: string, msg: Outbox) {
  if (!transport || msg.status !== "送信準備中") return;
  let status = "送信済み";
  try {
    const r = await transport.sendMail({
      from: env.SHIORI_SMTP_FROM,
      bcc: msg.to.split(", "),
      subject: msg.subject,
      text: msg.body,
      disableUrlAccess: true,
      disableFileAccess: true,
    });
    if (r.rejected?.length) status = "一部の宛先に送信できませんでした";
  } catch {
    status = "送信失敗（送信設定を確認）";
  }
  store.atomic(() => {
    const st = store.station(station);
    if (!st || st.demoOwner) return;
    const b = book(st),
      row = b.outbox.find((m) => m.id === msg.id);
    if (row) {
      row.status = status;
      log(b, "システム", "期限通知：" + status);
      store.saveOrg(st, b, false);
    }
  });
}
export async function scheduled(now = Date.now()) {
  const today = dateAt(now),
    hour = Number(stamp(now).slice(11, 13));
  for (const { id } of store.allOrgIds()) {
    const msg = store.atomic(() => {
      const st = store.station(id);
      if (!st) return;
      const b = book(st),
        s = b.settings;
      if (!s.mailing || !s.emails.length || hour < s.hour || b.lastRun === today || historyOnly(b, today))
        return;
      b.lastRun = today;
      const m = due(b, today).length ? createMessage(b, true, !st.demoOwner, now) : undefined;
      if (m) log(b, "システム", "本日の期限通知を作成");
      store.saveOrg(st, b, false);
      return m;
    });
    if (msg) await deliver(id, msg);
  }
}
export function startScheduler() {
  const tick = () =>
    scheduled().catch(() => console.warn("Notification job failed without exposing record contents"));
  tick();
  setInterval(tick, 5 * 60000).unref();
}
