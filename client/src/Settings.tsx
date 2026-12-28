import { useEffect, useRef, useState } from "react";
import { DatabaseBackup, LogOut, Mail, Pencil, Plus, RefreshCw, Trash2, UserPlus } from "lucide-react";
import {
  assignableRoles,
  inviteInput,
  isAdmin,
  kindInput,
  longDate,
  roleNotes,
  span,
  stationInput,
  type Invite,
  type Kind,
  type Member,
  type Role,
} from "@shared/schema";
import {
  A,
  CopyButton,
  F,
  go,
  Message,
  Modal,
  Options,
  PageTitle,
  Panel,
  Pick,
  problemsOf,
  showProblem,
  Spinner,
  Text,
  useDesk,
  useGuard,
  useWork,
} from "./ui";
import { TemplatePanel } from "./Templates";

// ---- Practice ----
function StationPanel() {
  const { s, can, admin, manage, act, ask, notify } = useDesk();
  const { address, phone, fax, email } = s.settings,
    saved = { address, phone, fax, email },
    stored = JSON.stringify(saved);
  const [v, setV] = useState(saved),
    [base, setBase] = useState(stored),
    [errors, setErrors] = useState<Record<string, string>>({});
  const { working, error, run } = useWork();
  const dirty = JSON.stringify(v) !== base;
  useGuard(dirty && !working, true);
  // Follow changes made by a colleague unless something is being typed here.
  useEffect(() => {
    if (dirty) return;
    setV(saved);
    setBase(stored);
  }, [stored]);
  const put = (key: keyof typeof v) => ({
    value: v[key],
    change: (text: string) => {
      setV({ ...v, [key]: text });
      if (errors[key]) setErrors({ ...errors, [key]: "" });
    },
    error: errors[key],
    disabled: !can,
  });
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const r = stationInput.safeParse(v);
    setErrors(r.success ? {} : problemsOf(r.error.issues));
    if (!r.success) return showProblem();
    if (
      stored !== base &&
      !(await ask({
        title: "ほかのスタッフが更新しています",
        text: "この画面を開いたあとに、事業所情報が変更されました。このまま保存すると、相手の変更を上書きします。",
        action: "上書きして保存",
        danger: true,
      }))
    )
      return;
    run(async () => {
      await act("station.save", { value: r.data }, "事業所情報を保存しました。");
      setV(r.data);
      setBase(JSON.stringify(r.data));
    });
  };
  const renew = async () => {
    if (
      await ask({
        title: "事業所IDを再発行しますか？",
        text: "今の事業所IDでは参加できなくなります。すでに参加しているスタッフには影響しません。",
        action: "再発行する",
      })
    )
      await act("station.code", {}, "事業所IDを再発行しました。").catch((e) => notify(e.message, true));
  };
  return (
    <Panel title="事業所情報" desc="依頼文の差出人として使います。">
      <form className="stack" onSubmit={submit} noValidate>
        <div className="grid2">
          <F title="事業所名" req hint={manage && "事業所名は「組織管理」で変更できます。"}>
            <input value={s.settings.name} readOnly />
          </F>
          <div className="field">
            <span className="label" id="station-code">
              事業所ID
            </span>
            {manage ? (
              <div className="with-action">
                <input value={s.code} readOnly aria-labelledby="station-code" />
                <CopyButton text={s.code} />
                {admin && (
                  <button type="button" className="icon-btn" aria-label="事業所IDを再発行" onClick={renew}>
                    <RefreshCw size={16} />
                  </button>
                )}
              </div>
            ) : (
              <input value="事業所管理者のみ確認できます" disabled aria-labelledby="station-code" />
            )}
            {manage && (
              <small>新規登録の画面で入力すると、この事業所に参加できます。関係者以外に知らせないでください。</small>
            )}
          </div>
          <Text title="住所" wide autoComplete="off" {...put("address")} />
          <Text title="電話番号" type="tel" autoComplete="off" {...put("phone")} />
          <Text title="FAX番号" type="tel" autoComplete="off" {...put("fax")} />
          <Text title="メールアドレス" type="email" autoComplete="off" {...put("email")} />
        </div>
        <Message text={error} bad />
        {can && (
          <div className="inline end">
            <button className="btn primary" disabled={working}>
              {working && <Spinner />}
              保存する
            </button>
          </div>
        )}
      </form>
    </Panel>
  );
}

