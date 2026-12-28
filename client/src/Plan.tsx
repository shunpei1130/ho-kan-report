import { useState } from "react";
import { Check } from "lucide-react";
import { longDate, periodEnd, planEnd, policy, tiers, yearlyOff, type Tier } from "@shared/schema";
import { billingTerms, cannotOrder, isPending, workload } from "@shared/billing";
import { Message, Modal, PageTitle, Panel, Spinner, useDesk, useWork } from "./ui";
import { Meter } from "./Dashboard";
import { BillingStatus, Checkout, InvoiceHistory } from "./Billing";

type Cycle = "月払い" | "年払い";
export const yen = (n: number) => "¥" + n.toLocaleString("ja-JP");
export const cycleName = (c: Cycle) => (c === "年払い" ? "年額" : "月額");
const priceOf = (t: Tier, c: Cycle) => (c === "年払い" ? t.annual : t.monthly);
const featuresOf = (t: Tier) => [
  "患者" + (Number.isFinite(t.patients) ? t.patients + "名まで" : `無制限（${tiers[1].patients + 1}名以上も定額）`),
  "指示書" + (Number.isFinite(t.orders) ? "月" + t.orders + "件まで" : "無制限"),
  "OCR" + (Number.isFinite(t.ocr) ? "月" + t.ocr + "回まで" : "無制限"),
  "依頼文作成無制限",
  "CSV機能",
];

