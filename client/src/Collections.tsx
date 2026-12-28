import { useState } from "react";
import { billStatus, billingTerms, funnel, isPaid, payDays } from "@shared/billing";
import {
  dateAt,
  declineReasons,
  tiers,
  type Bank,
  type BillingConfig,
  type Customer,
  type Invoice,
  type Ledger,
  type Seller,
} from "@shared/schema";
import { csvText } from "@shared/csv";
import { saveText } from "@/lib/queryClient";
import { Message, Modal, Panel, Text, useWork } from "./ui";
import { money } from "./Billing";

export type Office = { config?: BillingConfig; ledgers: Ledger[] };
export type Operate = (data: object, done: string) => Promise<void>;
type DialogProps = { close: () => void; update: Operate };

function Issuer({ config, update, close }: DialogProps & { config?: BillingConfig }) {
  const [seller, setSeller] = useState<Seller>(
    config?.seller ?? { name: "", owner: "", address: "", tel: "", email: "" },
  );
  const [bank, setBank] = useState<Bank>(
    config?.bank ?? { bank: "", branch: "", kind: "普通", number: "", holder: "" },
  );
  const [agree, setAgree] = useState(false),
    work = useWork();
  const sellerField = (k: keyof Seller, title: string, type = "text") => (
    <Text
      title={title}
      type={type}
      maxLength={k === "address" || k === "email" ? 160 : k === "tel" ? 22 : 80}
      value={seller[k]}
      req
      change={(v) => {
        setSeller({ ...seller, [k]: v });
        setAgree(false);
      }}
    />
  );
  const bankField = (k: keyof Bank, title: string) => (
    <Text
      title={title}
      maxLength={k === "number" ? 7 : 80}
      req
      value={bank[k]}
      inputMode={k === "number" ? "numeric" : undefined}
      pattern={k === "number" ? "[0-9]{7}" : undefined}
      change={(v) => {
        setBank({ ...bank, [k]: v });
        setAgree(false);
      }}
    />
  );
  return (
    <Modal title="請求元と振込先の設定" onClose={close} busy={work.working} keep>
      <form
        className="stack bill"
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault();
          if (agree)
            work.run(async () => {
              await update(
                { action: "issuer", version: config?.version ?? 0, seller, bank, agree },
                "請求元を保存しました。営業・顧客管理から対象を指定してください。",
              );
              close();
            });
        }}
      >
        <p className="note">
          保存だけでは請求を開始しません。変更すると新規受付は全事業所で停止します。発行済みの請求書は変更されません。
        </p>
        <h3>販売事業者</h3>
        {sellerField("name", "事業者名")}
        {sellerField("owner", "販売責任者")}
        {sellerField("address", "所在地")}
        <div className="bill-two">
          {sellerField("tel", "電話番号", "tel")}
          {sellerField("email", "問い合わせ先メール", "email")}
        </div>
        <h3>請求書に載せる振込先</h3>
        <p className="muted">振込専用の情報だけを入力します。銀行のログイン情報や暗証番号は入力しないでください。</p>
        <div className="bill-two">
          {bankField("bank", "金融機関名")}
          {bankField("branch", "支店名")}
        </div>
        <div className="bill-two">
          <label className="field">
            <span className="label">口座種別</span>
            <select
              value={bank.kind}
              onChange={(e) => {
                setBank({ ...bank, kind: e.target.value as Bank["kind"] });
                setAgree(false);
              }}
            >
              <option>普通</option>
              <option>当座</option>
            </select>
          </label>
          {bankField("number", "口座番号（半角7桁）")}
        </div>
        {bankField("holder", "口座名義（カナ）")}
        <div className="stack tight bill-terms">
          <b>案内する販売条件</b>
          {tiers.slice(1).map((t) => (
            <p key={t.name}>
              {t.name}：月額{money(t.monthly)} ／ 年額{money(t.annual)}（税込）
            </p>
          ))}
          <p>支払期限は発行日の{payDays}日後です。適格請求書の発行には対応していません。</p>
          {Object.values(billingTerms).map((v) => (
            <p key={v}>{v}</p>
          ))}
        </div>
        <label className="sales-option">
          <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
          <span>販売権限があり、販売条件・請求元・振込先と、申込者への表示内容を確認しました。</span>
        </label>
        <Message text={work.error} bad />
        <div className="inline end">
          <button type="button" className="btn" disabled={work.working} onClick={close}>
            閉じる
          </button>
          <button className="btn primary" disabled={!agree || work.working}>
            請求元を保存
          </button>
        </div>
      </form>
    </Modal>
  );
}

