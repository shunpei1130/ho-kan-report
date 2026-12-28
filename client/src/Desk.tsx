import { useEffect, useState, type ReactNode } from "react";
import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  Bell,
  BookOpen,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  ClipboardList,
  CloudUpload,
  FilePlus2,
  FileText,
  FolderOpen,
  History,
  House,
  LogOut,
  Menu,
  Paperclip,
  PenLine,
  Plus,
  RefreshCw,
  RotateCcw,
  ScanLine,
  Send,
  Settings2,
  Trash2,
  UserRound,
  Users,
  X,
} from "lucide-react";
import {
  activeOrders,
  clean,
  due,
  days,
  jp,
  kinds,
  labels,
  limitInfo,
  nice,
  noticeId,
  patientStates,
  phase,
  stages,
  tiers,
  type Order,
  type Patient,
  type Letter,
} from "@shared/schema";
import {
  Blank,
  errMsg,
  F,
  Filter,
  Find,
  go,
  Message,
  Modal,
  Options,
  PageTitle,
  Row,
  Status,
  Step,
  useDesk,
  Wordmark,
} from "./ui";
import { historyOnly } from "@shared/schema";

const nav = [
  ["/app", "指示書一覧", ClipboardList],
  ["/app/patients", "患者台帳", Users],
  ["/app/letters", "更新依頼", Send],
  ["/app/notices", "通知", Bell],
  ["/app/trash", "ごみ箱", Trash2],
  ["/app/settings", "設定", Settings2],
  ["/app/help", "使い方", CircleHelp],
] as const;
export function Desk({
  path,
  logout,
  children,
  banner,
  clearBanner,
}: {
  path: string;
  logout: () => void;
  children: ReactNode;
  banner: { text: string; bad: boolean } | null;
  clearBanner: () => void;
}) {
  const { s, can, show, reload, ask, notify } = useDesk();
  const [menu, setMenu] = useState(false),
    [busy, setBusy] = useState(false);
  const unread = due(s, s.today).filter((o) => !s.seen.includes(noticeId(o, s.today))).length;
  const parts = path.split("/"),
    active = parts[2] ? "/app/" + parts[2] : "/app";
  const count = limitInfo(s);
  const exit = async () => {
    if (
      await ask(
        s.demo
          ? "登録なしでデモに戻れます。同じブラウザでは、変更したデモの内容が残ります。"
          : "次回はログインが必要です。",
        "ログアウト",
        false,
        "ログアウトしますか？",
      )
    )
      logout();
  };
  useEffect(() => {
    setMenu(false);
  }, [path]);
  useEffect(() => {
    const listen = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenu(false);
    };
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  }, []);
  return (
    <div className="desk">
      {menu && <button className="side-shade" aria-label="メニューを閉じる" onClick={() => setMenu(false)} />}
      <aside className={"side " + (menu ? "opened" : "")}>
        <div className="side-logo">
          <Wordmark desk onClick={() => setMenu(false)} />
          <button className="icon-btn handheld" aria-label="メニューを閉じる" onClick={() => setMenu(false)}>
            <X size={19} />
          </button>
        </div>
        <a href="#/app/settings" className="station-name" title={s.settings.name}>
          <House size={16} />
          <span>
            {s.settings.name.endsWith("ステーション") ? (
              <>
                {s.settings.name.slice(0, -6)}
                <wbr />
                <span className="station-suffix">ステーション</span>
              </>
            ) : (
              s.settings.name
            )}
          </span>
          <ChevronRight size={14} />
        </a>
        <nav aria-label="業務メニュー">
          {nav.map(([ref, title, Icon], i) => (
            <a
              key={ref}
              href={"#" + ref}
              className={(active === ref ? "selected" : "") + (i === 4 ? " nav-cont" : "")}
              onClick={() => setMenu(false)}
            >
              <Icon size={18} strokeWidth={1.8} />
              <span>{title}</span>
              {i === 3 && !!unread && <b>{unread}</b>}
            </a>
          ))}
        </nav>
        <div className="side-lower">
          <a className="usage" href="#/app/settings/plan">
            <span className="line-between">
              <b>{tiers[s.settings.tier].name}</b>
              <ChevronRight size={14} />
            </span>
            <span>
              登録患者 {count.used} / {isFinite(count.max) ? count.max : "上限なし"} 名
            </span>
            {isFinite(count.max) && <progress max={count.max} value={count.used} />}
          </a>
          <div className="user-block">
            <div className="user-initial">{s.me.name[0]}</div>
            <a href="#/app/settings/account">
              <b>{s.me.name}</b>
              <small>{s.me.role}</small>
            </a>
            <button
              type="button"
              className="icon-btn"
              onClick={exit}
              aria-label="ログアウト"
              title="ログアウト"
            >
              <LogOut size={17} />
            </button>
          </div>
          <a className="to-service" href="#/">
            <ArrowLeft size={14} />
            サービス紹介に戻る
          </a>
        </div>
      </aside>
      <div className="main-frame">
        <header className="work-header">
          <div className="inline">
            <button aria-label="メニューを開く" className="icon-btn handheld" onClick={() => setMenu(true)}>
              <Menu size={22} />
            </button>
            <div className="handheld">
              <Wordmark desk />
            </div>
            <div className="desktop-only inline">
              <span className="mode">{s.demo ? "デモ" : "検証版"}</span>
              <span className="muted micro">実在の患者情報は入力しないでください。</span>
            </div>
          </div>
          <div className="inline actions">
            <time className="desktop-only micro muted">
              {nice(s.today)}（{"日月火水木金土"[new Date(s.today).getUTCDay()]}）
            </time>
            <button
              type="button"
              className="icon-btn"
              aria-label="最新の情報に更新"
              title="最新の情報に更新"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await reload();
                  notify("最新の情報に更新しました");
                } catch (e) {
                  notify(errMsg(e), true);
                } finally {
                  setBusy(false);
                }
              }}
            >
              <RefreshCw size={17} className={busy ? "spin" : ""} />
            </button>
            <a aria-label="通知を確認" href="#/app/notices" className="icon-btn notice-link">
              <Bell size={19} />
              {!!unread && <span />}
            </a>
            {s.demo && (
              <a href="#/register" className="btn outline sm-btn desktop-only">
                新規登録
                <ArrowRight size={15} />
              </a>
            )}
          </div>
        </header>
        <div className="mobile-disclaimer handheld">
          {s.demo ? "デモ" : "検証版"}：架空のデータだけでお試しください。
          {s.demo && (
            <a className="link" href="#/register">
              新規登録
            </a>
          )}
        </div>
        <main className="work-main" id="work-main">
          {historyOnly(s, s.today) && (
            <div className="advice period-ended">
              利用期間が終了しました。台帳と依頼履歴は閲覧のみ可能です。
              {s.me.role === "管理者" ? (
                <a className="link" href="#/app/settings/plan">
                  プランを選んで再開
                </a>
              ) : (
                "再開は管理者にご相談ください。"
              )}
            </div>
          )}
          {banner && (
            <div className="inline-notice">
              <Message text={banner.text} bad={banner.bad} />
              <button aria-label="お知らせを閉じる" className="icon-btn" onClick={clearBanner}>
                <X size={16} />
              </button>
            </div>
          )}
          {active === "/app/patients" ? (
            parts[3] ? (
              <PatientDetail id={parts[3]} />
            ) : (
              <Patients />
            )
          ) : active === "/app/letters" ? (
            <Letters />
          ) : active === "/app/notices" ? (
            <Notifications />
          ) : active === "/app/trash" ? (
            <Trash />
          ) : active === "/app/settings" || active === "/app/help" ? (
            children
          ) : (
            <OrderIndex />
          )}
        </main>
      </div>
      <nav className="mobile-nav" aria-label="クイックメニュー">
        {nav.slice(0, 4).map(([ref, name, Icon], i) => (
          <a key={ref} className={active === ref ? "selected" : ""} href={"#" + ref}>
            <Icon size={20} />
            {["指示書", "患者", "更新依頼", "通知"][i]}
          </a>
        ))}
        <button onClick={() => setMenu(true)} aria-label="その他のメニュー">
          <Menu size={20} />
          その他
        </button>
      </nav>
    </div>
  );
}
function OrderIndex() {
  const { s, can, show } = useDesk();
  const [query, setQuery] = useState(""),
    [type, setType] = useState(""),
    [status, setStatus] = useState(""),
    [sort, setSort] = useState("期限が近い順"),
    [tab, setTab] = useState("all");
  const orders = activeOrders(s);
  const map = new Map(s.patients.map((p) => [p.id, p]));
  const stats = [
    ["all", "管理中"],
    ["late", "期限切れ"],
    ["soon", "期限間近"],
    ["ok", "有効"],
    ["future", "開始前"],
    ["closed", "終了"],
  ];
  const matches = (o: Order, x: string) => {
    const { key } = phase(o, s.settings, s.today);
    return x === "all" ? key !== "closed" : key === x;
  };
  const req = (o: Order) => s.letters.find((l) => l.order === o.id)?.stage || "未依頼";
  const q = clean(query);
  const list = orders
    .filter((o) => {
      const p = map.get(o.patient)!;
      return (
        matches(o, tab) &&
        (!type || kinds[o.kind] === type) &&
        (!status || req(o) === status) &&
        (!q ||
          clean([p.name, p.kana, p.number, o.clinic, o.doctor, o.assignee, p.clinic].join(" ")).includes(q))
      );
    })
    .sort((a, b) =>
      sort === "患者名順"
        ? clean(map.get(a.patient)!.kana || map.get(a.patient)!.name).localeCompare(
            clean(map.get(b.patient)!.kana || map.get(b.patient)!.name),
            "ja",
          )
        : sort === "期限が遠い順"
          ? b.end.localeCompare(a.end)
          : a.end.localeCompare(b.end),
    );
  const filtered = !!(query || type || status || sort !== "期限が近い順");
  return (
    <>
      <PageTitle title="指示書一覧" desc="指示期間と更新依頼の状況を確認できます。">
        {can && (
          <>
            <button className="btn" onClick={() => show({ kind: "order", ai: true })}>
              <ScanLine size={17} />
              AIで読み取る
            </button>
            <button className="btn primary" onClick={() => show({ kind: "order" })}>
              <Plus size={17} />
              指示書を登録
            </button>
          </>
        )}
      </PageTitle>
      <div className="panel">
        <div className="line-tabs">
          {stats.map(([key, label]) => (
            <button
              onClick={() => setTab(key)}
              aria-pressed={tab === key}
              className={tab === key ? "on" : ""}
              key={key}
            >
              {label}
              <b className={key}>{orders.filter((o) => matches(o, key)).length}</b>
            </button>
          ))}
        </div>
        <div className="filters">
          <Find value={query} onChange={setQuery} />
          <Filter first="すべての種類" value={type} change={setType} options={kinds} />
          <Filter first="依頼状況" value={status} change={setStatus} options={stages} />
          {filtered && (
            <button
              className="link reset-filters"
              onClick={() => {
                setQuery("");
                setStatus("");
                setType("");
                setSort("期限が近い順");
              }}
            >
              条件を解除
            </button>
          )}
        </div>
        <div className="list-scale">
          <span>{list.length}件の指示書</span>
          <label className="sort">
            並び順
            <select aria-label="並び順" value={sort} onChange={(e) => setSort(e.target.value)}>
              <Options list={["期限が近い順", "期限が遠い順", "患者名順"]} />
            </select>
          </label>
        </div>
        {list.length ? (
          <OrderRows orders={list} />
        ) : (
          <Blank
            title={!orders.length ? "まだ指示書がありません" : "該当する指示書はありません"}
            info={
              orders.length ? "表示条件を変えてみてください。" : "患者の登録と指示書の登録は同時に行えます。"
            }
          >
            {can && !orders.length && (
              <button className="btn primary" onClick={() => show({ kind: "order" })}>
                <FilePlus2 size={16} />
                最初の指示書を登録
              </button>
            )}
          </Blank>
        )}
      </div>
      <div className="page-hint">
        <CalendarClock size={15} />
        <span>
          期限間近と判定する日数は
          <a href="#/app/settings/notify" className="link">
            通知設定
          </a>
          で変更できます。必ず原本と照合してください。
        </span>
      </div>
    </>
  );
}
export function OrderRows({ orders, small = false }: { orders: Order[]; small?: boolean }) {
  const { s, show, can } = useDesk();
  return (
    <div className={"ledger " + (small ? "subledger" : "")}>
      <div className="ledger-head">
        {!small && <span>患者名</span>}
        <span>指示書の種類・医療機関</span>
        <span>指示期間</span>
        <span>期限</span>
        <span>更新依頼</span>
        <span />
      </div>
      {orders.map((o) => {
        const p = s.patients.find((x) => x.id === o.patient)!;
        const last = s.letters.find((l) => l.order === o.id);
        return (
          <div key={o.id} className="ledger-row">
            {!small && (
              <div className="who">
                <a href={"#/app/patients/" + p.id} className="item-name">
                  {p.name}
                </a>
                <small>{p.number || p.kana || p.status}</small>
              </div>
            )}
            <div className="what">
              <button className="title-btn" onClick={() => show({ kind: "detail", id: o.id })}>
                {kinds[o.kind]}
                {o.files.length > 0 && <Paperclip size={13} aria-label="原本あり" />}
              </button>
              <small>{o.clinic || p.clinic || "医療機関未登録"}</small>
            </div>
            <button className="period" onClick={() => show({ kind: "detail", id: o.id })}>
              <small>{nice(o.start)} 〜</small>
              <b>{nice(o.end)}</b>
            </button>
            <div className="when">
              <Status order={o} />
            </div>
            <div className="stage">
              {can || last ? (
                <button
                  aria-label={p.name + "の依頼状況"}
                  onClick={() => show({ kind: "letter", id: o.id, letter: last?.id, viewOnly: !can })}
                >
                  <Step name={last?.stage || "未依頼"} />
                </button>
              ) : (
                <Step name="未依頼" />
              )}
            </div>
            <button
              className="icon-btn more"
              onClick={() => show({ kind: "detail", id: o.id })}
              aria-label={p.name + "の指示書を開く"}
            >
              <ChevronRight size={18} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
function Patients() {
  const { s, can, show, download } = useDesk();
  const [q, setQ] = useState(""),
    [status, setStatus] = useState("");
  const all = s.patients.filter((p) => !p.deleted);
  const list = all
    .filter(
      (p) =>
        (!status || p.status === status) &&
        clean([p.name, p.kana, p.number, p.clinic, p.doctor, p.phone, p.disease].join(" ")).includes(
          clean(q),
        ),
    )
    .sort((a, b) => (a.kana || a.name).localeCompare(b.kana || b.name, "ja"));
  return (
    <>
      <PageTitle title="患者台帳" desc={"登録患者 " + all.length + "名"}>
        {can && (
          <>
            <button className="btn" onClick={() => show({ kind: "csv" })}>
              <CloudUpload size={17} />
              一括取込
            </button>
            <button className="btn primary" onClick={() => show({ kind: "patient" })}>
              <Plus size={17} />
              患者を登録
            </button>
          </>
        )}
      </PageTitle>
      <div className="panel">
        <div className="filters">
          <Find value={q} onChange={setQ} hint="患者名・患者番号・担当医で検索" />
          <Filter first="すべての状態" value={status} change={setStatus} options={patientStates} />
          {(q || status) && (
            <button
              className="link reset-filters"
              onClick={() => {
                setStatus("");
                setQ("");
              }}
            >
              条件を解除
            </button>
          )}
          {can && !!list.length && (
            <button
              className="link on-right"
              onClick={() => download("patients", "", { ids: list.map((p) => p.id) })}
            >
              <ArrowDownToLine size={15} />
              CSV出力
            </button>
          )}
        </div>
        <div className="list-scale">{list.length}名を表示</div>
        {list.length ? (
          <div className="patients-list">
            <div className="ledger-head">
              <span>患者名・番号</span>
              <span>生年月日</span>
              <span>医療機関・担当医</span>
              <span>状態</span>
              <span>管理中</span>
              <span />
            </div>
            {list.map((p) => (
              <a className="ledger-row" href={"#/app/patients/" + p.id} key={p.id}>
                <div className="who">
                  <b>{p.name}</b>
                  <small>{[p.number, p.kana].filter(Boolean).join(" ・ ")}</small>
                </div>
                <div className="dob">
                  {p.birth ? nice(p.birth) : "生年月日未登録"}
                  <small>{jp(p.birth)}</small>
                </div>
                <div className="what">
                  {p.clinic || "医療機関未登録"}
                  <small>{p.doctor}</small>
                </div>
                <div className="when">
                  <span className={"tag " + (p.status === "介入中" ? "green" : "gray")}>{p.status}</span>
                </div>
                <span className="stage">
                  {s.orders.filter((o) => o.patient === p.id && !o.deleted && !o.closed).length}件
                </span>
                <ChevronRight className="more" size={17} />
              </a>
            ))}
          </div>
        ) : (
          <Blank
            title={all.length ? "条件に合う患者がいません" : "患者台帳は空です"}
            info={
              all.length
                ? "検索条件を見直してください。"
                : "手入力のほか、保険証などの読み取り、CSV・TSVでの一括取込ができます。"
            }
          />
        )}
      </div>
    </>
  );
}
function PatientDetail({ id }: { id: string }) {
  const { s, can, show, ask, act, notify } = useDesk();
  const [tab, setTab] = useState("現在・次回");
  const p = s.patients.find((p) => p.id === id && !p.deleted);
  if (!p)
    return (
      <Blank title="患者が見つかりません">
        <a className="link" href="#/app/patients">
          台帳に戻る
        </a>
      </Blank>
    );
  const orders = activeOrders(s)
    .filter((o) => o.patient === p.id)
    .sort((a, b) => b.end.localeCompare(a.end));
  const past = (o: Order) => o.closed || o.end < s.today;
  const shown = orders.filter((o) => past(o) === (tab === "過去"));
  const requests = s.letters.filter((l) => orders.some((o) => o.id === l.order));
  const remove = async () => {
    if (
      !(await ask(
        p.name + "さんと、関連する指示書・依頼履歴を非表示にします。ごみ箱から復元できます。",
        "ごみ箱へ移動",
        true,
      ))
    )
      return;
    try {
      await act("patientTrash", { id, deleted: true }, "患者をごみ箱に移動しました");
      go("/app/patients");
    } catch (e) {
      notify(errMsg(e), true);
    }
  };
  return (
    <>
      <a href="#/app/patients" className="crumb">
        <ArrowLeft size={15} />
        患者台帳
      </a>
      <PageTitle title={p.name + " さん"} desc={[p.kana, p.number].filter(Boolean).join("　")}>
        {can && (
          <>
            <button className="btn" onClick={() => show({ kind: "patient", id: p.id })}>
              <PenLine size={15} />
              患者情報を編集
            </button>
            <button className="btn primary" onClick={() => show({ kind: "order", patient: id })}>
              <Plus size={16} />
              指示書を登録
            </button>
          </>
        )}
      </PageTitle>
      <div className="stack">
        <section className="panel pad">
          <div className="section-heading">
            <h2>基本情報</h2>
            <span className={"tag " + (p.status === "介入中" ? "green" : "gray")}>{p.status}</span>
          </div>
          <dl className="facts">
            <Row name="生年月日">{p.birth ? nice(p.birth) + "（" + jp(p.birth) + "）" : ""}</Row>
            <Row name="性別">{p.sex}</Row>
            <Row name="電話番号">{p.phone}</Row>
            <Row name="連絡先">{p.contact}</Row>
            <Row name="住所">{p.address}</Row>
            <Row name="主な疾患">{p.disease}</Row>
            <Row name="医療機関">{p.clinic}</Row>
            <Row name="担当医">{p.doctor}</Row>
            <Row name="医療機関FAX">{p.fax}</Row>
          </dl>
        </section>
        <section className="panel">
          <div className="line-tabs">
            {["現在・次回", "過去", "更新依頼", "患者メモ"].map((t, i) => (
              <button key={t} className={tab === t ? "on" : ""} onClick={() => setTab(t)}>
                {t}
                <b>
                  {
                    [
                      orders.filter((o) => !past(o)).length,
                      orders.filter(past).length,
                      requests.length,
                      p.memos.length,
                    ][i]
                  }
                </b>
              </button>
            ))}
          </div>
          {tab === "更新依頼" ? (
            <RequestRows rows={requests} />
          ) : tab === "患者メモ" ? (
            <div className="pad stack">
              {can && (
                <div>
                  <button className="btn sm-btn" onClick={() => show({ kind: "memo", patient: p.id })}>
                    <Plus size={16} />
                    メモを追加
                  </button>
                </div>
              )}
              {!p.memos.length && <Blank title="まだメモはありません" />}
              {p.memos.map((m) => (
                <article key={m.id} className="memo-item">
                  <div className="line-between">
                    <div className="inline">
                      <span className={"tag " + (m.category === "注意" ? "red" : "blue")}>{m.category}</span>
                      <small className="muted">
                        {m.at} ・ {m.author}
                      </small>
                    </div>
                    {can && (
                      <button
                        className="link micro"
                        onClick={() => show({ kind: "memo", id: m.id, patient: p.id })}
                      >
                        編集
                      </button>
                    )}
                  </div>
                  <p className="prose">{m.body}</p>
                </article>
              ))}
            </div>
          ) : shown.length ? (
            <>
              <OrderRows orders={shown} small />
              {shown.map((o) => (
                <div className="patient-order-note" key={o.id}>
                  <div className="line-between">
                    <b>
                      {labels[o.kind]} ・ {nice(o.end)}まで
                    </b>
                    {o.files.length ? (
                      <button className="link" onClick={() => show({ kind: "view", id: o.id })}>
                        <Paperclip size={14} />
                        原本 {o.files.length}件
                      </button>
                    ) : (
                      <span className="muted">原本なし</span>
                    )}
                  </div>
                  <p className="prose">{o.summary || "要約未登録"}</p>
                </div>
              ))}
            </>
          ) : (
            <Blank title={tab + "の指示書はありません"} />
          )}
        </section>
        {can && (
          <div>
            <button className="link danger micro" onClick={remove}>
              <Trash2 size={14} />
              患者をごみ箱に移動
            </button>
          </div>
        )}
      </div>
    </>
  );
}
function Letters() {
  const { s, can, show } = useDesk();
  const [q, setQ] = useState(""),
    [status, setStatus] = useState("");
  const [choose, setChoose] = useState(false);
  const orders = activeOrders(s);
  const list = s.letters.filter(
    (l) =>
      orders.some((o) => o.id === l.order) &&
      (!status || l.stage === status) &&
      clean([l.patientName, l.clinic, l.doctor, l.owner, l.subject].join(" ")).includes(clean(q)),
  );
  return (
    <>
      <PageTitle title="更新依頼" desc="医師への依頼内容と、返送後の対応を記録します。">
        {can && (
          <>
            <a className="btn" href="#/app/settings/templates">
              <FileText size={16} />
              テンプレート
            </a>
            <button className="btn primary" onClick={() => setChoose(true)}>
              <Plus size={17} />
              依頼書を作成
            </button>
          </>
        )}
      </PageTitle>
      <div className="panel">
        <div className="filters">
          <Find value={q} onChange={setQ} hint="患者名・医療機関・担当者で検索" />
          <Filter first="すべての状況" options={stages} value={status} change={setStatus} />
          {(q || status) && (
            <button
              className="link reset-filters"
              onClick={() => {
                setStatus("");
                setQ("");
              }}
            >
              条件を解除
            </button>
          )}
        </div>
        <div className="list-scale">{list.length}件の依頼書</div>
        <RequestRows rows={list} />
      </div>
      {choose && (
        <ChooseOrder
          done={(o) => {
            setChoose(false);
            if (o) show({ kind: "letter", id: o.id });
          }}
        />
      )}
    </>
  );
}
function ChooseOrder({ done }: { done: (o?: Order) => void }) {
  const { s } = useDesk();
  const [q, setQ] = useState("");
  const list = activeOrders(s)
    .map((o) => ({ o, p: s.patients.find((p) => p.id === o.patient)! }))
    .filter(({ p, o }) => clean(p.name + p.kana + o.clinic + kinds[o.kind]).includes(clean(q)) && !o.closed)
    .sort((a, b) => a.o.end.localeCompare(b.o.end));
  return (
    <Modal title="更新する指示書を選択" onClose={() => done()}>
      <div className="stack">
        <Find value={q} onChange={setQ} />
        <div className="choice-list">
          {list.map(({ o, p }) => (
            <button key={o.id} onClick={() => done(o)}>
              <div>
                <b>{p.name}</b>
                <small>
                  {kinds[o.kind]} ・ {nice(o.end)}まで
                </small>
              </div>
              <ChevronRight size={17} />
            </button>
          ))}
        </div>
        {!list.length && (
          <Blank title="選択できる指示書がありません" info="指示書一覧から指示書を登録してください。" />
        )}
      </div>
    </Modal>
  );
}
function RequestRows({ rows }: { rows: Letter[] }) {
  const { can, show } = useDesk();
  if (!rows.length)
    return (
      <Blank title="依頼書はありません" info="指示書を選び、依頼文を保存すると、ここに履歴が残ります。" />
    );
  return (
    <div className="request-list">
      <div className="ledger-head">
        <span>患者名</span>
        <span>宛先・書式</span>
        <span>依頼日</span>
        <span>担当者</span>
        <span>状況</span>
        <span />
      </div>
      {rows.map((l) => (
        <button
          key={l.id}
          className="ledger-row"
          onClick={() => show({ kind: "letter", id: l.order, letter: l.id, viewOnly: !can })}
        >
          <div className="who">
            <b>{l.patientName}</b>
            <small>{labels[l.kind]}</small>
          </div>
          <div className="what">
            {l.clinic}
            <small>
              {l.doctor} 先生 ・ {l.style}
            </small>
          </div>
          <div className="period">{nice(l.date)}</div>
          <span className="owner">{l.owner}</span>
          <div className="when">
            <Step name={l.stage} />
          </div>
          <ChevronRight size={17} className="more" />
        </button>
      ))}
    </div>
  );
}
function Notifications() {
  const { s, act, notify } = useDesk();
  const dueNow = due(s, s.today),
    [only, setOnly] = useState(false);
  const list = dueNow.filter((o) => !only || !s.seen.includes(noticeId(o, s.today)));
  const unread = dueNow.filter((o) => !s.seen.includes(noticeId(o, s.today)));
  return (
    <>
      <PageTitle title="通知" desc="今日の確認対象です。既読にしても期限一覧からは消えません。">
        {!!unread.length && (
          <button
            className="btn"
            onClick={() =>
              act("read", {}, "今日の通知をすべて既読にしました").catch((e) => notify(errMsg(e), true))
            }
          >
            <Check size={16} />
            すべて既読にする
          </button>
        )}
        <a href="#/app/settings/notify" className="btn">
          <Settings2 size={16} />
          通知設定
        </a>
      </PageTitle>
      <section className="panel">
        <div className="line-tabs">
          <button className={!only ? "on" : ""} onClick={() => setOnly(false)}>
            すべて<b>{dueNow.length}</b>
          </button>
          <button className={only ? "on" : ""} onClick={() => setOnly(true)}>
            未読<b>{unread.length}</b>
          </button>
        </div>
        {list.length ? (
          <OrderRows orders={list} />
        ) : (
          <Blank title={only ? "未読の通知はありません" : "期限切れ・期限間近の指示書はありません"} />
        )}
      </section>
      <p className="page-hint">
        <Bell size={15} />
        通知先とメール履歴は、設定の「期限通知」で確認できます。
      </p>
    </>
  );
}
function Trash() {
  const { s, can, act, ask, notify } = useDesk();
  const patients = s.patients.filter((p) => p.deleted),
    orders = s.orders.filter((o) => o.deleted && s.patients.some((p) => p.id === o.patient && !p.deleted));
  const restore = async (id: string, patient: boolean, name: string) => {
    if (await ask(name + "を復元します。", "復元する", false, "ごみ箱から復元"))
      try {
        await act(patient ? "patientTrash" : "orderTrash", { id, deleted: false }, "復元しました");
      } catch (e) {
        notify(errMsg(e), true);
      }
  };
  return (
    <>
      <PageTitle title="ごみ箱" desc="患者を復元すると、ひもづく指示書と履歴も元に戻ります。" />
      <div className="panel pad stack">
        {!patients.length && !orders.length && <Blank title="ごみ箱は空です" />}
        {patients.map((p) => (
          <div key={p.id} className="line-between trash-row">
            <div>
              <b>{p.name}</b>
              <div className="micro muted">
                患者情報 ・ 指示書 {s.orders.filter((o) => o.patient === p.id).length}件
              </div>
            </div>
            {can && (
              <button className="btn sm-btn" onClick={() => restore(p.id, true, p.name)}>
                <RotateCcw size={14} />
                復元
              </button>
            )}
          </div>
        ))}
        {orders.map((o) => (
          <div key={o.id} className="line-between trash-row">
            <div>
              <b>{s.patients.find((p) => p.id === o.patient)?.name}</b>
              <div className="micro muted">
                {kinds[o.kind]} ・ {nice(o.end)}まで
              </div>
            </div>
            {can && (
              <button className="btn sm-btn" onClick={() => restore(o.id, false, kinds[o.kind])}>
                <RotateCcw size={14} />
                復元
              </button>
            )}
          </div>
        ))}
      </div>
    </>
  );
}
