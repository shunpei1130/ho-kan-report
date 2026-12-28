import { useEffect, useState } from "react";
import { Download, Landmark } from "lucide-react";
import { declineReasons, longDate, policy, tiers, type BillingView, type Interest, type Invoice } from "@shared/schema";
import {
  billingTerms,
  billStatus,
  cannotOrder,
  charge,
  eligibleTier,
  isPaid,
  isPending,
  paymentDue,
  serviceDates,
  term,
  workload,
} from "@shared/billing";
import { rpc } from "@/lib/queryClient";
import { A, Message, Modal, Options, Panel, Pick, Text, useDesk, useWork } from "./ui";

export const money = (n: number) => n.toLocaleString("ja-JP") + "円";

// The amount, issuer, scope and due date shown on the final screen are checked again on the server.
export function Checkout({
  initialTier,
  cycle,
  offer,
  close,
}: {
  initialTier: number;
  cycle: Interest["cycle"];
  offer: NonNullable<BillingView["offer"]>;
  close: () => void;
}) {
  const { s, act } = useDesk(),
    work = useWork();
  const [quote] = useState({ ...offer, revision: s.revision, station: s.station, account: s.me.id });
  const [today] = useState(s.today);
  const [buyer, setBuyer] = useState(s.settings.name);
  const [review, setReview] = useState(false);
  const [agree, setAgree] = useState(false);
  const [patients, setPatients] = useState(
    String(Math.max(initialTier === 2 ? tiers[1].patients + 1 : 1, s.usage.patients, workload(s.batches))),
  );
  const count = Number(patients),
    tier = eligibleTier(count),
    price = charge(tier, cycle);
  const start = serviceDates(s, cycle, today);
  const seller = quote.seller,
    due = paymentDue(today);
  const minimum = Math.max(1, s.usage.patients, workload(s.batches));
  const blocker = cannotOrder(s, tier, s.today);
  const invalidated =
    quote.version !== s.billing?.offer?.version ||
    today !== s.today ||
    s.revision !== quote.revision ||
    s.station !== quote.station ||
    s.me.id !== quote.account ||
    s.me.version !== policy ||
    count < minimum;
  return (
    <Modal
      key={review ? "review" : "edit"}
      title={review ? "有料申込の最終確認" : "請求書払いの申込"}
      onClose={close}
      busy={work.working}
      keep
    >
      <form
        className="stack bill"
        onSubmit={(e) => {
          e.preventDefault();
          if (!review) {
            setReview(true);
            return;
          }
          if (agree && !invalidated && !blocker)
            work.run(async () => {
              await act(
                "plan.order",
                {
                  station: quote.station,
                  buyer,
                  patients: count,
                  tier,
                  cycle,
                  price,
                  due,
                  version: quote.version,
                  terms: policy,
                  agree,
                },
                "請求書を発行しました。振込先と支払期限をご確認ください。",
              );
              close();
            });
        }}
      >
        <div className="bill-total">
          <div>
            <b>
              {tiers[tier].name}・{cycle}
            </b>
            <small>1事業所 ／ {term(cycle)} ／ 自動更新なし</small>
          </div>
          <div>
            <small>今回の支払総額（税込）</small>
            <strong>{money(price)}</strong>
          </div>
        </div>
        {review ? (
          <>
            <dl className="bill-fields">
              <dt>利用事業所</dt>
              <dd>
                {s.settings.name}（{count}名）
              </dd>
              <dt>請求書の宛名</dt>
              <dd>{buyer}</dd>
              <dt>申込者</dt>
              <dd>
                {s.me.name} ／ {s.me.email}
              </dd>
              <dt>支払期限</dt>
              <dd>
                <b>{longDate(due)}までに着金</b>
              </dd>
              <dt>支払方法</dt>
              <dd>銀行振込・一括前払い（手数料は事業所負担）</dd>
              <dt>利用期間</dt>
              <dd>
                {longDate(start.start)} 〜 {longDate(start.end)}
                <br />
                本日入金確認の場合
              </dd>
              <dt>請求元</dt>
              <dd>
                {seller.name} ／ {seller.owner}
                <br />
                {seller.address}
                <br />
                {seller.tel} ／ {seller.email}
              </dd>
            </dl>
            <div className="stack tight bill-terms">
              <b>お申し込みの前に</b>
              <p>{billingTerms.scope}</p>
              <p>
                {billingTerms.start}
                {billingTerms.stop}
              </p>
              <p>{billingTerms.cancel}</p>
              <p>振込先は申込確定後に表示します。適格請求書ではありません。</p>
            </div>
            <label className="sales-option">
              <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
              <span>事業所を代表して申し込む権限があり、利用範囲と上記の金額・支払条件に同意します。</span>
            </label>
          </>
        ) : (
          <>
            <Text
              title="請求書の宛名"
              value={buyer}
              change={setBuyer}
              maxLength={100}
              req
              hint="法人名または事業所名を入力してください。「御中」は不要です。"
            />
            <Text
              title="利用予定の患者数（名）"
              value={patients}
              change={setPatients}
              req
              type="number"
              inputMode="numeric"
              min={minimum}
              max={99999}
              step={1}
              hint={
                "患者名は不要です。50名までスタンダード、51名以上は無制限です。現在の登録・対応人数は" +
                Math.max(s.usage.patients, workload(s.batches)) +
                "名です。"
              }
            />
            <p className="note">{billingTerms.scope}</p>
            <p>申込確定後に請求書が発行されます。この画面ではまだ請求は発生しません。</p>
          </>
        )}
        <Message
          bad
          text={
            count < minimum
              ? "利用予定人数は" + minimum + "名以上で入力してください。"
              : invalidated
                ? "条件が更新されました。閉じて、もう一度料金をご確認ください。"
                : blocker || work.error
          }
        />
        <div className="inline end">
          <button
            className="btn"
            type="button"
            disabled={work.working}
            onClick={() => {
              if (!review) return close();
              setAgree(false);
              setReview(false);
              work.setError("");
            }}
          >
            {review ? "修正する" : "閉じる"}
          </button>
          <button
            className="btn primary"
            disabled={work.working || (review && !agree) || !buyer.trim() || invalidated || !!blocker}
          >
            {review ? money(price) + "で申し込む" : "最終確認へ"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function InvoiceHistory() {
  const { s, act, ask, download, reload } = useDesk(),
    work = useWork();
  const invoices = s.billing?.invoices;
  if (!invoices?.length) return null;
  const cancel = async (v: Invoice) => {
    if (
      await ask({
        title: "振込前の申込を取り消しますか？",
        text: "振込済みの場合は取り消さず、請求元に連絡してください。取り消した請求書は使えなくなります。",
        danger: true,
        action: "未振込の申込を取り消す",
      })
    )
      work.run(() =>
        act(
          "plan.withdraw",
          { id: v.id, unpaid: true },
          "申込を取り消しました。この請求書には振り込まないでください。",
        ),
      );
  };
  return (
    <Panel
      title="請求・入金履歴"
      className="bill"
      actions={
        <button className="btn sm-btn" onClick={reload}>
          入金状況を更新
        </button>
      }
    >
      <Message bad text={work.error} />
      {invoices.map((v) => {
        const pending = isPending(v, s.today),
          paid = isPaid(v);
        return (
          <article className="bill-row stack tight" key={v.id}>
            <div className="inline">
              <span className={"tag " + (paid ? "valid" : pending ? "soon" : "")}>{billStatus(v, s.today)}</span>
              <b>
                {tiers[v.tier].name}・{v.cycle}　{money(v.price)}（税込）
              </b>
            </div>
            <p className="muted">
              {v.at.slice(0, 10)} 発行 ／ {v.id} ／ {v.buyer} 御中
            </p>
            {pending && (
              <>
                <dl className="bill-fields">
                  <dt>支払期限</dt>
                  <dd>
                    <b>{longDate(v.due)}までに着金</b>
                  </dd>
                  <dt>振込先</dt>
                  <dd>
                    {v.bank.bank}　{v.bank.branch}　{v.bank.kind} {v.bank.number}
                    <br />
                    {v.bank.holder}
                  </dd>
                  <dt>振込名義</dt>
                  <dd>
                    請求番号末尾の <b>{v.id.slice(-8)}</b> を事業所名の前に付けてください。
                  </dd>
                </dl>
                <p>
                  振込手数料は事業所負担です。着金を確認するまでプランは切り替わりません。振込後は再度振り込まず、お待ちください。
                </p>
              </>
            )}
            {paid && v.paid && (
              <p>
                着金日 {v.paid.day} ／ 利用期間 {v.paid.start} 〜 {v.paid.end}
              </p>
            )}
            {!pending && !paid && (
              <p>
                {v.refunded && v.refunded.day + " 返金確認済み。"}
                この請求書には振り込まないでください。振込済みの方は新たに申し込まず、請求元にご連絡ください。
              </p>
            )}
            <small className="muted">
              お問い合わせ：{v.seller.name}　{v.seller.email}　{v.seller.tel}
            </small>
            <div className="inline">
              {(pending || paid) && (
                <button className="btn sm-btn" onClick={() => download("invoice", { id: v.id })}>
                  <Download size={15} />
                  請求書PDF
                </button>
              )}
              {paid && (
                <button className="btn sm-btn" onClick={() => download("receipt", { id: v.id })}>
                  <Download size={15} />
                  領収書PDF
                </button>
              )}
              {pending && (
                <button className="link" disabled={work.working} onClick={() => cancel(v)}>
                  振込前の申込を取り消す
                </button>
              )}
            </div>
          </article>
        );
      })}
    </Panel>
  );
}

export function BillingStatus() {
  const { s, manage, act, reload } = useDesk(),
    work = useWork();
  const [open, setOpen] = useState(false),
    [reason, setReason] = useState("");
  const view = s.billing,
    offer = view?.offer;
  useEffect(() => {
    if (offer && !offer.seen && s.me.version === policy)
      rpc("/offer-view", { station: s.station, version: offer.version }).catch(() => {});
  }, [offer?.seen, offer?.version, s.station, s.me.version]);
  const pending = view?.invoices.some((v) => isPending(v, s.today));
  return (
    <Panel title="銀行振込・前払い">
      <div className="stack tight">
        <p className="inline">
          <Landmark size={18} />
          <b>自動課金・自動更新なし</b>
        </p>
        <p>
          {!manage
            ? "有料利用については事業所管理者にご確認ください。"
            : pending
              ? "入金待ちです。振込先と期限は「請求・入金履歴」で確認できます。"
              : offer
                ? "プラン一覧から月額または年額を選び、金額を確認して申し込むと請求書が発行されます。"
                : s.managedBilling && !view
                  ? "申込や請求書は、運営者が指定した事業所管理者だけが確認できます。"
                  : s.managedBilling || s.paidThrough
                    ? "新しい申込は現在受け付けていません。ご希望の場合は運営者にご連絡ください。"
                    : "有料申込は運営者が確認した事業所の担当者に限ります。事前申込だけでは請求されません。"}
        </p>
        <p className="muted">{billingTerms.start}</p>
        {manage && !offer && !view?.invoices.length && (
          <div>
            <button className="btn sm-btn" onClick={reload}>
              申込の受付状況を更新
            </button>
          </div>
        )}
        {offer && s.me.version !== policy && (
          <A className="link" to="/account">
            申込前に最新の利用規約を確認してください
          </A>
        )}
        {offer && !pending && !s.paidThrough && s.me.version === policy && (
          <div>
            <button
              className="link"
              onClick={() => {
                setReason(view?.declined?.reason || "");
                setOpen(true);
              }}
            >
              {view?.declined ? "見送り理由を変更・取り消し" : "今回は利用を見送る"}
            </button>
          </div>
        )}
      </div>
      {open && (
        <Modal title="有料利用を見送る" onClose={() => setOpen(false)} busy={work.working} size="sm">
          <div className="stack">
            <p>
              差し支えなければ理由をお知らせください。事前申込は取り消されますが、無料期間は変わらず、後から有料利用を申し込めます。
            </p>
            <Pick value={reason} change={setReason} label="見送り理由">
              <option value="">理由を選択</option>
              <Options list={declineReasons} />
            </Pick>
            <Message bad text={work.error} />
            <div className="inline end">
              {view?.declined && (
                <button
                  className="btn"
                  disabled={work.working}
                  onClick={() =>
                    work.run(async () => {
                      await act("plan.decline", { clear: true }, "見送りを取り消しました。");
                      setOpen(false);
                    })
                  }
                >
                  見送りを取り消す
                </button>
              )}
              <button
                className="btn primary"
                disabled={!reason || work.working}
                onClick={() =>
                  work.run(async () => {
                    await act("plan.decline", { reason }, "見送り理由を記録しました。");
                    setOpen(false);
                  })
                }
              >
                回答を送る
              </button>
            </div>
          </div>
        </Modal>
      )}
    </Panel>
  );
}
