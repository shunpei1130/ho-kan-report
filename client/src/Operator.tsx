import { useState } from "react";
import { Trash2 } from "lucide-react";
import { longStamp, type Notice } from "@shared/schema";
import { rpc } from "@/lib/queryClient";
import { A, Area, Confirm, Message, Panel, Spinner, Text, useWork, Wordmark } from "./ui";
import { PasswordInput } from "./Entry";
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
type Desk = { contacts: Letter[]; notices: Notice[] };
// A page for whoever runs the service. The key is kept in memory only and is asked again after a reload.
export function Operator() {
  const [key, setKey] = useState(""),
    [desk, setDesk] = useState<Desk | null>(null),
    [draft, setDraft] = useState({ title: "", body: "" }),
    [erasing, setErasing] = useState<Letter | null>(null),
    [done, setDone] = useState("");
  const { working, error, run } = useWork();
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
      <h1>運営者ページ</h1>
      <Message text={done} />
      <Message text={error} bad />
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