// ---- Staff ----
type Sent = { link: string; email: string; name: string };
function Invited({ sent, close }: { sent: Sent; close: () => void }) {
  const { s } = useDesk();
  const url = window.location.origin + sent.link;
  const mail =
    "mailto:" +
    sent.email.replace(/[?&#%]/g, encodeURIComponent) +
    "?subject=" +
    encodeURIComponent(`【訪看しおり】${s.settings.name}への招待`) +
    "&body=" +
    encodeURIComponent(
      [
        (sent.name || sent.email) + "様",
        "",
        `「${s.settings.name}」の訪看しおりに招待します。`,
        "下のリンクを開いて、アカウントを登録してください。リンクは7日間有効です。",
        "",
        url,
      ].join("\r\n"),
    );
  return (
    <Modal
      title="招待リンクを作成しました"
      onClose={close}
      keep
      foot={
        <button className="btn" onClick={close}>
          閉じる
        </button>
      }
    >
      <div className="stack">
        <p>
          まだ相手には届いていません。{sent.name || sent.email}
          さんに、下のリンクを送ってください。閉じたあとは再表示できませんが、リンクの再発行はできます。
        </p>
        <F title="招待リンク（7日間有効）">
          <input value={url} readOnly onFocus={(e) => e.target.select()} />
        </F>
        <div className="inline">
          <CopyButton text={url} label="リンクをコピー" />
          <a className="btn sm-btn" href={mail}>
            <Mail size={15} />
            メールソフトで送る
          </a>
        </div>
      </div>
    </Modal>
  );
}
function StaffForm({
  named = false,
  done,
  cancel,
}: {
  // The form opened by 「スタッフを追加」 also asks for a name.
  named?: boolean;
  done: (sent: Sent) => void;
  cancel?: () => void;
}) {
  const { act } = useDesk();
  const blank = { name: "", email: "", role: "看護師" as Role };
  const [v, setV] = useState(blank),
    [errors, setErrors] = useState<Record<string, string>>({});
  const { working, error, run } = useWork();
  useGuard(!!(v.name || v.email) && !working);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const r = inviteInput.safeParse(v),
      found = r.success ? {} : problemsOf(r.error.issues);
    if (named && !v.name.trim()) found.name = "氏名を入力してください。";
    setErrors(found);
    if (!r.success || Object.keys(found).length) return showProblem();
    run(async () => {
      const { link } = await act("invite.create", { ...r.data, named });
      setV(blank);
      done({ link: link!, email: r.data.email, name: r.data.name });
    });
  };
  const change = (next: Partial<typeof v>) => {
    setV({ ...v, ...next });
    setErrors({});
  };
  return (
    <form className="stack" onSubmit={submit} noValidate>
      <div className={named ? "grid3" : "grid2"}>
        {named && (
          <Text
            title="氏名"
            req
            autoFocus
            autoComplete="off"
            maxLength={70}
            value={v.name}
            change={(name) => change({ name })}
            error={errors.name}
          />
        )}
        <Text
          title="メールアドレス"
          req
          type="email"
          autoComplete="off"
          value={v.email}
          change={(email) => change({ email })}
          error={errors.email}
        />
        <F title="役割" req hint="役割は後から変更できます。" error={errors.role}>
          <Pick value={v.role} change={(role) => change({ role: role as Role })} label="役割">
            <Options list={assignableRoles} />
          </Pick>
        </F>
      </div>
      <dl className="role-notes">
        {assignableRoles.map((role) => (
          <div key={role}>
            <dt>{role}</dt>
            <dd>{roleNotes[role]}</dd>
          </div>
        ))}
      </dl>
      <Message text={error} bad />
      <div className="inline end">
        <small className="muted">招待リンクを作成します。メールは自動で送信されません。</small>
        {cancel && (
          <button type="button" className="btn" onClick={cancel} disabled={working}>
            キャンセル
          </button>
        )}
        <button className="btn primary" disabled={working}>
          {working ? <Spinner /> : named ? <UserPlus size={16} /> : <Mail size={16} />}
          {named ? "スタッフを追加" : "招待を送信"}
        </button>
      </div>
    </form>
  );
}
function StaffPanel({ add, invited }: { add?: () => void; invited: (sent: Sent) => void }) {
  const { s, admin, manage, act, ask, notify } = useDesk();
  const run = (action: string, data: object, done: string) =>
    act(action, data, done).catch((e) => {
      notify(e.message, true);
      return null;
    });
  const change = async (m: Member, role: Role) => {
    if (
      isAdmin(role) &&
      !(await ask({
        title: m.name + "さんを事業所管理者にしますか？",
        text: roleNotes.事業所管理者,
        action: "変更する",
      }))
    )
      return;
    await run("member.save", { id: m.id, role }, `${m.name}さんの役割を「${role}」に変更しました。`);
  };
  const remove = async (m: Member) => {
    if (
      await ask({
        title: m.name + "さんを削除しますか？",
        text: "この事業所のデータを開けなくなります。登録した患者や指示書は残ります。",
        action: "削除する",
        danger: true,
      })
    )
      await run("member.remove", { id: m.id }, m.name + "さんを削除しました。");
  };
  const renew = async (i: Invite) => {
    const r = await act("invite.renew", { id: i.id }).catch((e) => {
      notify(e.message, true);
    });
    if (r?.link) invited({ link: r.link, email: i.email, name: i.name });
  };
  const withdraw = async (i: Invite) => {
    if (
      await ask({
        title: "招待を取り消しますか？",
        text: (i.name || i.email) + "さんに送った招待リンクは使えなくなります。",
        action: "取り消す",
        danger: true,
      })
    )
      await run("invite.cancel", { id: i.id }, "招待を取り消しました。");
  };
  return (
    <Panel
      id="staff"
      title="スタッフ管理"
      desc="スタッフの追加・削除・役割変更は、事業所管理者のみ行えます。"
      actions={
        add && (
          <button className="btn outline" onClick={add}>
            <UserPlus size={16} />
            スタッフを追加
          </button>
        )
      }
    >
      <div className="stack">
        {admin && (
          <>
            <h3>スタッフを招待</h3>
            <StaffForm done={invited} />
          </>
        )}
        {s.invites.length > 0 && (
          <>
            <h3>招待中のスタッフ</h3>
            <ul className="rows flat boxed">
              {s.invites.map((i) => (
                <li key={i.id}>
                  <span>
                    <b>{i.name || i.email}</b>
                    <small>
                      {[i.name && i.email, i.role, longDate(i.until) + "まで有効"].filter(Boolean).join("・")}
                    </small>
                  </span>
                  {admin && (
                    <span className="inline">
                      <button className="btn sm-btn" onClick={() => renew(i)}>
                        リンクを再発行
                      </button>
                      <button className="btn sm-btn danger" onClick={() => withdraw(i)}>
                        取り消す
                      </button>
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
        <h3>スタッフ一覧</h3>
        <div className="table-wrap boxed">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">氏名</th>
                {manage && <th scope="col">メールアドレス</th>}
                <th scope="col">役割</th>
                <th scope="col">登録日</th>
                {admin && (
                  <th scope="col">
                    <span className="sr-only">操作</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {s.members.map((m) => {
                const other = admin && m.id !== s.me.id;
                return (
                  <tr key={m.id}>
                    <td className="main-cell">
                      <b>{m.name}</b>
                      {m.id === s.me.id && <span className="tag blue">自分</span>}
                      {!m.enabled && <span className="tag open">利用停止中</span>}
                    </td>
                    {manage && <td data-label="メールアドレス">{m.email}</td>}
                    <td data-label="役割">
                      {other ? (
                        <Pick value={m.role} change={(r) => change(m, r as Role)} label={m.name + "さんの役割"}>
                          <Options list={assignableRoles} />
                          {!assignableRoles.includes(m.role as never) && <option value={m.role}>{m.role}</option>}
                        </Pick>
                      ) : (
                        m.role
                      )}
                    </td>
                    <td data-label="登録日">{longDate(m.joined) || "—"}</td>
                    {admin && (
                      <td className="row-actions">
                        {other && !m.enabled && (
                          <button
                            className="btn sm-btn"
                            onClick={() =>
                              run("member.save", { id: m.id, enabled: true }, m.name + "さんの利用を再開しました。")
                            }
                          >
                            利用を再開
                          </button>
                        )}
                        {other && (
                          <button
                            className="btn sm-btn danger"
                            aria-label={m.name + "さんを削除"}
                            onClick={() => remove(m)}
                          >
                            <Trash2 size={14} />
                            削除
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </Panel>
  );
}

// ---- Kinds of instruction ----
function KindForm({ old, close }: { old?: Kind; close: () => void }) {
  const { act } = useDesk();
  const blank = { name: old?.name || "", days: old ? String(old.days) : "" };
  const [v, setV] = useState(blank),
    [errors, setErrors] = useState<Record<string, string>>({});
  const { working, error, run } = useWork();
  useGuard(JSON.stringify(v) !== JSON.stringify(blank) && !working);
  const days = Number(v.days.normalize("NFKC")),
    valid = Number.isInteger(days) && days > 0 && days <= 366;
  const change = (key: "name" | "days") => (text: string) => {
    setV({ ...v, [key]: text });
    setErrors({ ...errors, [key]: "" });
  };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const r = kindInput.safeParse({ id: old?.id ?? -1, name: v.name, days: v.days.trim() ? days : NaN });
    setErrors(r.success ? {} : problemsOf(r.error.issues));
    if (!r.success) return showProblem();
    run(async () => {
      await act("kind.save", { value: r.data }, "指示書種類を保存しました。");
      close();
    });
  };
  return (
    <form className="stack" onSubmit={submit} noValidate>
      <div className="grid2">
        <Text title="種類名" req autoFocus maxLength={100} value={v.name} change={change("name")} error={errors.name} />
        <Text
          title="有効期間（日数）"
          req
          inputMode="numeric"
          maxLength={3}
          value={v.days}
          change={change("days")}
          error={errors.days}
          hint={
            valid && days % 30 === 0
              ? `${span(days)}として、開始日から${days / 30}か月後の前日までを最長とします。`
              : "開始日を1日目として数えます。30の倍数は月数で計算します（180日＝6ヶ月）。"
          }
        />
      </div>
      <Message text={error} bad />
      <div className="inline end">
        <button type="button" className="btn" onClick={close} disabled={working}>
          キャンセル
        </button>
        <button className="btn primary" disabled={working}>
          {working && <Spinner />}
          保存
        </button>
      </div>
    </form>
  );
}
function KindPanel() {
  const { s, can, canDelete, act, ask, notify } = useDesk();
  const [editing, setEditing] = useState<number | null>(null);
  const list = s.kinds.filter((k) => !k.deleted),
    close = () => setEditing(null);
  const remove = async (k: Kind) => {
    if (
      await ask({
        title: "「" + k.name + "」を削除しますか？",
        text: "新しい指示書で選べなくなります。登録済みの指示書はそのまま残ります。",
        action: "削除する",
        danger: true,
      })
    )
      await act("kind.delete", { id: k.id }, "指示書種類を削除しました。").catch((e) => notify(e.message, true));
  };
  return (
    <Panel
      id="kinds"
      title="指示書種類マスタ"
      desc="指示書を登録するときの種類と、最長の有効期間です。"
      flush
      actions={
        can && (
          <button className="btn outline" disabled={editing !== null} onClick={() => setEditing(-1)}>
            <Plus size={16} />
            新規追加
          </button>
        )
      }
    >
      <ul className="rows flat">
        {editing === -1 && (
          <li className="editing">
            <KindForm close={close} />
          </li>
        )}
        {list.map((k) => (
          <li key={k.id} className={editing === k.id ? "editing" : ""}>
            {editing === k.id ? (
              <KindForm old={k} close={close} />
            ) : (
              <>
                <span>
                  <b>{k.name}</b>
                  <small>最長{span(k.days)}</small>
                </span>
                <span className="inline">
                  {can && (
                    <button
                      className="btn sm-btn"
                      disabled={editing !== null}
                      aria-label={k.name + "を編集"}
                      onClick={() => setEditing(k.id)}
                    >
                      <Pencil size={14} />
                      編集
                    </button>
                  )}
                  {canDelete && list.length > 1 && (
                    <button
                      className="btn sm-btn danger"
                      disabled={editing !== null}
                      aria-label={k.name + "を削除"}
                      onClick={() => remove(k)}
                    >
                      <Trash2 size={14} />
                      削除
                    </button>
                  )}
                </span>
              </>
            )}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

// ---- Leaving the practice ----
function Leave({ close }: { close: () => void }) {
  const { s, act, notify, leave } = useDesk();
  const [sure, setSure] = useState(false);
  const { working, error, run } = useWork();
  const others = s.members.filter((m) => m.id !== s.me.id && m.enabled);
  const blocked = s.demo
    ? "デモでは退会できません。"
    : isAdmin(s.me.role) && others.length && !others.some((m) => isAdmin(m.role))
      ? "ほかのスタッフが利用しているため、このままでは退会できません。先に、別のスタッフを事業所管理者に変更してください。"
      : "";
  const submit = () =>
    run(async () => {
      const { signedOut } = await act("station.leave");
      if (signedOut) return leave("事業所から退会しました。");
      notify("事業所から退会しました。");
      await go("/dashboard", { force: true });
    });
  return (
    <Modal
      title="事業所を退会しますか？"
      onClose={close}
      busy={working}
      foot={
        <div className="inline end">
          <button className="btn" onClick={close} disabled={working}>
            {blocked ? "閉じる" : "キャンセル"}
          </button>
          {!blocked && (
            <button className="btn danger-bg" disabled={!sure || working} onClick={submit}>
              {working && <Spinner />}
              退会する
            </button>
          )}
        </div>
      }
    >
      {blocked ? (
        <Message text={blocked} bad />
      ) : (
        <div className="stack">
          <p className="prose">
            {others.length
              ? `退会すると、「${s.settings.name}」のデータにアクセスできなくなります。登録したデータは残り、ほかのスタッフが引き続き利用します。`
              : `「${s.settings.name}」を利用しているのは自分だけです。退会すると事業所が閉鎖され、患者・指示書・依頼文のデータにアクセスできなくなります。閉鎖は取り消せず、データは30日を過ぎると自動で削除されます。必要なデータは、先に「データバックアップ」で保存してください。`}
          </p>
          <label className="check">
            <input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} />
            データにアクセスできなくなることを確認しました
          </label>
          <Message text={error} bad />
        </div>
      )}
    </Modal>
  );
}
export function Settings() {
  const { admin, manage } = useDesk();
  const [adding, setAdding] = useState(false),
    [sent, setSent] = useState<Sent | null>(null),
    [leaving, setLeaving] = useState(false);
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (adding) top.current?.scrollIntoView({ block: "center" });
  }, [adding]);
  return (
    <>
      <PageTitle title="マスタ設定" desc="事業所の情報、スタッフ、依頼文のテンプレート、指示書の種類を管理します。" />
      {adding && (
        <div ref={top}>
          <Panel title="スタッフを追加">
            <StaffForm
              named
              cancel={() => setAdding(false)}
              done={(x) => {
                setAdding(false);
                setSent(x);
              }}
            />
          </Panel>
        </div>
      )}
      <StationPanel />
      <StaffPanel add={admin && !adding ? () => setAdding(true) : undefined} invited={setSent} />
      <TemplatePanel />
      <KindPanel />
      <Panel
        title="データ管理"
        desc="患者と指示書のCSVエクスポート、すべてのデータのJSONバックアップとインポート、バックアップ履歴の確認ができます。"
      >
        {manage ? (
          <A className="btn" to="/backup">
            <DatabaseBackup size={17} />
            データバックアップ
          </A>
        ) : (
          <p className="muted">データバックアップは、事業所管理者のみ利用できます。</p>
        )}
      </Panel>
      <Panel
        title="危険な操作"
        className="danger-zone"
        desc="事業所を退会すると、事業所のデータにアクセスできなくなります。"
      >
        <button className="btn danger" onClick={() => setLeaving(true)}>
          <LogOut size={16} />
          事業所を退会する
        </button>
      </Panel>
      {sent && <Invited sent={sent} close={() => setSent(null)} />}
      {leaving && <Leave close={() => setLeaving(false)} />}
    </>
  );
}