function Reservation() {
  const { s, manage, act, ask } = useDesk(),
    work = useWork();
  const [open, setOpen] = useState(false),
    [tier, setTier] = useState(Math.max(s.usage.patients, workload(s.batches)) > tiers[1].patients ? 2 : 1),
    [cycle, setCycle] = useState<Cycle>("月払い"),
    [agree, setAgree] = useState(false);
  const pending = s.interest;
  if (!manage || s.demo || (!pending && (s.managedBilling || s.paidThrough))) return null;
  const withdraw = async () => {
    if (
      await ask({
        title: "事前申込を取り消しますか？",
        text: "利用中のプランと登録データは変わりません。",
        action: "申込を取り消す",
        danger: true,
      })
    )
      work.run(() => act("plan.interest", { withdraw: true }, "事前申込を取り消しました。"));
  };
  return (
    <Panel
      title={pending ? "有料利用の事前申込を受け付けました" : "請求書払いのご案内を希望する方へ"}
      className="reservation"
    >
      <div className="stack tight">
        {pending ? (
          <>
            <b>
              {tiers[pending.tier].name} ・ {pending.cycle}　{yen(pending.price)}（税込）
            </b>
            <p>
              {pending.at} 受付　{pending.name}（{pending.email}）
            </p>
          </>
        ) : null}
        <p>
          事前申込は、運営者に連絡を希望するための手続きです。契約や請求は発生しません。運営者が確認した担当者だけが、プラン一覧から有料利用を申し込めます。
        </p>
        {!open && <Message bad text={work.error} />}
        <div>
          <button
            className={pending ? "btn sm-btn" : "btn primary"}
            disabled={work.working}
            onClick={
              pending
                ? withdraw
                : () => {
                    setAgree(false);
                    work.setError("");
                    setOpen(true);
                  }
            }
          >
            {pending ? "事前申込を取り消す" : "有料利用を事前に申し込む"}
          </button>
        </div>
      </div>
      {open && !pending && (
        <Modal title="有料利用の事前申込" busy={work.working} onClose={() => setOpen(false)}>
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              if (agree)
                work.run(async () => {
                  await act("plan.interest", { tier, cycle, agree }, "事前申込を受け付けました。");
                  setOpen(false);
                });
            }}
          >
            <p>
              <b>{s.settings.name}</b>
              <br />
              {s.me.name} ・ {s.me.email}
            </p>
            <div className="tabs" role="group" aria-label="希望する支払い方法">
              {(["月払い", "年払い"] as const).map((c) => (
                <button
                  type="button"
                  key={c}
                  className={cycle === c ? "on" : ""}
                  aria-pressed={cycle === c}
                  onClick={() => {
                    setCycle(c);
                    setAgree(false);
                  }}
                >
                  {c}
                </button>
              ))}
            </div>
            {[1, 2].map((i) => (
              <label className="sales-option" key={i}>
                <input
                  type="radio"
                  name="tier"
                  checked={tier === i}
                  disabled={Math.max(s.usage.patients, workload(s.batches)) > tiers[i].patients}
                  onChange={() => {
                    setTier(i);
                    setAgree(false);
                  }}
                />
                <span>
                  <b>{tiers[i].name}</b>（{i === 2 ? "患者数の上限なし" : featuresOf(tiers[i])[0]}）<br />
                  {cycleName(cycle)}
                  {yen(priceOf(tiers[i], cycle))}（税込）
                </span>
              </label>
            ))}
            <p>事前申込後も契約や自動課金はありません。{billingTerms.scope}</p>
            <label className="sales-option">
              <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
              <span>表示の料金で利用を希望し、運営者から上記メールアドレスへの連絡に同意します。</span>
            </label>
            <Message bad text={work.error} />
            <div className="inline end">
              <button type="button" className="btn" disabled={work.working} onClick={() => setOpen(false)}>
                キャンセル
              </button>
              <button className="btn primary" disabled={!agree || work.working}>
                この内容で申し込む
              </button>
            </div>
          </form>
        </Modal>
      )}
    </Panel>
  );
}
export function Plan() {
  const { s, manage, act, ask, notify } = useDesk();
  const { tier, cycle } = s.settings,
    current = tiers[tier],
    trialOver = s.trialEnd < s.today,
    ends = planEnd(s);
  const [order, setOrder] = useState<number | null>(null);
  const pending = s.billing?.invoices.some((v) => isPending(v, s.today));
  const [shown, setShown] = useState<Cycle>(tier ? cycle : "月払い"),
    [code, setCode] = useState("");
  const select = useWork(),
    promo = useWork();
  const choose = async (index: number) => {
    if (!s.demo) return setOrder(index);
    const t = tiers[index];
    if (
      !(await ask({
        title: "プランを変更しますか？",
        text: index
          ? `${t.name}（${cycleName(shown)}${yen(priceOf(t, shown))}）に変更します。デモのため料金は請求されません。`
          : `トライアルに戻します。${longDate(s.trialEnd)}まで無料で利用できます。`,
        action: "変更する",
      }))
    )
      return;
    select.run(() => act("plan.select", { tier: index, cycle: shown }, "プランを「" + t.name + "」に変更しました。"));
  };
  const apply = (e: React.FormEvent) => {
    e.preventDefault();
    if (!code.trim()) return promo.setError("プロモコードを入力してください。");
    promo.run(async () => {
      const { state } = await act("plan.promo", { code });
      setCode("");
      notify("プロモコードを適用しました。無料期間は" + longDate(state!.trialEnd) + "までです。");
    });
  };
  const cancel = async () => {
    const until = longDate(periodEnd(s, s.today));
    if (
      !s.cancelOn &&
      !(await ask({
        title: "解約を予約しますか？",
        text: until + "までは今のプランを使えます。その後は、閲覧とデータの出力だけができます。予約は取り消せます。",
        action: "解約を予約する",
        danger: true,
      }))
    )
      return;
    select.run(() =>
      act("plan.cancel", { cancel: !s.cancelOn }, s.cancelOn ? "解約の予約を取り消しました。" : "解約を予約しました。"),
    );
  };
  return (
    <>
      <PageTitle title="プラン管理" desc={s.demo ? "デモでは無料でプランを切り替えられます。" : billingTerms.scope} />
      <InvoiceHistory />
      <Reservation />
      <div className="split even level">
        <Panel title="現在のプラン">
          <div className="stack">
            <div className="plan-now">
              <b>{current.name}</b>
              <span>
                <strong>{yen(priceOf(current, tier ? cycle : "月払い"))}</strong>
                {cycleName(tier ? cycle : "月払い")}
              </span>
              <small className={s.locked ? "danger" : "muted"}>
                {s.locked
                  ? longDate(ends) + "に終了しました"
                  : !tier
                    ? longDate(s.trialEnd) + "まで無料"
                    : s.paidThrough
                      ? longDate(s.paidThrough) + "まで利用可能（自動更新なし）"
                      : s.cancelOn
                        ? longDate(s.cancelOn) + "に解約予定"
                        : "現在の期間：" + longDate(periodEnd(s, s.today)) + "まで"}
              </small>
            </div>
            <Meter name="更新チェック表の対応中" used={workload(s.batches)} max={current.patients} unit="名" />
            <Meter name="練習用の登録患者数" used={s.usage.patients} max={current.patients} unit="名" />
            <Meter name="今月の指示書作成" used={s.usage.orders} max={current.orders} unit="件" />
            <Meter name="今月のOCR" used={s.usage.ocr} max={current.ocr} unit="回" />
            {!tier && (
              <div className="meter">
                <span>無料期間</span>
                <b>{longDate(s.trialEnd)}まで</b>
              </div>
            )}
          </div>
        </Panel>
        {s.demo ? (
          <Panel title="支払い方法">
            <div className="stack tight">
              <p>支払い方法が設定されていません。</p>
              {!tier && <p>無料期間終了後はプランを選択してください。</p>}
              <p className="muted">デモではどのプランを選んでも料金は発生しません。</p>
              {tier > 0 && manage && !s.locked && (
                <div>
                  <button className="btn sm-btn" disabled={select.working} onClick={cancel}>
                    {s.cancelOn ? "解約の予約を取り消す" : "解約を予約する"}
                  </button>
                </div>
              )}
            </div>
          </Panel>
        ) : (
          <BillingStatus />
        )}
      </div>
      <Panel
        title="プラン一覧"
        desc={
          s.demo
            ? "デモ専用の切り替えです。"
            : manage
              ? pending
                ? "請求書を発行済みです。入金確認までは現在の利用枠が適用されます。"
                : s.billing?.offer
                  ? "税込・1事業所あたり。入金確認後に有料枠が使えます。"
                  : "税込・1事業所あたり。有料利用は個別にご案内しています。"
              : "プランの変更は、事業所管理者のみ行えます。"
        }
        actions={
          <>
            <small className="muted">年額（1年分を一括）は{yearlyOff}%お得です</small>
            <div className="tabs" role="group" aria-label="料金の表示">
              {(["月払い", "年払い"] as const).map((c) => (
                <button
                  type="button"
                  key={c}
                  className={shown === c ? "on" : ""}
                  aria-pressed={shown === c}
                  onClick={() => setShown(c)}
                >
                  {cycleName(c)}
                </button>
              ))}
            </div>
          </>
        }
      >
        <div className="stack">
          <Message text={select.error} bad />
          <ul className="plans">
            {tiers.map((t, i) => {
              const on = i === tier && (!i || (shown === cycle && !s.locked));
              return (
                <li key={t.name} className={i === tier ? "current" : ""}>
                  <h3>{t.name}</h3>
                  <p className="plan-price">
                    <strong>{yen(priceOf(t, shown))}</strong>
                    {cycleName(shown)}
                  </p>
                  <small className="muted">
                    {i
                      ? shown === "年払い"
                        ? `1か月あたり${yen(t.annual / 12)}`
                        : `年額なら${yen(t.annual)}`
                      : longDate(s.trialEnd) + (trialOver ? "に終了" : "まで無料")}
                  </small>
                  <ul>
                    {featuresOf(t).map((text) => (
                      <li key={text}>
                        <Check size={15} />
                        {text}
                      </li>
                    ))}
                  </ul>
                  {s.demo ? (
                    <button
                      className={on ? "btn" : "btn primary"}
                      disabled={!manage || select.working || on || (!i && trialOver)}
                      onClick={() => choose(i)}
                    >
                      {on ? "現在のプラン" : "プランを選択"}
                    </button>
                  ) : !i ? (
                    <small className="muted">{tier || trialOver ? "申込不要" : "現在のプラン"}</small>
                  ) : s.billing?.offer && !pending ? (
                    cannotOrder(s, i, s.today) ? (
                      <small className="muted">{cannotOrder(s, i, s.today)}</small>
                    ) : (
                      <button
                        className="btn primary"
                        disabled={
                          s.me.version !== policy || Math.max(s.usage.patients, workload(s.batches)) > t.patients
                        }
                        onClick={() => choose(i)}
                      >
                        {tier && !s.locked ? "更新内容を確認" : t.name + "を申し込む"}
                      </button>
                    )
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      </Panel>
      {order !== null && manage && s.billing?.offer && !pending && (
        <Checkout initialTier={order} cycle={shown} offer={s.billing.offer} close={() => setOrder(null)} />
      )}
      {s.demo && (
        <Panel title="プロモコード" desc="プロモコードをお持ちの方はこちら">
          {s.trialRedeemed ? (
            <p className="muted">プロモコードは適用済みです。</p>
          ) : (
            <form className="stack tight" onSubmit={apply} noValidate>
              <div className="with-action">
                <input
                  aria-label="プロモコード"
                  placeholder="プロモコードを入力してください。"
                  autoComplete="off"
                  maxLength={40}
                  value={code}
                  disabled={!manage}
                  onChange={(e) => {
                    setCode(e.target.value);
                    promo.setError("");
                  }}
                />
                <button className="btn primary" disabled={!manage || promo.working}>
                  {promo.working && <Spinner />}
                  適用
                </button>
              </div>
              <Message text={promo.error} bad />
            </form>
          )}
        </Panel>
      )}
    </>
  );
}
