import { useState } from "react";
import { Trash2 } from "lucide-react";
import { longStamp, tiers, stages, dateAt, type Customer, type Notice } from "@shared/schema";
import { rpc } from "@/lib/queryClient";
import { A, Area, Confirm, Message, Modal, Panel, Spinner, Text, useWork, Wordmark } from "./ui";
import { PasswordInput } from "./Entry";
import { Access, Collections, type Office, type Operate } from "./Collections";
import { isPaid, isPending } from "@shared/billing";
import "./public.css";

type Letter = {
  id: string;
  at: string;
  kind: string;
  name: string;
  email: string;
  body: string;
  subject?: string;
  station?: string;
};
type Desk = Office & { contacts: Letter[]; notices: Notice[]; customers: Customer[] };
function Sales({
  rows,
  refresh,
  save,
  office,
  update,
}: {
  rows: Customer[];
  refresh: () => void;
  save: (row: Customer) => Promise<void>;
  office: Office;
  update: Operate;
}) {
  const [filter, setFilter] = useState("全事業所"),
    [q, setQ] = useState(""),
    [edit, setEdit] = useState<Customer | null>(null),
    work = useWork();
  const shown = rows.filter((r) => {
    const l = office.ledgers.find((v) => v.station === r.id);
    if (
      ![r.name, r.contact, r.email, ...r.admins.map((v) => v.email)]
        .join(" ")
        .toLowerCase()
        .includes(q.trim().toLowerCase())
    )
      return false;
    switch (filter) {
      case "全事業所":
        return true;
      case "事前申込あり":
        return !!r.interest;
      case "実務利用の回答あり":
        return r.workConfirmed;
      case "未案内":
        return !l;
      case "入金待ち":
        return l?.invoices.some((v) => isPending(v, dateAt()));
      case "入金あり":
        return l?.invoices.some(isPaid);
      case "見送り":
        return !!l?.declined;
      default:
        return r.stage === filter;
    }
  });
  const applied = rows.filter((r) => r.interest).length;
  return (
    <Panel
      title="営業・顧客管理"
      desc="登録済みの事業所のみ。デモと閉鎖済みの事業所は除いています。"
      actions={
        <button className="btn sm-btn" onClick={refresh}>
          一覧を更新
        </button>
      }
    >
      <div className="stack">
        <div className="sales-counts">
          {[
            ["登録事業所", rows.length],
            ["翌日以降の再利用", rows.filter((r) => r.last > r.created).length],
            ["事前申込", applied],
            ["契約意思を確認", rows.filter((r) => r.stage === "契約意思を確認").length],
          ].map(([k, v]) => (
            <div key={k}>
              <small>{k}</small>
              <b>
                {v} <small>件</small>
              </b>
            </div>
          ))}
        </div>
        <div className="sales-search">
          <input
            type="search"
            aria-label="事業所・担当者を検索"
            placeholder="事業所名・担当者・メールで検索"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <select aria-label="申込・対応状況で絞り込み" value={filter} onChange={(e) => setFilter(e.target.value)}>
            {[
              "全事業所",
              "事前申込あり",
              "実務利用の回答あり",
              "未案内",
              "入金待ち",
              "入金あり",
              "見送り",
              ...stages,
            ].map((f) => (
              <option key={f}>{f}</option>
            ))}
          </select>
        </div>
        <small className="muted">
          {shown.length}件を表示 ・
          ログインは累計（登録時を除く）、患者と指示書は現在の登録数、OCRは今月の成功回数です。事前申込は契約や入金ではありません。
        </small>
        {!shown.length && <p className="none">該当する事業所はありません。</p>}
        {shown.map((r) => (
          <article className="customer" key={r.id}>
            <div className="inline">
              <b>{r.name}</b>
              <span className="tag blue">{r.stage}</span>
              <button
                className="btn sm-btn"
                onClick={() => {
                  work.setError("");
                  setEdit(r);
                }}
              >
                対応を記録
              </button>
            </div>
            <p>
              {r.contact}　{r.email}
            </p>
            <p className="muted">
              登録 {r.created} ・ 無料期限 {r.trial}
              {r.trial < dateAt() ? "（終了）" : ""} ・ {r.plan}
            </p>
            <p className="sales-metrics">
              更新チェック表の保存 {r.batchDays}日　{r.workConfirmed && <b>実務利用の回答あり　</b>}ログイン {r.logins}
              回　患者 {r.patients}名　指示書 {r.orders}件　OCR {r.ocr}回　最終利用 {r.last}
            </p>
            {r.interest ? (
              <p className="sales-applied">
                <b>事前申込あり</b>　{tiers[r.interest.tier].name} ／ {r.interest.cycle}{" "}
                {r.interest.price.toLocaleString("ja-JP")}円（税込）
                <br />
                {r.interest.at} 受付
              </p>
            ) : (
              <p className="muted">事前申込なし</p>
            )}
            {r.memo && <p className="prose">営業メモ：{r.memo}</p>}
            <Access customer={r} office={office} update={update} />
          </article>
        ))}
      </div>
      {edit && (
        <Modal title="対応を記録" busy={work.working} onClose={() => setEdit(null)}>
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              work.run(async () => {
                await save(edit);
                setEdit(null);
              });
            }}
          >
            <b>{edit.name}</b>
            <label className="stack tight">
              対応状況
              <select
                value={edit.stage}
                onChange={(e) => setEdit({ ...edit, stage: e.target.value as Customer["stage"] })}
              >
                {stages.map((f) => (
                  <option key={f}>{f}</option>
                ))}
              </select>
            </label>
            <Area
              title="営業メモ"
              value={edit.memo}
              change={(memo) => setEdit({ ...edit, memo })}
              maxLength={2000}
              rows={5}
              hint="運営者専用です。患者情報は入力しないでください。"
            />
            <Message bad text={work.error} />
            <div className="inline end">
              <button className="btn" type="button" disabled={work.working} onClick={() => setEdit(null)}>
                キャンセル
              </button>
              <button className="btn primary" disabled={work.working}>
                保存する
              </button>
            </div>
          </form>
        </Modal>
      )}
    </Panel>
  );
}
// A page for whoever runs the service. The key is kept in memory only and is asked again after a reload.
export function Operator() {
  const [key, setKey] = useState(""),
    [desk, setDesk] = useState<Desk | null>(null),
    [draft, setDraft] = useState({ title: "", body: "" }),
    [erasing, setErasing] = useState<Letter | null>(null),
    [done, setDone] = useState("");
  const { working, error, run } = useWork();
  const update: Operate = async (params, message) => {
    setDone("");
    setDesk(await rpc<Desk>("/operator", { key, ...params }));
    setDone(message);
  };
  const send = (action: string, extra: object = {}, message = "") =>
    run(async () => {
      setDone("");
      setDesk(await rpc<Desk>("/operator", { key, action, ...extra }));
      setDone(message);
      if (action === "notice") setDraft({ title: "", body: "" });
    });
  if (!desk)
    return (
      <main className="account-page">
        <div className="account-container">
          <Wordmark />
          <div className="account-box">
            <h1>運営者ページ</h1>
            <form
              className="stack"
              onSubmit={(e) => {
                e.preventDefault();
                send("open");
              }}
            >
              <PasswordInput title="運営者キー" autoComplete="off" value={key} change={setKey} autoFocus />
              <Message text={error} bad />
              <button className="btn primary" disabled={working || !key}>
                {working && <Spinner />}
                開く
              </button>
            </form>
          </div>
          <A className="back-home" to="/">
            トップページに戻る
          </A>
        </div>
      </main>
    );
  return (
    <main className="work-main operator">
      <Wordmark />
      <div className="inline">
        <h1>運営者ページ</h1>
        <button
          className="btn sm-btn"
          disabled={working}
          onClick={() => {
            setKey("");
            setDesk(null);
            setDone("");
            setDraft({ title: "", body: "" });
            setErasing(null);
          }}
        >
          閉じる
        </button>
      </div>
      <Message text={done} />
      <Message text={error} bad />
      <Collections office={desk} update={update} />
      <Sales
        rows={desk.customers}
        office={desk}
        update={update}
        refresh={() => send("open")}
        save={async ({ id, version, stage, memo }) => {
          setDesk(await rpc<Desk>("/operator", { key, action: "sales", id, version, stage, memo }));
          setDone("対応状況と営業メモを保存しました。");
        }}
      />
      <Panel title="お知らせの公開" desc="すべての事業所の「お知らせ」に表示されます。">
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            send("notice", draft, "お知らせを公開しました。");
          }}
        >
          <Text
            title="件名"
            req
            maxLength={150}
            value={draft.title}
            change={(title) => setDraft({ ...draft, title })}
          />
          <Area
            title="内容"
            req
            rows={5}
            maxLength={4000}
            value={draft.body}
            change={(body) => setDraft({ ...draft, body })}
          />
          <div className="inline end">
            <button className="btn primary" disabled={working || !draft.title.trim() || !draft.body.trim()}>
              {working && <Spinner />}
              公開する
            </button>
          </div>
        </form>
      </Panel>
      <Panel title="公開中のお知らせ" flush={desk.notices.length > 0}>
        {desk.notices.length ? (
          <ul className="rows flat">
            {desk.notices.map((n) => (
              <li key={n.id}>
                <span>
                  <b>{n.title}</b>
                  <small>{longStamp(n.at)}</small>
                </span>
                <button
                  className="btn sm-btn danger"
                  disabled={working}
                  aria-label={n.title + "を取り下げる"}
                  onClick={() => send("remove", { id: n.id }, "お知らせを取り下げました。")}
                >
                  <Trash2 size={14} />
                  取り下げる
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="none">公開中のお知らせはありません。</p>
        )}
      </Panel>
      <Panel
        title="受け付けた内容"
        desc={`フィードバックとお問い合わせ：${desk.contacts.length}件`}
        flush={desk.contacts.length > 0}
      >
        {desk.contacts.length ? (
          <ul className="rows flat letters">
            {desk.contacts.map((c) => (
              <li key={c.id}>
                <div className="stack tight">
                  <p>
                    <span className="tag blue">{c.kind || "お問い合わせ"}</span> <b>{c.subject || c.name}</b>
                  </p>
                  <p className="prose">{c.body}</p>
                  <small className="muted">
                    {[longStamp(c.at), c.station, c.name, c.email, "受付番号 " + c.id].filter(Boolean).join("・")}
                  </small>
                </div>
                <button
                  className="btn sm-btn danger"
                  disabled={working}
                  aria-label={"受付番号 " + c.id + "を削除"}
                  onClick={() => setErasing(c)}
                >
                  <Trash2 size={14} />
                  削除
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="none">受け付けた内容はありません。</p>
        )}
      </Panel>
      {erasing && (
        <Confirm
          title="受け付けた内容を削除しますか？"
          text={`受付番号 ${erasing.id}（${erasing.name}）を削除します。元に戻せません。`}
          action="削除する"
          danger
          answer={(sure) => {
            setErasing(null);
            if (sure) send("erase", { id: erasing.id }, "受け付けた内容を削除しました。");
          }}
        />
      )}
    </main>
  );
}
