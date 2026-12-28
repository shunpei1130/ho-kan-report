import { useRef, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ArrowRight, Download, FileJson, GitMerge, Pencil, Plus, ScanSearch, Search, Upload } from "lucide-react";
import {
  auditActions,
  auditTargets,
  consentKinds,
  duplicates,
  isAdmin,
  livePatients,
  longDate,
  longStamp,
  trialDays,
  type AuditItem,
  type ConsentItem,
  type LogPage,
  type Patient,
} from "@shared/schema";
import { rpc } from "@/lib/queryClient";
import {
  Advice,
  CopyButton,
  errMsg,
  F,
  Loading,
  Message,
  Modal,
  Options,
  PageTitle,
  Pager,
  Panel,
  PatientPicker,
  personLine,
  Pick,
  Row,
  Spinner,
  Text,
  useDesk,
  useGuard,
  useWork,
} from "./ui";
import { enterStation } from "./Shell";

// ---- Organization ----
function NameForm({
  title,
  value,
  save,
  close,
}: {
  title: string;
  value: string;
  save: (v: string) => Promise<unknown>;
  close: () => void;
}) {
  const [name, setName] = useState(value);
  const { working, error, run, setError } = useWork();
  return (
    <Modal title={title + "を変更"} size="sm" onClose={close} busy={working} keep={name !== value}>
      <form
        className="stack"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return setError(title + "を入力してください。");
          run(async () => {
            await save(name.trim());
            close();
          });
        }}
      >
        <Text title={title} req autoFocus maxLength={100} value={name} change={setName} />
        <Message text={error} bad />
        <div className="inline end">
          <button type="button" className="btn" onClick={close} disabled={working}>
            キャンセル
          </button>
          <button className="btn primary" disabled={working}>
            {working && <Spinner />}
            保存する
          </button>
        </div>
      </form>
    </Modal>
  );
}
function StationForm({ close }: { close: () => void }) {
  const { act } = useDesk();
  const [v, setV] = useState({ name: "", address: "", phone: "" }),
    [missing, setMissing] = useState("");
  const { working, error, run } = useWork();
  const dirty = !!(v.name || v.address || v.phone);
  useGuard(dirty && !working);
  const put = (key: keyof typeof v) => ({
    value: v[key],
    change: (text: string) => {
      setV({ ...v, [key]: text });
      setMissing("");
    },
  });
  return (
    <Modal title="事業所を追加" onClose={close} busy={working} keep={dirty}>
      <form
        className="stack"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (!v.name.trim()) return setMissing("事業所名を入力してください。");
          run(async () => {
            await act("org.add", v, `「${v.name.trim()}」を追加しました。`);
            close();
          });
        }}
      >
        <p>
          患者、指示書、スタッフ、プランは事業所ごとに分かれます。追加した事業所の管理者は自分になり、登録から
          {trialDays}
          日間は無料で使えます。
        </p>
        <Text title="事業所名" req autoFocus maxLength={100} error={missing} {...put("name")} />
        <Text title="住所" maxLength={180} autoComplete="off" {...put("address")} />
        <Text title="電話番号" type="tel" maxLength={180} autoComplete="off" {...put("phone")} />
        <Message text={error} bad />
        <div className="inline end">
          <button type="button" className="btn" onClick={close} disabled={working}>
            キャンセル
          </button>
          <button className="btn primary" disabled={working}>
            {working ? <Spinner /> : <Plus size={16} />}
            事業所を追加
          </button>
        </div>
      </form>
    </Modal>
  );
}
export function Organization() {
  const { s, admin, act, notify } = useDesk();
  const [adding, setAdding] = useState(false),
    [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const org = s.org!;
  const mine = (id: string) => s.mine.find((m) => m.id === id);
  const people = org.stations.flatMap((st) => st.people.map((m) => ({ ...m, at: st.id, place: st.name })));
  return (
    <>
      <PageTitle title="組織管理" badge="管理者" desc="組織情報と、事業所・メンバーを管理します。">
        {admin && (
          <button className="btn primary" onClick={() => setAdding(true)}>
            <Plus size={17} />
            事業所を追加
          </button>
        )}
      </PageTitle>
      <Panel
        title="組織情報"
        actions={
          admin && (
            <button className="btn sm-btn" onClick={() => setRenaming({ id: "", name: org.name })}>
              <Pencil size={14} />
              組織名を変更
            </button>
          )
        }
      >
        <dl className="facts">
          <Row name="組織名">{org.name}</Row>
          <Row name="登録日">{longDate(org.createdAt)}</Row>
          <Row name="事業所数">{org.stations.length}か所</Row>
          <Row name="メンバー数">{new Set(people.map((m) => m.id)).size}名</Row>
        </dl>
      </Panel>
      <Panel title="事業所一覧" desc="事業所IDは、スタッフが新規登録で事業所に参加するときに使います。" flush>
        <ul className="rows flat">
          {org.stations.map((st) => (
            <li key={st.id} className="place">
              <span>
                <b>{st.name}</b>
                {st.id === s.station && <span className="tag blue">表示中</span>}
                <small>
                  {[st.address, st.people.length ? "メンバー" + st.people.length + "名" : ""]
                    .filter(Boolean)
                    .join("・") || "住所は未登録です"}
                </small>
              </span>
              {st.code && (
                <span className="with-action">
                  <input value={st.code} readOnly aria-label={st.name + "の事業所ID"} />
                  <CopyButton text={st.code} />
                </span>
              )}
              <span className="inline">
                {admin && isAdmin(mine(st.id)?.role || "") && (
                  <button
                    className="btn sm-btn"
                    aria-label={st.name + "の名前を変更"}
                    onClick={() => setRenaming({ id: st.id, name: st.name })}
                  >
                    <Pencil size={14} />
                    名前を変更
                  </button>
                )}
                {st.id !== s.station && mine(st.id) && (
                  <button
                    className="btn sm-btn"
                    aria-label={st.name + "を開く"}
                    onClick={() => enterStation(st.id).catch((e) => notify(errMsg(e), true))}
                  >
                    開く
                    <ArrowRight size={14} />
                  </button>
                )}
              </span>
            </li>
          ))}
        </ul>
      </Panel>
      <Panel title="メンバー一覧" desc="スタッフの招待や役割の変更は、「マスタ設定」のスタッフ管理で行います。" flush>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">氏名</th>
                <th scope="col">メールアドレス</th>
                {org.stations.length > 1 && <th scope="col">事業所</th>}
                <th scope="col">役割</th>
                <th scope="col">登録日</th>
              </tr>
            </thead>
            <tbody>
              {people.map((m) => (
                <tr key={m.at + m.id}>
                  <td className="main-cell">
                    <b>{m.name}</b>
                    {m.id === s.me.id && <span className="tag blue">自分</span>}
                    {!m.enabled && <span className="tag open">利用停止中</span>}
                  </td>
                  <td data-label="メールアドレス">{m.email}</td>
                  {org.stations.length > 1 && <td data-label="事業所">{m.place}</td>}
                  <td data-label="役割">{m.role}</td>
                  <td data-label="登録日">{longDate(m.joined) || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
      {adding && <StationForm close={() => setAdding(false)} />}
      {renaming && (
        <NameForm
          title={renaming.id ? "事業所名" : "組織名"}
          value={renaming.name}
          close={() => setRenaming(null)}
          save={(name) =>
            renaming.id
              ? act("org.rename", { id: renaming.id, name }, "事業所名を変更しました。")
              : act("org.save", { name }, "組織名を変更しました。")
          }
        />
      )}
    </>
  );
}

// ---- Backup ----
// The hosted server accepts requests of up to 4.5 MB.
const importLimit = 4.2 * 1024 * 1024;
type BackupFile = Record<"patients" | "orders" | "requests" | "templates" | "kinds", any[]> & {
  app: string;
  exportedAt: string;
};
async function readBackup(file: File): Promise<BackupFile> {
  let data: any;
  try {
    data = JSON.parse((await file.text()).replace(/^\uFEFF/, ""));
  } catch {
    throw Error("ファイルを読み取れません。「JSONバックアップをダウンロード」で保存したファイルを選択してください。");
  }
  if (data?.app !== "訪看しおり" || !Array.isArray(data.patients) || !Array.isArray(data.orders))
    throw Error("訪看しおりのバックアップファイルを選択してください。");
  const list = (key: string): any[] => (Array.isArray(data[key]) ? data[key] : []);
  const next: BackupFile = {
    app: data.app,
    exportedAt: String(data.exportedAt || ""),
    patients: list("patients"),
    orders: list("orders"),
    requests: list("requests"),
    templates: list("templates"),
    kinds: list("kinds"),
  };
  if (new Blob([JSON.stringify(next)]).size > importLimit)
    throw Error("ファイルが大きすぎるため、この画面からは復元できません。上限は約4MBです。");
  return next;
}
export function Backup() {
  const { s, admin, act, ask, download } = useDesk();
  const [chosen, setChosen] = useState<{ name: string; data: BackupFile } | null>(null),
    [busy, setBusy] = useState(""),
    [done, setDone] = useState("");
  const { working, error, run } = useWork();
  const input = useRef<HTMLInputElement>(null);
  const save = async (type: string) => {
    setBusy(type);
    await download(type);
    setBusy("");
  };
  const choose = (file?: File) => {
    if (input.current) input.current.value = "";
    if (!file) return;
    setChosen(null);
    setDone("");
    run(async () => setChosen({ name: file.name, data: await readBackup(file) }));
  };
  const restore = async () => {
    if (
      !chosen ||
      !(await ask({
        title: "バックアップから復元しますか？",
        text: "同じ記録は、ファイルの内容で上書きします。ファイルにない記録は、そのまま残ります。\n復元する前の状態には戻せません。必要であれば、先にJSONバックアップを保存してください。",
        action: "復元する",
        danger: true,
      }))
    )
      return;
    run(async () => {
      const { info } = await act("backup.import", { backup: chosen.data, file: chosen.name });
      setChosen(null);
      setDone(info || "データを復元しました。");
    });
  };
  const d = chosen?.data;
  return (
    <>
      <PageTitle title="データバックアップ" badge="管理者" desc="事業所のデータをバックアップします。" />
      <div className="split even level">
        <Panel title="CSVエクスポート" desc="患者と指示書のデータをCSV形式でダウンロードします。">
          <div className="stack">
            <p className="muted micro">患者と指示書の2つのCSVを、1つのZIPファイルにまとめます。</p>
            <div>
              <button className="btn" disabled={!!busy} onClick={() => save("csv")}>
                {busy === "csv" ? <Spinner /> : <Download size={16} />}
                CSVエクスポート
              </button>
            </div>
          </div>
        </Panel>
        <Panel title="JSONバックアップ" desc="すべてのデータをJSON形式でダウンロードします。">
          <div className="stack">
            <p className="muted micro">
              患者、指示書、依頼文、テンプレート、指示書種類を保存します。原本の写真やPDFは含まれません。
            </p>
            <div>
              <button className="btn" disabled={!!busy} onClick={() => save("backup")}>
                {busy === "backup" ? <Spinner /> : <Download size={16} />}
                JSONバックアップをダウンロード
              </button>
            </div>
          </div>
        </Panel>
      </div>
      <Panel title="JSONインポート" desc="JSONファイルからデータを復元します。">
        <div className="stack">
          <Message text={done} />
          {admin ? (
            <>
              <input
                ref={input}
                type="file"
                hidden
                accept=".json,application/json"
                aria-label="JSONファイルを選択"
                onChange={(e) => choose(e.target.files?.[0])}
              />
              <div className="inline">
                <button className="btn" disabled={working} onClick={() => input.current?.click()}>
                  <FileJson size={16} />
                  JSONファイルを選択
                </button>
                <button className="btn primary" disabled={!chosen || working} onClick={restore}>
                  {working ? <Spinner /> : <Upload size={16} />}
                  インポート
                </button>
              </div>
              {chosen && d ? (
                <div className="message">
                  <span>
                    {chosen.name}
                    {d.exportedAt && "（" + longStamp(d.exportedAt) + "に保存）"}
                    {`\n患者${d.patients.length}名・指示書${d.orders.length}件・依頼文${d.requests.length}件・テンプレート${d.templates.length}件`}
                  </span>
                </div>
              ) : (
                <p className="muted micro">
                  同じ記録は上書きし、ファイルにない記録はそのまま残します。原本の写真やPDFは復元されません。
                </p>
              )}
              <Message text={error} bad />
            </>
          ) : (
            <p className="muted">閲覧のみの期間は、データを復元できません。</p>
          )}
        </div>
      </Panel>
      <Panel title="バックアップ履歴" flush={s.backups.length > 0}>
        {s.backups.length ? (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">日時</th>
                  <th scope="col">種類</th>
                  <th scope="col">内容</th>
                  <th scope="col">ファイル名</th>
                  <th scope="col">ユーザー</th>
                </tr>
              </thead>
              <tbody>
                {s.backups.map((x) => (
                  <tr key={x.id}>
                    <td className="main-cell">{longStamp(x.at)}</td>
                    <td data-label="種類">{x.kind}</td>
                    <td data-label="内容">{x.detail}</td>
                    <td data-label="ファイル名">{x.file}</td>
                    <td data-label="ユーザー">{x.by}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="none">まだバックアップ履歴がありません。</p>
        )}
      </Panel>
    </>
  );
}

// ---- Logs ----
const blankQuery = { action: "", target: "", user: "", from: "", to: "" };
function Log<T extends AuditItem | ConsentItem>({
  type,
  title,
  desc,
  empty,
  columns,
}: {
  type: "audit" | "consent";
  title: string;
  desc: string;
  empty: string;
  columns: [string, (row: T) => string][];
}) {
  const { download, s } = useDesk();
  const [draft, setDraft] = useState(blankQuery),
    [query, setQuery] = useState({ ...blankQuery, page: 1 }),
    [bad, setBad] = useState(""),
    [saving, setSaving] = useState(false);
  const log = useQuery<LogPage<T>>({
    queryKey: ["/log", type, s.station, query],
    queryFn: () => rpc("/log", { type, ...query }),
    placeholderData: keepPreviousData,
  });
  const put = (key: keyof typeof blankQuery) => ({
    value: draft[key],
    change: (text: string) => {
      setDraft({ ...draft, [key]: text });
      setBad("");
    },
  });
  const all = <option value="">すべて</option>;
  const data = log.data;
  return (
    <>
      <PageTitle title={title} badge="管理者" desc={desc} />
      <Panel>
        <form
          className="log-filter"
          onSubmit={(e) => {
            e.preventDefault();
            if (draft.from && draft.to && draft.from > draft.to)
              return setBad("終了日には、開始日以降の日付を選択してください。");
            const next = { ...draft, page: 1 };
            if (JSON.stringify(next) === JSON.stringify(query)) log.refetch();
            else setQuery(next);
          }}
        >
          <F title={type === "audit" ? "操作種別" : "同意種別"}>
            <Pick {...put("action")}>
              {all}
              <Options list={type === "audit" ? auditActions : consentKinds} />
            </Pick>
          </F>
          {type === "audit" && (
            <F title="対象">
              <Pick {...put("target")}>
                {all}
                <Options list={auditTargets} />
              </Pick>
            </F>
          )}
          <F title="ユーザー">
            <Pick {...put("user")}>
              {all}
              {data?.users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </Pick>
          </F>
          <Text title="開始日" type="date" max="2099-12-31" {...put("from")} />
          <Text title="終了日" type="date" max="2099-12-31" {...put("to")} />
          <div className="inline">
            <button className="btn primary" disabled={log.isFetching}>
              {log.isFetching ? <Spinner /> : <Search size={16} />}
              検索
            </button>
            <button
              type="button"
              className="btn"
              disabled={saving || !data?.count}
              onClick={async () => {
                setSaving(true);
                const { page: _page, ...applied } = query;
                await download(type, { query: applied });
                setSaving(false);
                log.refetch();
              }}
            >
              {saving ? <Spinner /> : <Download size={16} />}
              CSVエクスポート
            </button>
          </div>
        </form>
        <Message text={bad} bad />
      </Panel>
      <Panel flush>
        {!data ? (
          log.isError ? (
            <div className="panel-body">
              <Message text={errMsg(log.error)} bad />
            </div>
          ) : (
            <Loading />
          )
        ) : (
          <>
            <div className="table-wrap">
              <table className="table log">
                <thead>
                  <tr>
                    {columns.map(([name]) => (
                      <th scope="col" key={name}>
                        {name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((row, i) => (
                    <tr key={row.at + i}>
                      {columns.map(([name, show], at) => (
                        <td key={name} data-label={at ? name : undefined} className={at ? undefined : "main-cell"}>
                          {show(row) || "—"}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!data.rows.length && <p className="none">{empty}</p>}
            <div className="list-foot">
              <Pager
                page={data.page}
                pages={data.pages}
                count={data.count}
                setPage={(page) => setQuery({ ...query, page })}
              />
            </div>
          </>
        )}
      </Panel>
    </>
  );
}
export const AuditLog = () => (
  <Log<AuditItem>
    key="audit"
    type="audit"
    title="監査ログ"
    desc="スタッフの操作履歴を確認します。"
    empty="監査ログはありません。"
    columns={[
      ["日時", (r) => longStamp(r.at)],
      ["ユーザー", (r) => r.name],
      ["操作", (r) => r.action],
      ["対象", (r) => r.target],
      ["詳細", (r) => r.detail],
    ]}
  />
);
export const ConsentLog = () => (
  <Log<ConsentItem>
    key="consent"
    type="consent"
    title="同意ログ"
    desc="利用規約とプライバシーポリシーへの同意履歴を確認します。"
    empty="同意ログはありません。"
    columns={[
      ["日時", (r) => longStamp(r.at)],
      ["ユーザー", (r) => r.name],
      ["同意種別", (r) => r.kind],
      ["バージョン", (r) => r.version],
      ["IPアドレス", (r) => r.ip],
    ]}
  />
);

// ---- Merging the same patient registered twice ----
const compared: [string, (p: Patient) => string][] = [
  ["フリガナ", (p) => p.kana],
  ["生年月日", (p) => personLine(p)],
  ["性別", (p) => p.sex],
  ["状態", (p) => p.status],
  ["電話番号", (p) => p.phone],
  ["住所", (p) => p.address],
  ["登録日", (p) => longDate(p.createdAt)],
];
export function Merge() {
  const { s, admin, act, ask } = useDesk();
  const [found, setFound] = useState(false),
    [from, setFrom] = useState(""),
    [to, setTo] = useState(""),
    [done, setDone] = useState("");
  const { working, error, run } = useWork();
  const people = livePatients(s);
  const person = (id: string) => people.find((p) => p.id === id);
  const a = person(from),
    b = person(to);
  const count = (list: { patient: string; deleted?: boolean }[], id: string) =>
    list.filter((x) => x.patient === id && !x.deleted).length;
  const groups = found ? duplicates(s.patients) : [];
  const set = (role: "from" | "to", id: string) => {
    setDone("");
    if (role === "from") {
      setFrom(id);
      if (id === to) setTo("");
    } else {
      setTo(id);
      if (id === from) setFrom("");
    }
  };
  // With two candidates, choosing one side settles the other as well.
  const pick = (role: "from" | "to", id: string, ids: string[]) => {
    set(role, id);
    const other = ids.length === 2 ? ids.find((x) => x !== id)! : "";
    if (other) (role === "from" ? setTo : setFrom)(other);
  };
  const missing = !b ? "統合先の患者を選択してください。" : !a ? "統合元の患者を選択してください。" : "";
  const merge = async () => {
    if (
      !a ||
      !b ||
      !(await ask({
        title: "患者を統合しますか？",
        text: `統合元：${a.name}（${longDate(a.birth) || "生年月日未登録"}）\n統合先：${b.name}（${longDate(b.birth) || "生年月日未登録"}）\n\n統合元の指示書${count(s.orders, a.id)}件、依頼文${count(s.requests, a.id)}件、メモ${a.memos.length}件を統合先に移します。統合元の患者は一覧に表示されなくなります。この操作は元に戻せません。`,
        action: "統合する",
        danger: true,
      }))
    )
      return;
    run(async () => {
      await act("patient.merge", { from: a.id, to: b.id });
      setFrom("");
      setTo("");
      setDone(`${a.name}さんの記録を、統合先の${b.name}さんにまとめました。`);
    });
  };
  return (
    <>
      <PageTitle title="重複患者統合" badge="管理者" desc="重複して登録された患者を、1名にまとめます。" />
      <Panel
        title="重複候補の検出"
        desc="氏名、フリガナ、生年月日のうち、2つ以上が一致する患者を探します。"
        actions={
          <button
            className="btn outline"
            onClick={() => {
              setFound(true);
              setDone("");
            }}
          >
            <ScanSearch size={16} />
            重複候補を検出
          </button>
        }
      >
        {!found ? (
          <p className="none">「重複候補を検出」を押すと、結果がここに表示されます。</p>
        ) : groups.length ? (
          <div className="stack">
            {groups.map((g) => (
              <div key={g.key} className="stack tight">
                <h3>{g.reason}</h3>
                <ul className="rows flat boxed">
                  {g.ids.map((id) => {
                    const p = person(id)!;
                    return (
                      <li key={id}>
                        <span>
                          <b>{p.name}</b>
                          <small>
                            {p.kana}・{personLine(p)}・指示書{count(s.orders, id)}件・{longDate(p.createdAt)}登録
                          </small>
                        </span>
                        {admin && (
                          <span className="chips" role="group" aria-label={p.name + "の扱い"}>
                            <button aria-pressed={from === id} onClick={() => pick("from", id, g.ids)}>
                              統合元
                            </button>
                            <button aria-pressed={to === id} onClick={() => pick("to", id, g.ids)}>
                              統合先（残す）
                            </button>
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        ) : (
          <p className="none" role="status">
            重複候補が見つかりませんでした。
          </p>
        )}
      </Panel>
      <Panel title="統合手順">
        <ol className="steps">
          {[
            ["候補の選択", "重複候補を検出するか、下の欄から患者を選びます。"],
            ["統合元の選択", "まとめたあとに一覧から外す患者を「統合元」にします。"],
            ["確認", "統合元と統合先の内容を見比べ、同じ患者であることを確かめます。"],
            ["実行", "「統合する」を押すと、指示書や依頼文が統合先に移ります。"],
          ].map(([name, text], i) => (
            <li key={name}>
              <span className="step-no" aria-hidden="true">
                {i + 1}
              </span>
              <span>
                <b>{name}</b>
                <small>{text}</small>
              </span>
            </li>
          ))}
        </ol>
      </Panel>
      <Panel title="患者の統合">
        <div className="stack">
          <Message text={done} />
          <div className="grid2">
            <PatientPicker
              title="統合元"
              value={from}
              change={(id) => set("from", id)}
              all
              exclude={to}
              hint="統合後は一覧に表示されなくなります。"
            />
            <PatientPicker
              title="統合先"
              value={to}
              change={(id) => set("to", id)}
              all
              exclude={from}
              hint="この患者に記録をまとめます。空欄の項目は、統合元の内容で補います。"
            />
          </div>
          {a && b && (
            <>
              <Advice
                list={[
                  a.birth && b.birth && a.birth !== b.birth
                    ? "生年月日が異なります。別の患者でないか確認してください。"
                    : "",
                  a.sex !== b.sex && ![a.sex, b.sex].includes("未回答")
                    ? "性別が異なります。別の患者でないか確認してください。"
                    : "",
                ].filter(Boolean)}
              />
              <div className="table-wrap boxed">
                <table className="compare">
                  <thead>
                    <tr>
                      <th scope="col">項目</th>
                      <th scope="col">統合元：{a.name}</th>
                      <th scope="col">統合先：{b.name}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[
                      ...compared,
                      ["指示書", (p: Patient) => count(s.orders, p.id) + "件"] as const,
                      ["依頼文", (p: Patient) => count(s.requests, p.id) + "件"] as const,
                    ].map(([name, show]) => (
                      <tr key={name}>
                        <th scope="row">{name}</th>
                        <td>{show(a) || "—"}</td>
                        <td>{show(b) || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
          <Message text={error} bad />
          <div className="inline end">
            {missing && (
              <small className="muted" id="merge-missing">
                {missing}
              </small>
            )}
            <button
              className="btn primary"
              disabled={!!missing || working || !admin}
              aria-describedby={missing ? "merge-missing" : undefined}
              onClick={merge}
            >
              {working ? <Spinner /> : <GitMerge size={16} />}
              統合する
            </button>
          </div>
        </div>
      </Panel>
    </>
  );
}