function Approval({
  customer,
  config,
  ledger,
  update,
  close,
}: DialogProps & { customer: Customer; config: BillingConfig; ledger?: Ledger }) {
  const active = ledger?.config === config.version;
  const [account, setAccount] = useState(
    customer.admins.find((m) => m.id === ledger?.account)?.id ?? customer.admins[0]?.id ?? "",
  );
  const [agree, setAgree] = useState(false),
    work = useWork();
  return (
    <Modal title={active ? "新規受付の停止" : "有料申込を許可"} onClose={close} busy={work.working}>
      <form
        className="stack bill"
        onSubmit={(e) => {
          e.preventDefault();
          if (agree)
            work.run(async () => {
              await update(
                {
                  action: "offer",
                  id: customer.id,
                  account,
                  version: ledger?.version ?? 0,
                  config: config.version,
                  enable: !active,
                  agree,
                },
                active
                  ? "新規受付を停止しました。発行済みの請求書は引き続き有効です。"
                  : "指定した管理者のプラン管理で有料申込を受け付けます。メールは自動送信されません。",
              );
              close();
            });
        }}
      >
        <b>{customer.name}</b>
        {active ? (
          <p>発行済みの請求書と入金済みの利用期間はそのまま残ります。新しい申込だけを停止します。</p>
        ) : (
          <>
            <label className="field">
              <span className="label">有料申込を受け付ける管理者</span>
              <select
                value={account}
                onChange={(e) => {
                  setAccount(e.target.value);
                  setAgree(false);
                }}
              >
                {customer.admins.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}（{m.email}）
                  </option>
                ))}
              </select>
            </label>
            <p>
              請求元：{config.seller.name} ／ {config.bank.bank} {config.bank.branch}（末尾
              {config.bank.number.slice(-4)}）
            </p>
            <p>{billingTerms.scope}</p>
            <p className="note">
              登録メールは自動検証していません。電話や面談で本人と権限を確認してから許可してください。担当者変更時は過去の請求書も新しい担当者が閲覧できます。
            </p>
          </>
        )}
        <label className="sales-option">
          <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
          <span>
            {active
              ? "この事業所の新規受付を停止します。"
              : "本人・申込権限・提供範囲を確認し、この担当者に限り実際の請求書払いを受け付けます。"}
          </span>
        </label>
        <Message text={work.error} bad />
        <div className="inline end">
          <button type="button" className="btn" onClick={close} disabled={work.working}>
            キャンセル
          </button>
          <button className="btn primary" disabled={!agree || work.working || (!active && !account)}>
            {active ? "受付を停止する" : "この担当者に許可する"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function Access({ customer, office, update }: { customer: Customer; office: Office; update: Operate }) {
  const [open, setOpen] = useState(false);
  const ledger = office.ledgers.find((l) => l.station === customer.id),
    config = office.config;
  const active = !!config && config.version === ledger?.config;
  const recipient = customer.admins.find((a) => a.id === ledger?.account);
  return (
    <div className="stack tight">
      <div className="inline">
        <span className={"tag " + (active && recipient ? "valid" : "")}>
          {active ? (recipient ? "有料申込可" : "担当者の再設定が必要") : ledger ? "受付停止" : "未案内"}
        </span>
        {active && recipient && <span>{recipient.email}</span>}
        {ledger && <span>初回許可 {ledger.offeredAt.slice(0, 10)}</span>}
        {ledger?.seenAt && <span>料金閲覧 {ledger.seenAt.slice(0, 10)}</span>}
        {config && (
          <button className="btn sm-btn" onClick={() => setOpen(true)}>
            {active ? "新規受付を停止" : "有料申込を許可"}
          </button>
        )}
      </div>
      {active && recipient && (
        <details>
          <summary className="link">担当者に送る案内文</summary>
          <p className="note">
            訪看しおりの有料利用について、請求書払いの準備ができました。ご登録の管理者アカウントでプラン管理（
            {window.location.origin}
            /plan）を開くと、料金と利用条件をご確認いただけます。申込を確定するまでは料金がかかりません。今回は見送る場合も同じ画面で理由をお知らせいただけます。実務で使えるのは個人を特定できない作業期限と人数の集計に限ります。
          </p>
        </details>
      )}
      {ledger?.declined && <p>見送り理由：{ledger.declined.reason}</p>}
      {ledger?.invoices[0] && (
        <p>
          直近の請求：{ledger.invoices[0].id} ／ {billStatus(ledger.invoices[0], dateAt())}
        </p>
      )}
      {open && config && <Approval {...{ customer, ledger, config, update }} close={() => setOpen(false)} />}
    </div>
  );
}

function Match({ ledger, invoice: v, close, update }: DialogProps & { ledger: Ledger; invoice: Invoice }) {
  const refund = isPaid(v),
    kind = refund ? "返金" : "入金";
  const [amount, setAmount] = useState(""),
    [day, setDay] = useState(""),
    [ref, setRef] = useState(""),
    [agree, setAgree] = useState(false),
    work = useWork();
  const latest = !refund && v.due < dateAt() ? v.due : dateAt();
  return (
    <Modal title={kind + "の照合"} onClose={close} keep busy={work.working}>
      <form
        className="stack bill"
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault();
          if (agree)
            work.run(async () => {
              await update(
                {
                  action: refund ? "refund" : "receive",
                  id: ledger.station,
                  invoice: v.id,
                  amount: Number(amount),
                  day,
                  ref,
                  agree,
                  version: ledger.version,
                },
                refund ? "返金を記録し、利用期間と集計に反映しました。" : "入金を記録し、有料の利用枠を反映しました。",
              );
              close();
            });
        }}
      >
        <div className="bill-total">
          <div>
            <b>{v.buyer}</b>
            <small>{v.id}</small>
          </div>
          <strong>{money(v.price)}</strong>
        </div>
        <p>
          {v.name} ／ {v.email}
          <br />
          {tiers[v.tier].name}・{v.cycle} ／ 支払期限 {v.due}
          <br />
          {v.bank.bank}　{v.bank.branch}　口座末尾 {v.bank.number.slice(-4)}
        </p>
        <p className="note">
          {refund
            ? "銀行での全額返金が完了した後に記録してください。ここで送金は行いません。"
            : "振込の申告だけでは登録しないでください。通帳や明細で振込人・番号・実際の着金額を確認してください。"}
        </p>
        <div className="bill-two">
          <Text
            title={refund ? "返金日" : "着金日"}
            req
            type="date"
            min={v.paid?.day || v.at.slice(0, 10)}
            max={latest}
            value={day}
            change={(v) => {
              setDay(v);
              setAgree(false);
            }}
          />
          <Text
            title={kind + "額（円）"}
            type="number"
            req
            inputMode="numeric"
            min="1"
            step="1"
            value={amount}
            change={(v) => {
              setAmount(v);
              setAgree(false);
            }}
          />
        </div>
        <Text
          title="明細の照合番号"
          req
          minLength={4}
          maxLength={60}
          value={ref}
          change={(v) => {
            setRef(v);
            setAgree(false);
          }}
          hint="取引ごとに固有の番号を半角英数字とハイフンで入力。番号がない場合は入出金日と通帳の行番号などを使います。氏名や口座番号は不要です。"
        />
        <label className="sales-option">
          <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
          <span>銀行の取引明細と請求内容を照合し、全額の{kind}を確認しました。</span>
        </label>
        <Message text={work.error} bad />
        <div className="inline end">
          <button className="btn" type="button" disabled={work.working} onClick={close}>
            キャンセル
          </button>
          <button className={"btn " + (refund ? "danger-bg" : "primary")} disabled={!agree || work.working}>
            {kind}確認を記録する
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function Collections({ office, update }: { office: Office; update: Operate }) {
  const { config, ledgers } = office,
    today = dateAt(),
    info = funnel(ledgers, today);
  const [editing, setEditing] = useState(false),
    [current, setCurrent] = useState<{ ledger: Ledger; invoice: Invoice } | null>(null);
  const [q, setQ] = useState(""),
    [filter, setFilter] = useState("すべて");
  const rows = ledgers
    .flatMap((ledger) => ledger.invoices.map((v) => ({ ledger, v, status: billStatus(v, today) })))
    .sort((a, b) => b.v.at.localeCompare(a.v.at));
  const shown = rows.filter(
    ({ v, status }) =>
      (filter === "すべて" || status === filter) &&
      [v.buyer, v.id, v.email].join(" ").toLowerCase().includes(q.trim().toLowerCase()),
  );
  const exportCSV = () =>
    saveText(
      "shiori-collections-" + today + ".csv",
      csvText([
        [
          "請求番号",
          "請求先",
          "発行日時",
          "プラン",
          "支払い",
          "金額（税込）",
          "支払期限",
          "状態",
          "着金日",
          "確認日時",
          "利用開始",
          "利用終了",
          "返金日",
          "照合番号",
          "同意規約",
          "申込時の保存日数",
          "申込時の実務利用の回答",
          "事業所識別子",
        ],
        ...shown.map(({ ledger, v, status }) => [
          v.id,
          v.buyer,
          v.at,
          tiers[v.tier].name,
          v.cycle,
          v.price,
          v.due,
          status,
          v.paid?.day,
          v.paid?.at,
          v.paid?.start,
          v.paid?.end,
          v.refunded?.day,
          ledger.matches
            .filter((m) => m.invoice === v.id)
            .map((m) => m.kind + ":" + m.ref)
            .join(" / "),
          v.terms,
          v.daysAtOrder,
          v.workAtOrder ? "あり" : "未回答",
          ledger.station,
        ]),
      ]),
      "text/csv;charset=utf-8",
    );
  return (
    <>
      <Panel
        title="請求書払い"
        actions={
          <button className="btn sm-btn" onClick={() => setEditing(true)}>
            {config ? "請求元を変更" : "請求元を設定"}
          </button>
        }
      >
        <div className="stack tight">
          {config ? (
            <p>
              {config.seller.name} ／ {config.bank.bank} {config.bank.branch}　口座末尾 {config.bank.number.slice(-4)}
            </p>
          ) : (
            <p>
              <b>受付停止中</b>　請求元と振込先が未設定です。
            </p>
          )}
          <p className="muted">
            設定後、「営業・顧客管理」で本人確認が済んだ管理者に許可してください。許可だけでは請求されません。振込先は申込確定後に表示します。
          </p>
        </div>
      </Panel>
      <Panel
        title="有料転換の結果"
        desc="有料申込を許可した事業所の累計。受付停止・閉鎖後も含み、デモと事前申込だけの事業所を除きます。"
      >
        <div className="stack">
          <div className="sales-counts">
            {[
              ["申込を許可", info.offered],
              ["料金を閲覧", info.seen],
              ["請求書を発行", info.ordered],
              ["入金あり", info.paid],
              ["入金率", info.rate],
              ["チェック表利用後の入金", info.usedBeforePayment],
              ["2回以上入金", info.renewed],
              ["見送り", info.declined],
            ].map(([key, value]) => (
              <div key={key}>
                <small>{key}</small>
                <b>
                  {value}
                  {typeof value === "number" && <small> 件</small>}
                </b>
              </div>
            ))}
          </div>
          <div className="stack tight">
            <p>
              <b>チェック表を試した事業所の入金率　{info.rateAfterUse}</b> （{info.usedBeforePayment} / {info.tried}
              事業所）
            </p>
            <p>
              <b>実務利用を申告した事業所の入金率　{info.rateAfterWork}</b> （{info.workPaid} / {info.workTotal}事業所）
            </p>
            <p>申込前に2日以上保存し、入金した事業所　{info.repeatUsePaid}件</p>
            <details>
              <summary className="link">
                初回の入金プラン　スタンダード {info.standard}件 ／ 無制限 {info.unlimited}件
              </summary>
              {info.firstPayments.map((row) => (
                <p key={row.name + row.cycle}>
                  {row.name}・{row.cycle} {money(row.amount)}　{row.count}件
                </p>
              ))}
            </details>
            {info.declined > 0 && (
              <p>
                見送り理由　
                {declineReasons
                  .map((reason) => ({
                    reason,
                    count: ledgers.filter((l) => l.declined?.reason === reason && !l.invoices.some(isPaid)).length,
                  }))
                  .filter((r) => r.count)
                  .map((r) => r.reason + " " + r.count + "件")
                  .join(" ／ ")}
              </p>
            )}
          </div>
          <p className="sales-metrics">
            累計入金額（返金控除後） <b>{money(info.amount)}</b>　返金 {money(info.refunds)}　入金待ち {info.pending}件
          </p>
          <small className="muted">
            入金率は「返金を除く入金事業所数 ÷
            申込を許可した事業所数」です。チェック表の利用は1回以上の保存、実務利用は保存後の管理者の任意回答で判定します。入金があれば最初の有効な申込時点、なければ現在の利用状況を使います。
          </small>
        </div>
      </Panel>
      {!!rows.length && (
        <Panel
          title="請求と入金の照合"
          actions={
            <button className="btn sm-btn" onClick={exportCSV} disabled={!shown.length}>
              表示中の明細をCSV出力
            </button>
          }
        >
          <div className="stack bill">
            <div className="sales-search">
              <input
                aria-label="請求番号・宛名を検索"
                placeholder="請求番号・宛名・メールで検索"
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
              <select aria-label="入金状況" value={filter} onChange={(e) => setFilter(e.target.value)}>
                {["すべて", "入金待ち", "期限切れ", "入金確認済み", "返金済み", "取消済み"].map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
            </div>
            {!shown.length && <p className="none">該当する明細はありません。</p>}
            {shown.map(({ ledger, v, status }) => (
              <article className="bill-row stack tight" key={v.id}>
                <div className="inline">
                  <span className={"tag " + (isPaid(v) ? "valid" : status === "入金待ち" ? "soon" : "")}>{status}</span>
                  <b>
                    {v.buyer}　{money(v.price)}
                  </b>
                  <span>{v.id}</span>
                </div>
                <p>
                  {tiers[v.tier].name}・{v.cycle} ／ {v.at.slice(0, 10)}発行 ／ 支払期限 {v.due}
                </p>
                <p className="muted">
                  {v.name} ／ {v.email}
                </p>
                {v.paid && (
                  <p>
                    着金 {v.paid.day} ／ 利用期間 {v.paid.start} 〜 {v.paid.end}
                  </p>
                )}
                {v.refunded && <p>返金 {v.refunded.day}</p>}
                {ledger.matches
                  .filter((m) => m.invoice === v.id)
                  .map((m) => (
                    <small key={m.ref}>
                      {m.at} {m.kind}確認 ／ 照合番号 {m.ref}
                    </small>
                  ))}
                {!v.cancelled &&
                  !v.refunded &&
                  (v.paid ? ledger.invoices.find(isPaid)?.id === v.id : ledger.invoices[0]?.id === v.id) && (
                    <div>
                      <button className="btn sm-btn" onClick={() => setCurrent({ ledger, invoice: v })}>
                        {v.paid ? "全額返金を記録" : status === "期限切れ" ? "期限内の着金を照合" : "入金を照合"}
                      </button>
                    </div>
                  )}
              </article>
            ))}
          </div>
        </Panel>
      )}
      {editing && <Issuer {...{ config, update }} close={() => setEditing(false)} />}
      {current && <Match {...current} update={update} close={() => setCurrent(null)} />}
    </>
  );
}
