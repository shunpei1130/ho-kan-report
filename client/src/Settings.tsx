import { useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  Bell,
  BookOpen,
  Building2,
  Check,
  ChevronRight,
  Clipboard,
  Download,
  ExternalLink,
  FileText,
  History,
  KeyRound,
  LockKeyhole,
  Mail,
  PenLine,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings2,
  ShieldCheck,
  UserRound,
  Users,
} from "lucide-react";
import {
  currentEnd,
  historyOnly,
  kinds,
  limitInfo,
  nice,
  periods,
  roles,
  ruleLink,
  tiers,
  type Settings,
  type Outbox,
  type Role,
  type Member,
} from "@shared/schema";
import {
  Blank,
  errMsg,
  F,
  Message,
  Modal,
  Options,
  PageTitle,
  Row,
  Spinner,
  Submit,
  useDesk,
  useWork,
} from "./ui";
import { Policy } from "./Public";

const pages = [
  ["org", "事業所情報", Building2],
  ["team", "職員・権限", Users],
  ["notify", "期限通知", Bell],
  ["templates", "依頼文テンプレート", FileText],
  ["plan", "プラン", Settings2],
  ["account", "アカウント", UserRound],
  ["logs", "操作履歴", History],
] as const;
export function SettingsPage({ section = "org" }: { section?: string }) {
  const { s, admin, show, can } = useDesk();
  const current = pages.find((p) => p[0] === section) || pages[0];
  const navigation = useRef<HTMLElement>(null);
  useEffect(() => {
    const nav = navigation.current,
      selected = nav?.querySelector<HTMLElement>(".selected");
    if (nav && selected && nav.scrollWidth > nav.clientWidth) {
      nav.scrollLeft += selected.getBoundingClientRect().left - nav.getBoundingClientRect().left - 20;
    }
  }, [section]);
  return (
    <>
      <PageTitle title="設定" desc={s.settings.name} />
      <div className="settings-layout">
        <nav className="settings-nav" ref={navigation} aria-label="設定の項目">
          {pages.map(([id, name, Icon]) =>
            id === "logs" && !admin ? null : (
              <a href={"#/app/settings/" + id} key={id} className={id === section ? "selected" : ""}>
                <Icon size={16} />
                {name}
              </a>
            ),
          )}
        </nav>
        <section className="panel pad stack" key={section}>
          <div className="section-heading">
            <h2>{current[1]}</h2>
            {section === "templates" && can && (
              <button className="btn primary sm-btn" onClick={() => show({ kind: "template" })}>
                <Plus size={15} />
                追加
              </button>
            )}
          </div>
          {section === "team" ? (
            <Team />
          ) : section === "notify" ? (
            <SettingsEditor page="notify" />
          ) : section === "plan" ? (
            <SettingsEditor page="plan" />
          ) : section === "account" ? (
            <AccountSettings />
          ) : section === "logs" && admin ? (
            <div className="stack">
              <div className="line-between">
                <p className="muted micro">新しい順に最大500件まで表示します。</p>
                <button className="link" onClick={() => show({ kind: "backup" })}>
                  <Download size={14} />
                  出力
                </button>
              </div>
              <div className="loglist">
                {s.history.map((a, i) => (
                  <div key={i}>
                    <time>{a.at}</time>
                    <span>{a.actor}</span>
                    <b>{a.event}</b>
                  </div>
                ))}
              </div>
            </div>
          ) : section === "templates" ? (
            <>
              <p className="muted">
                よく使う文面を事業所内で共有できます。先頭のテンプレートが依頼書の初期文面になります。
              </p>
              {s.templates.length ? (
                s.templates.map((t) => (
                  <article className="memo-item" key={t.id}>
                    <div className="line-between">
                      <h3>{t.name}</h3>
                      {can && (
                        <button className="link" onClick={() => show({ kind: "template", id: t.id })}>
                          <PenLine size={14} />
                          編集
                        </button>
                      )}
                    </div>
                    <p className="prose">{t.body}</p>
                  </article>
                ))
              ) : (
                <Blank title="テンプレートはありません" />
              )}
            </>
          ) : (
            <SettingsEditor page="org" />
          )}
        </section>
      </div>
    </>
  );
}
function SettingsEditor({ page }: { page: "org" | "notify" | "plan" }) {
  const { s, admin: isAdmin, act, ask, show } = useDesk(),
    { working, error, run } = useWork();
  const paused = historyOnly(s, s.today),
    end = currentEnd(s, s.today);
  const admin = isAdmin && (!paused || page === "plan");
  const [value, setValue] = useState<Settings>({ ...s.settings }),
    [emails, setEmails] = useState(s.settings.emails.join("\n")),
    [ok, setOk] = useState(""),
    [promo, setPromo] = useState("");
  const set = (k: keyof Settings, v: any) => {
    setOk("");
    setValue((p) => ({ ...p, [k]: v }));
  };
  const cancellation = () =>
    run(async () => {
      const cancel = !s.cancelOn;
      const heading = cancel ? "解約を予約しますか？" : "解約予約を取り消しますか？";
      const body = cancel
        ? nice(end) +
          "までは引き続き編集できます。翌日からは閲覧専用になり、期限メールは停止します。登録済みの記録は残ります。"
        : "現在の検証用プランを継続します。料金は発生しません。";
      if (!(await ask(body, cancel ? "解約を予約" : "予約を取り消す", cancel, heading))) return;
      const r = await act("settings", { section: "plan", value: s.settings, cancel });
      setValue(r.state.settings);
      setPromo("");
      setOk(cancel ? "検証用の解約を予約しました。" : "解約予約を取り消しました。");
    });
  const save = (test = false) =>
    run(async () => {
      setOk("");
      const msg =
        page === "org"
          ? "事業所情報を保存しました"
          : page === "plan"
            ? "検証用プランを切り替えました。料金は発生しません。"
            : "期限通知の設定を保存しました";
      const list = [
        ...new Set(
          emails
            .split(/[\n\r,、;　\s]+/)
            .map((e) => e.trim())
            .filter(Boolean),
        ),
      ];
      if (page === "org" && !value.name.trim()) throw Error("事業所名を入力してください。");
      if (page === "notify" && list.some((e) => !/^.+@[^@]+\.[^@]+$/.test(e)))
        throw Error("メールアドレスを確認してください。");
      if (page === "notify" && (test || value.mailing) && !list.length)
        throw Error("通知先を1件以上入力してください。");
      if (
        page === "notify" &&
        (test || value.mailing) &&
        s.mailReady &&
        !(await ask(
          (test ? "テストメールを送信" : "毎日、期限に関する通知を送信") + "します。宛先：" + list.join("、"),
          "確認して実行",
          false,
          "メール送信の確認",
        ))
      )
        return;
      if (page === "plan") {
        const note =
          !paused && s.trialUntil && (value.cycle !== "月払い" || !value.tier)
            ? "今の特典期間は終了します。"
            : s.cancelOn && !paused
              ? "現在の解約予約は取り消されます。"
              : "";
        if (
          !(await ask(
            tiers[value.tier].name +
              "（" +
              value.cycle +
              "）に変更します。" +
              note +
              "実際の決済はありません。",
            "変更する",
            false,
            "プランの確認",
          ))
        )
          return;
      }
      const r = await act("settings", {
        section: page,
        value: { ...value, emails: list },
        test,
        promo: promo.trim(),
      });
      setEmails(r.state.settings.emails.join("\n"));
      setOk(r.info || msg);
      setPromo("");
    });
  const count = limitInfo(s);
  return (
    <>
      {!isAdmin && <p className="info">この設定を変更できるのは管理者のみです。</p>}
      {page === "org" && (
        <>
          <div className="grid2">
            {(
              [
                ["name", "事業所名"],
                ["manager", "管理者名"],
                ["address", "所在地"],
                ["phone", "電話番号"],
                ["fax", "FAX番号"],
              ] as const
            ).map(([k, t]) => (
              <F title={t} key={k} wide={k === "address"} req={k === "name"}>
                <input
                  value={value[k]}
                  disabled={!admin}
                  maxLength={k === "name" ? 100 : 175}
                  onChange={(e) => set(k, e.target.value)}
                />
              </F>
            ))}
          </div>
          <small className="muted">
            依頼書には、ここで登録した事業所名・所在地・電話・FAXが反映されます。
          </small>
        </>
      )}
      {page === "plan" && (
        <>
          <div className="info">
            現在：{tiers[s.settings.tier].name} / 登録患者 {count.used}
            名。検証用のプラン切替です。契約や請求は発生しません。
          </div>
          <div className="tabs">
            {["月払い", "年払い"].map((t) => (
              <button
                key={t}
                className={t === value.cycle ? "on" : ""}
                disabled={!admin}
                onClick={() => {
                  set("cycle", t);
                  setPromo("");
                }}
              >
                {t}
              </button>
            ))}
          </div>
          <div className="plan-choices">
            {tiers.map((p, i) => (
              <label className={i === value.tier ? "current" : ""} key={p.name}>
                <input
                  type="radio"
                  name="tier"
                  checked={i === value.tier}
                  disabled={!admin}
                  onChange={() => {
                    set("tier", i);
                    setPromo("");
                  }}
                />
                <div>
                  <b>{p.name}</b>
                  <small>{isFinite(p.limit) ? p.limit + "名まで" : "患者数無制限"}</small>
                </div>
                <div>
                  {(value.cycle === "年払い" ? p.annual : p.monthly).toLocaleString("ja-JP")}円 /{" "}
                  {value.cycle[0]}
                  <small>税込・想定価格</small>
                </div>
              </label>
            ))}
          </div>
          {admin && !s.trialUntil && !s.trialRedeemed && value.cycle === "月払い" && value.tier !== 0 && (
            <F
              title="営業特典コード（任意）"
              hint="検証用コード：TRIAL3（3か月）または TRIAL6（6か月）。1事業所につき1回です。"
            >
              <input value={promo} maxLength={16} onChange={(e) => setPromo(e.target.value)} />
            </F>
          )}
          {end && (
            <div className="micro muted">
              {s.trialUntil ? "特典期間" : s.cancelOn ? "解約予定日" : "現在の利用期間"}：{nice(end)}
              {s.cancelOn ? "" : "まで"}。
              {paused
                ? "台帳の編集を再開するにはプランを選び直してください。"
                : s.trialUntil || s.cancelOn
                  ? "翌日から履歴の閲覧のみ可能です。"
                  : "検証用のため請求はありません。"}
            </div>
          )}
        </>
      )}
      {page === "notify" && (
        <>
          <p className="muted">
            期限の何日前から通知するかを設定します。0日なら終了日当日から通知します。期限切れの指示書は、終了の操作をするまで残ります。
          </p>
          <div className="leads">
            {kinds.map((k, i) => (
              <label key={k}>
                <span>{k}</span>
                <input
                  type="number"
                  required
                  min={0}
                  max={90}
                  disabled={!admin}
                  value={Number.isNaN(value.lead[i]) ? "" : value.lead[i]}
                  onChange={(e) =>
                    set(
                      "lead",
                      value.lead.map((v, j) => (j === i ? e.target.valueAsNumber : v)),
                    )
                  }
                />
                <span>日前</span>
              </label>
            ))}
          </div>
          <hr />
          <div className="section-heading">
            <h3>メール通知</h3>
            <span className={"tag " + (s.mailReady ? "green" : "gray")}>
              {s.mailReady ? "送信設定あり" : "外部送信なし"}
            </span>
          </div>
          <p className="micro muted">
            {s.mailReady
              ? "期限切れ・期限間近の件数を通知します。患者名や指示内容は含みません。"
              : "メール送信先は未接続です。設定時刻に内容を作成し、サーバー稼働中はここに履歴を保存します。外部にメールは送信しません。"}
          </p>
          <div className="line-between">
            <label className="accept">
              <input
                type="checkbox"
                checked={value.mailing}
                disabled={!admin}
                onChange={(e) => set("mailing", e.target.checked)}
              />
              毎日、該当する指示書があるときに通知
            </label>
            <select
              style={{ maxWidth: 120 }}
              aria-label="通知時刻"
              disabled={!admin}
              value={value.hour}
              onChange={(e) => set("hour", Number(e.target.value))}
            >
              {Array.from({ length: 24 }, (_, i) => (
                <option key={i} value={i}>
                  {i}時（日本）
                </option>
              ))}
            </select>
          </div>
          {admin && (
            <F title="通知先" hint="改行またはカンマで区切り、最大10件まで指定できます。">
              <textarea
                rows={3}
                value={emails}
                onChange={(e) => setEmails(e.target.value)}
                placeholder="station@example.com"
              />
            </F>
          )}
        </>
      )}
      <Message text={ok} />
      <Message text={error} bad />
      {admin && (
        <div className="inline end">
          {page === "notify" && (
            <button className="btn" disabled={working} onClick={() => save(true)}>
              <Mail size={16} />
              {s.mailReady ? "保存してテスト送信" : "保存して通知を試す"}
            </button>
          )}
          <button className="btn primary" disabled={working} onClick={() => save()}>
            {working && <Spinner />}
            {page === "plan" ? "プランを変更" : "設定を保存"}
          </button>
        </div>
      )}
      {page === "plan" && admin && !paused && s.settings.tier > 0 && !s.trialUntil && (
        <div className="inline end">
          <button className="link micro" disabled={working} onClick={cancellation}>
            {s.cancelOn ? "解約予約を取り消す" : "期間末での解約を予約"}
          </button>
        </div>
      )}
      {page === "notify" && admin && (
        <>
          <hr />
          <h3>メール通知履歴</h3>
          {s.outbox.length ? (
            <div className="choice-list">
              {s.outbox.map((m) => (
                <button key={m.id} onClick={() => show({ kind: "mail", id: m.id })}>
                  <div>
                    {m.subject}
                    <small>
                      {m.at} ・ {m.status}
                    </small>
                  </div>
                  <ChevronRight size={16} />
                </button>
              ))}
            </div>
          ) : (
            <p className="muted micro">
              まだ通知はありません。予定時刻前でも「
              {s.mailReady ? "保存してテスト送信" : "保存して通知を試す"}」で内容を確認できます。
            </p>
          )}
        </>
      )}
    </>
  );
}
function Team() {
  const { s, admin, act, show, ask } = useDesk(),
    { working, error, run } = useWork();
  const [msg, setMsg] = useState("");
  const regenerate = () =>
    run(async () => {
      if (
        !(await ask(
          "現在のコードは使えなくなります。登録済みの職員には影響ありません。",
          "再発行する",
          false,
          "参加コードを再発行",
        ))
      )
        return;
      await act("code");
      setMsg("新しい参加コードを発行しました。");
    });
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(s.code);
      setMsg("コピーしました。事業所の職員にのみ共有してください。");
    } catch {
      setMsg("コードを選択してコピーしてください。");
    }
  };
  return (
    <>
      {admin && !s.demo && !historyOnly(s, s.today) && (
        <>
          <p className="muted">
            職員には次の参加コードを共有してください。職員は新規登録画面で「事業所に参加」を選び、コードを入力します。
          </p>
          <div className="code-line">
            <code>{s.code}</code>
            <button className="icon-btn" title="コピー" aria-label="コピー" onClick={copy}>
              <Clipboard size={16} />
            </button>
            <button className="link micro" disabled={working} onClick={regenerate}>
              <RefreshCw size={14} />
              再発行
            </button>
          </div>
        </>
      )}
      {s.demo && (
        <div className="info">
          デモ用の職員です。新しい事業所を作成すると、職員を招待する参加コードが発行されます。
        </div>
      )}
      <Message text={msg} />
      <Message text={error} bad />
      <div className="team-list">
        {s.members.map((m) => (
          <div key={m.id} className="team-item">
            <div>
              <b>
                {m.name}
                {m.id === s.me.id ? "（自分）" : ""}
              </b>
              <small>{m.email}</small>
            </div>
            <span className={"tag " + (m.enabled ? "blue" : "gray")}>{m.enabled ? m.role : "停止中"}</span>
            {admin && m.id !== s.me.id && (
              <button className="link" onClick={() => show({ kind: "team", id: m.id })}>
                変更
              </button>
            )}
          </div>
        ))}
      </div>
      <small className="muted">
        管理者は事業所・職員の設定を含む全操作ができます。職員は台帳・原本・依頼書を編集できます。閲覧のみの職員は台帳を変更できません。
      </small>
    </>
  );
}
export function TeamEditor({ member }: { member: Member }) {
  const { act, ask, close } = useDesk(),
    { working, error, run } = useWork();
  const [role, setRole] = useState(member.role),
    [enabled, enable] = useState(member.enabled);
  const save = () =>
    run(async () => {
      if (
        !(await ask(
          member.name +
            " さんの利用を" +
            (enabled
              ? "「" + role + "」に変更します。"
              : "停止します。ログイン中の場合はセッションを終了します。"),
          "変更する",
          !enabled,
          "職員設定の確認",
        ))
      )
        return;
      await act("member", { id: member.id, role, enabled }, "職員の設定を変更しました");
      close();
    });
  return (
    <Modal
      title="職員の権限を変更"
      subtitle={member.name}
      size="sm"
      onClose={close}
      guard={working}
      foot={<Submit working={working} error={error} text="設定を保存" onSave={save} cancel={close} />}
    >
      <div className="stack">
        <F title="権限">
          <select value={role} onChange={(e) => setRole(e.target.value as Role)}>
            <Options list={roles} />
          </select>
        </F>
        <label className="accept">
          <input type="checkbox" checked={enabled} onChange={(e) => enable(e.target.checked)} />
          アカウントの利用を許可する
        </label>
        <dl className="facts single">
          <Row name="規約">{member.version}</Row>
          <Row name="同意日時">{member.consent}</Row>
        </dl>
      </div>
    </Modal>
  );
}
export function MailDetails({ mail: m }: { mail: Outbox }) {
  const { close } = useDesk();
  return (
    <Modal title="通知の内容" onClose={close}>
      <div className="stack">
        <dl className="facts single">
          <Row name="作成日時">{m.at}</Row>
          <Row name="通知先">{m.to}</Row>
          <Row name="状態">{m.status}</Row>
          <Row name="件名">{m.subject}</Row>
        </dl>
        <p className="prose">{m.body}</p>
      </div>
    </Modal>
  );
}
function AccountSettings() {
  const { s, act, ask, show } = useDesk(),
    { working, error, run } = useWork();
  const [current, setCurrent] = useState(""),
    [password, setPassword] = useState(""),
    [name, setName] = useState(s.me.name),
    [recovery, setCode] = useState(""),
    [msg, setMsg] = useState("");
  const save = (method: string) =>
    run(async () => {
      if (
        method === "reset" &&
        !(await ask(
          "このデモで変更した患者・職員・設定・原本を消し、初期の架空データに戻します。登録した別の事業所は変更しません。",
          "初期化する",
          true,
          "デモを初期化しますか？",
        ))
      )
        return;
      if (method === "password" && password.length < 8)
        throw Error("新しいパスワードは8文字以上にしてください。");
      const r = await act("account", { method, current, password, name });
      setMsg(r.info || "アカウント情報を保存しました");
      setCode(r.code || "");
      setPassword("");
      setCurrent("");
      setName(r.state.me.name);
    });
  return (
    <>
      <dl className="facts single">
        <Row name="メール">{s.me.email}</Row>
        <Row name="ログイン">{s.me.method}</Row>
        <Row name="権限">{s.me.role}</Row>
        <Row name="規約同意">
          {s.me.consent}　
          <button className="link micro" onClick={() => show({ kind: "policy" })}>
            {s.me.version}
          </button>
        </Row>
      </dl>
      <F title="表示名">
        <input value={name} maxLength={70} onChange={(e) => setName(e.target.value)} />
      </F>
      <div className="inline end">
        <button className="btn primary" disabled={working} onClick={() => save("name")}>
          表示名を保存
        </button>
      </div>
      {s.me.method === "パスワード" && (
        <>
          <hr />
          <h3>パスワードと復旧コード</h3>
          <p className="micro muted">
            復旧コードはパスワードを忘れたときに一度だけ使えます。再発行すると以前のコードは無効になります。
          </p>
          <F title="現在のパスワード">
            <input
              type="password"
              autoComplete="current-password"
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
            />
          </F>
          <F title="新しいパスワード（変更時のみ）">
            <input
              type="password"
              autoComplete="new-password"
              value={password}
              minLength={8}
              placeholder="8文字以上"
              onChange={(e) => setPassword(e.target.value)}
            />
          </F>
          <div className="inline">
            <button className="btn" disabled={working} onClick={() => save("recovery")}>
              <KeyRound size={15} />
              復旧コードを発行
            </button>
            <button className="btn" disabled={working} onClick={() => save("password")}>
              パスワードを変更
            </button>
          </div>
        </>
      )}
      {s.demo && (
        <>
          <hr />
          <h3>デモデータ</h3>
          <p>デモを最初の状態に戻せます。追加したデータや編集内容は削除されます。</p>
          <div>
            <button className="btn danger" disabled={working} onClick={() => save("reset")}>
              <RotateCcw size={15} />
              デモを初期化
            </button>
          </div>
        </>
      )}
      <Message text={error} bad />
      <Message text={msg} />
      {recovery && (
        <div className="info">
          この画面を閉じる前に保管してください。
          <div className="code-line">
            <code>{recovery}</code>
          </div>
        </div>
      )}
    </>
  );
}
export function Backups() {
  const { download, close } = useDesk();
  return (
    <Modal title="台帳と履歴を出力" onClose={close} size="sm">
      <div className="stack">
        <p className="muted">出力ファイルには事業所内の情報が含まれます。共有範囲にご注意ください。</p>
        <button className="btn" onClick={() => download("logs")}>
          <Download size={16} />
          操作履歴をCSVで出力
        </button>
        <button className="btn" onClick={() => download("backup")}>
          <Download size={16} />
          台帳と依頼履歴をJSONで出力
        </button>
        <small className="muted">原本ファイルは含みません。各指示書の「原本」から保存できます。</small>
      </div>
    </Modal>
  );
}
const guides = [
  [
    "患者を登録する",
    "「患者台帳」から「患者を登録」を選びます。氏名を入力し、必要に応じて生年月日・フリガナ・担当医を登録してください。保険証などの読み取りや、「一括取込」からのCSV／TSV登録もできます。",
  ],
  [
    "指示書を撮影して登録する",
    "「指示書一覧」から「AIで読み取る」を選択し、スマートフォンで撮影するか、画像・PDFを選んで「読み取って入力」を押します。患者名と生年月日が一致しない場合は、対象を確認してください。未登録の患者は同時に登録できます。",
  ],
  [
    "原本と要約を確認する",
    "読み取りには日本語OCRと文字抽出を使い、原文から重要な文を抜き出して要約します。小さい文字、手書き、丸囲みは誤認識することがあります。種類や終了日の自動入力、要約を含め、必ず原本と照合して修正してください。原本は指示書の詳細から追加・閲覧できます。",
  ],
  [
    "更新依頼を作成して記録する",
    "指示書の詳細で「依頼書を作成」を押し、連絡書かFAX送付状を選びます。宛先と希望期間を確認してPDFを保存します。送付操作は別途行ってください。送付後は「更新依頼」から、返送待ち・受領・不備・差し替えを記録します。",
  ],
  [
    "次回分、終了、復元",
    "次回分は前の指示書を開き「次回分を作成」で登録します。更新が済んだ指示書は「この指示書を終了」で通知対象から外せます。「終了」タブから終了の取り消しもできます。削除した患者や指示書はごみ箱から復元できます。",
  ],
];
const managers = [
  [
    "事業所への参加方法",
    "「設定」の「職員・権限」にある参加コードを職員へ共有します。職員は新規登録時に「事業所に参加」を選択します。コードを再発行すると旧コードは無効になります。デモ用事業所は招待できません。",
  ],
  [
    "退職・異動時の操作",
    "職員一覧で該当する職員の「変更」を開き、「アカウントの利用を許可する」のチェックを外します。必要に応じて参加コードも更新してください。",
  ],
  [
    "通知先を設定する",
    "「設定」の「期限通知」で、種類ごとに通知を始める日数を選びます。複数の宛先は改行して入力してください。メールサーバー未接続時は送信せず、作成した文面を履歴に残します。",
  ],
  [
    "上限と操作履歴",
    "「プラン」で登録患者数の上限を試せます。ごみ箱にある患者は計算に含めません。「操作履歴」では操作記録と台帳データを出力できます。管理者以外には表示されません。",
  ],
  [
    "アカウントの復旧",
    "「設定」の「アカウント」から復旧コードを発行し、別の場所に保管してください。パスワードを忘れた場合、ログイン画面からそのコードを使って再設定できます。",
  ],
];
export function Guide() {
  const [tab, setTab] = useState(false);
  const { show } = useDesk();
  return (
    <>
      <PageTitle title="使い方" desc="検証用のため、架空のデータのみでご利用ください。" />
      <div className="stack">
        <section className="panel">
          <div className="line-tabs">
            <button className={!tab ? "on" : ""} onClick={() => setTab(false)}>
              利用者マニュアル
            </button>
            <button className={tab ? "on" : ""} onClick={() => setTab(true)}>
              管理者マニュアル
            </button>
          </div>
          <div className="pad reading">
            {(tab ? managers : guides).map(([title, body]) => (
              <div key={title} className="guide-step">
                <h3>{title}</h3>
                <p>{body}</p>
              </div>
            ))}
          </div>
        </section>
        <section className="panel pad stack">
          <h2>期限を確認するときの目安</h2>
          <dl className="rules">
            {kinds.map((k, i) => (
              <div className="line-between" key={k}>
                <dt>{k}</dt>
                <dd>最長{periods[i]}</dd>
              </div>
            ))}
          </dl>
          <p className="muted">
            指示日を含めて期間を確認してください。特別訪問看護は同月2件目から、精神科特別訪問看護も同月2件目から確認を促します。登録件数の確認と加算の要件は異なります。個別の算定可否はこのサービスでは判定しません。
          </p>
          <div>
            <a className="link" target="_blank" rel="noopener noreferrer" href={ruleLink}>
              厚生労働省の通知を確認する <ExternalLink size={14} />
            </a>
          </div>
        </section>
        <div>
          <button className="link" onClick={() => show({ kind: "policy" })}>
            検証版の利用規約・データの取り扱い
          </button>
        </div>
      </div>
    </>
  );
}
