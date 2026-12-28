import React, { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  BellRing,
  BookOpen,
  Check,
  ChevronRight,
  CirclePlay,
  Eye,
  EyeOff,
  FileCheck2,
  FolderOpen,
  LockKeyhole,
  Menu,
  Minus,
  Plus,
  Users,
  UserRoundPlus,
  X,
} from "lucide-react";
import { kinds, policy, tiers, type Start } from "@shared/schema";
import { go, Wordmark, Spinner, Modal, F, Message, useWork } from "./ui";
import { rpc } from "@/lib/queryClient";
import "./public.css";

type PublicProps = { session: Start; enter: (a: string, data?: any) => Promise<void> };
const sections = [
  ["features", "主な機能"],
  ["guide", "使い方"],
  ["pricing", "料金プラン"],
  ["faq", "よくある質問"],
];
const faqs = [
  [
    "どの指示書に対応していますか？",
    kinds.join("、") +
      "の5種類です。種類ごとに終了日の候補を表示し、期間の超過や同月の発行件数を確認できます。",
  ],
  [
    "手持ちの患者台帳を取り込めますか？",
    "はい。CSVまたはTSVで取り込めます。氏名などの列を確認し、取り込み対象を選んで登録します。患者情報の手入力や、保険証などからの読み取りにも対応しています。",
  ],
  [
    "複数のスタッフで使えますか？",
    "事業所を作成した管理者が参加コードを発行し、職員がそれぞれのアカウントで参加します。管理者・職員・閲覧のみの3段階で権限を設定できます。職員数による料金の変更はありません。",
  ],
  [
    "スマートフォンでも使えますか？",
    "専用アプリのインストールは不要です。スマートフォンのブラウザから書類の撮影、期限の確認、原本の閲覧ができます。",
  ],
  [
    "無料で使える範囲を教えてください。",
    "フリーでは患者10名まで登録できます。この検証版ではどのプランを選択しても請求は発生しません。デモは登録なしで使えます。",
  ],
  [
    "実際の患者情報を使えますか？",
    "いいえ。現在は操作を試すための検証版です。氏名や連絡先、アップロードする書類には架空のデータだけをお使いください。メールは接続設定が済むまでアプリ内の通知履歴にのみ保存されます。",
  ],
];
const features = [
  [
    "写真やPDFを読み取り",
    "スマホで撮った指示書から、患者名や指示期間を抽出。原本と見比べて、修正してから登録できます。",
  ],
  [
    "期限が近づいたらお知らせ",
    "5種類の指示書に対応。いつ、誰の指示書が切れるのか、期限が近い順に確認できます。",
  ],
  ["更新依頼書をすぐに作成", "患者名や医師名を差し込んで、依頼文とFAX送付状を作成。A4のPDFで出力できます。"],
];
export function Policy({ close, privacy = false }: { close: () => void; privacy?: boolean }) {
  return (
    <Modal
      title={privacy ? "データの取り扱い" : "検証版の利用規約"}
      subtitle={policy}
      onClose={close}
      foot={
        <button className="btn primary" onClick={close}>
          閉じる
        </button>
      }
    >
      <div className="reading">
        <h3>操作の確認を目的としたサービスです</h3>
        <p>
          登録、閲覧、依頼書の作成は架空の情報に限ります。実在する患者・職員の個人情報、医療情報、本人確認書類は入力・アップロードしないでください。デモの名称や連絡先は架空です。
        </p>
        <h3>データの保存と共有</h3>
        <p>
          入力した情報、添付書類、利用アカウント、規約に同意した日時と版、操作履歴を検証環境のサーバーに保存します。同じ事業所の職員には権限に応じて登録内容が共有されます。参加コードは事業所内で管理してください。
        </p>
        <h3>読み取りと期限通知</h3>
        <p>
          読み取りや要約は検証環境内で処理します。誤読や抜けが生じるため原本と照合してください。期限や発行件数の表示は確認の目安であり、医療判断や算定の可否を示すものではありません。通知の到達は保証しません。
        </p>
        <h3>料金と保存期間</h3>
        <p>
          有料プランの価格は想定です。検証環境では契約・決済・FAX送信は行いません。環境を更新または終了すると保存内容が消えることがあります。正式な台帳として使用しないでください。
        </p>
        <h3>お問い合わせ</h3>
        <p>
          入力された内容は運営確認用の受付記録として保存します。外部へのメール転送は行いません。操作上の不具合やデータ削除のご相談は、トップページの「お問い合わせ」から受け付けます。
        </p>
      </div>
    </Modal>
  );
}
function Contact({ close }: { close: () => void }) {
  const [done, setDone] = useState(""),
    { working, error, run } = useWork();
  return (
    <Modal title="お問い合わせ" onClose={close} size="sm">
      {done ? (
        <div className="stack">
          <Message text={"受付番号：" + done} />
          <p>検証用の受付一覧に保存しました。メールは送信されません。</p>
          <button className="btn primary" onClick={close}>
            閉じる
          </button>
        </div>
      ) : (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            const data = Object.fromEntries(new FormData(e.currentTarget));
            run(async () => setDone((await rpc("/contact", data)).number));
          }}
        >
          <p className="muted">検証用の受付フォームです。個人情報や患者情報は入力しないでください。</p>
          <F title="事業所名・お名前" req>
            <input name="name" maxLength={100} required placeholder="架空の事業所名" />
          </F>
          <F title="連絡先メールアドレス" req>
            <input name="email" type="email" required placeholder="info@example.com" />
          </F>
          <F title="ご相談内容" req>
            <textarea rows={4} name="body" required maxLength={2000} />
          </F>
          <Message text={error} bad />
          <button disabled={working} className="btn primary">
            {working && <Spinner />}内容を登録する
          </button>
        </form>
      )}
    </Modal>
  );
}
export function Landing({ session, enter }: PublicProps) {
  const [nav, setNav] = useState(false),
    [annual, setAnnual] = useState(false),
    [modal, setModal] = useState("");
  const [demoWarning, setDemoWarning] = useState(false);
  const { working, error, run } = useWork();
  const demo = () => {
    if (session.authenticated && !session.demo) {
      setDemoWarning(true);
      return;
    }
    run(() => enter("demo"));
  };
  const scroll = (id: string) => {
    setNav(false);
    document
      .getElementById(id)
      ?.scrollIntoView({
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
      });
  };
  const links = sections.map(([id, l]) => (
    <button key={id} onClick={() => scroll(id)}>
      {l}
    </button>
  ));
  const tryBtn = (label = "無料で始める") => (
    <a href="#/register" className="btn primary lp-primary">
      {label}
      <ArrowRight size={19} />
    </a>
  );
  const demoBtn = (
    <button className="btn outline" onClick={demo} disabled={working}>
      {working ? <Spinner /> : <CirclePlay size={21} />}デモを試す
    </button>
  );
  const isSigned = session.authenticated && !session.demo;
  return (
    <div className="landing">
      <header className="lp-nav">
        <div className="lp-width nav-frame">
          <Wordmark
            onClick={() => {
              setNav(false);
              window.scrollTo({ top: 0, behavior: "smooth" });
            }}
          />
          <nav aria-label="サービス案内">{links}</nav>
          <div className="lp-profile">
            <a href={isSigned ? "#/app" : "#/login"} className="login-link">
              {isSigned ? "管理画面へ" : "ログイン"}
            </a>
            <a className="btn primary" href="#/register">
              無料で始める
              <ChevronRight size={17} />
            </a>
            <button
              className="icon-btn nav-toggle"
              aria-expanded={nav}
              aria-label={nav ? "メニューを閉じる" : "メニューを開く"}
              onClick={() => setNav(!nav)}
            >
              {nav ? <X /> : <Menu />}
            </button>
          </div>
        </div>
        {nav && (
          <nav className="nav-mobile">
            {links}
            <a href={isSigned ? "#/app" : "#/login"}>{isSigned ? "管理画面へ" : "ログイン"}</a>
          </nav>
        )}
      </header>
      <main>
        <section className="lp-hero lp-width">
          <div className="hero-text">
            <div className="kicker">
              <span />
              訪問看護ステーション向け
            </div>
            <h1>
              指示書の期限管理を、
              <br />
              <strong>もっとかんたんに。</strong>
            </h1>
            <p className="hero-copy">
              写真やPDFから指示書を読み取り、期限前にお知らせ。
              <br className="desktop-break" />
              医師への更新依頼書も、そのまま作成できます。
            </p>
            <div className="hero-actions">
              <div className="lp-cta">
                {tryBtn()}
                {demoBtn}
              </div>
              <div className="hero-checks">
                <span>
                  <Check />
                  患者10名まで無料
                </span>
                <span>
                  <Check />
                  クレジットカード不要
                </span>
              </div>
              <Message text={error} bad />
            </div>
          </div>
          <div className="hero-visual">
            <img
              src="./nurse.webp"
              alt="期限をカレンダーで確認しながらタブレットを操作する訪問看護師"
              width="1260"
              height="945"
            />
          </div>
        </section>
        <section id="features" className="features-section">
          <svg className="curve" viewBox="0 0 1440 70" preserveAspectRatio="none" aria-hidden="true">
            <path fill="currentColor" d="M0 34 C260 -12 505 4 767 36 C1032 69 1268 63 1440 24 V70 H0Z" />
          </svg>
          <div className="lp-width">
            <div className="lp-h">
              <span>FEATURES</span>
              <h2>訪看しおりの主な機能</h2>
            </div>
            <div className="feature-list">
              {features.map(([title, copy], i) => (
                <article key={title}>
                  <img src={"./feature-" + i + ".webp"} alt="" width="180" height="153" loading="lazy" />
                  <h3>{title}</h3>
                  <p>{copy}</p>
                </article>
              ))}
            </div>
            <div className="more-features">
              {[
                [Users, "患者台帳・メモ"],
                [FolderOpen, "原本の保管・閲覧"],
                [BellRing, "種類別の通知設定"],
                [FileCheck2, "依頼履歴の共有"],
              ].map(([Icon, t]: any) => (
                <span key={t}>
                  <Icon />
                  {t}
                </span>
              ))}
            </div>
          </div>
        </section>
        <section className="lp-width lp-block guide" id="guide">
          <div className="guide-aside">
            <div className="lp-h">
              <span>HOW TO USE</span>
              <h2>ご利用の流れ</h2>
            </div>
            <p>
              パソコンでもスマートフォンでも、
              <br />
              ブラウザからすぐに使えます。
            </p>
            {demoBtn}
          </div>
          <ol>
            {[
              ["アカウントを登録", "メールアドレスとパスワードで登録します。カード情報の入力は不要です。"],
              [
                "事業所を作成、または参加",
                "管理者は事業所の情報を登録します。職員は管理者から届いた参加コードで同じ台帳を使えます。",
              ],
              [
                "患者と指示書を登録",
                "台帳をCSVで取り込むか、写真やPDFの指示書を読み取ります。内容を確認して保存すると、期限一覧に反映されます。",
              ],
            ].map(([t, c], i) => (
              <li key={t}>
                <b>0{i + 1}</b>
                <div>
                  <h3>{t}</h3>
                  <p>{c}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>
        <section className="pricing-section lp-block" id="pricing">
          <div className="lp-width">
            <div className="lp-h">
              <span>PRICING</span>
              <h2>料金プラン</h2>
            </div>
            <p className="center">事業所ごとの登録患者数で選べます。職員数による追加料金はありません。</p>
            <div className="cycle">
              {["月払い", "年払い"].map((v, i) => (
                <button key={i} aria-pressed={annual === !!i} onClick={() => setAnnual(!!i)}>
                  {v}
                </button>
              ))}
            </div>
            <div className="price-grid">
              {tiers.map((p, i) => (
                <article key={p.name}>
                  <h3>{p.name}</h3>
                  <p>患者{isFinite(p.limit) ? p.limit + "名まで" : "数無制限"}</p>
                  <div className="price">
                    <b>{(annual ? p.annual : p.monthly).toLocaleString("ja-JP")}</b> 円{" "}
                    <small>/ {annual ? "年" : "月"}</small>
                  </div>
                  <a
                    href={"#/register/" + i + (annual ? "/year" : "")}
                    className={i === 0 ? "btn primary" : "btn outline"}
                  >
                    {i === 0 ? "無料で始める" : "このプランを試す"}
                    <ChevronRight size={15} />
                  </a>
                </article>
              ))}
            </div>
            <p className="price-note">
              すべて税込の想定価格です。検証版のため、どのプランでも請求は発生しません。
            </p>
          </div>
        </section>
        <section className="faq-section lp-width lp-block" id="faq">
          <div className="lp-h">
            <span>FAQ</span>
            <h2>よくある質問</h2>
          </div>
          <div className="faqs">
            {faqs.map(([q, a]) => (
              <details key={q}>
                <summary>
                  <b>Q.</b>
                  <span>{q}</span>
                  <Plus className="show-plus" />
                  <Minus className="show-minus" />
                </summary>
                <p>{a}</p>
              </details>
            ))}
          </div>
        </section>
        <section className="lp-last">
          <div className="lp-width">
            <h2>
              まずは架空のデータで、
              <br className="phone" />
              操作をお試しください。
            </h2>
            <div className="lp-cta">
              {tryBtn()}
              {demoBtn}
            </div>
            <Message text={error} bad />
          </div>
        </section>
      </main>
      <footer className="lp-width">
        <Wordmark onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })} />
        <nav>
          <button onClick={() => setModal("terms")}>利用規約</button>
          <button onClick={() => setModal("privacy")}>データの取り扱い</button>
          <button onClick={() => setModal("contact")}>お問い合わせ</button>
        </nav>
        <small>© 訪看しおり</small>
      </footer>
      {modal === "contact" ? (
        <Contact close={() => setModal("")} />
      ) : (
        modal && <Policy close={() => setModal("")} privacy={modal === "privacy"} />
      )}
      {demoWarning && (
        <Modal
          title="デモに切り替えますか？"
          size="sm"
          onClose={() => setDemoWarning(false)}
          foot={
            <div className="inline end">
              <button className="btn" onClick={() => setDemoWarning(false)}>
                戻る
              </button>
              <button className="btn primary" disabled={working} onClick={() => run(() => enter("demo"))}>
                デモに切り替え
              </button>
            </div>
          }
        >
          <p>現在の事業所からログアウトします。登録内容はそのまま残り、再ログインで戻れます。</p>
          <Message text={error} bad />
        </Modal>
      )}
    </div>
  );
}

declare global {
  interface Window {
    google?: any;
  }
}
function GoogleSign({ clientId, callback }: { clientId: string; callback: (credential: string) => void }) {
  const ref = useRef<HTMLDivElement>(null),
    cb = useRef(callback);
  cb.current = callback;
  const [bad, setBad] = useState(false);
  useEffect(() => {
    if (!clientId) return;
    const render = () => {
      if (!window.google?.accounts?.id || !ref.current) return;
      try {
        window.google.accounts.id.initialize({
          client_id: clientId,
          callback: (r: any) => cb.current(r.credential),
          auto_select: false,
        });
        window.google.accounts.id.renderButton(ref.current, { locale: "ja", width: 300 });
      } catch {
        setBad(true);
      }
    };
    if (window.google) render();
    else {
      const s = document.createElement("script");
      s.src = "https://accounts.google.com/gsi/client";
      s.async = true;
      s.onload = render;
      s.onerror = () => setBad(true);
      document.head.appendChild(s);
      return () => s.remove();
    }
  }, [clientId]);
  return clientId ? (
    <>
      <div className="google" ref={ref} />
      {bad && <p className="micro muted">Googleに接続できません。メールアドレスをご利用ください。</p>}
    </>
  ) : null;
}
export function Account({ session, enter, path }: PublicProps & { path: string }) {
  const signup = path.startsWith("/register"),
    reset = path === "/reset";
  const [terms, setTerms] = useState(false),
    [agree, setAgree] = useState(false),
    [join, setJoin] = useState(false),
    [reveal, setReveal] = useState(false);
  const { error, working, run } = useWork(),
    ref = useRef<HTMLFormElement>(null);
  const [done, setDone] = useState("");
  const tier = Number(path.split("/")[2] || 0);
  const plan = tiers[tier] || tiers[0];
  const send = (google?: string) =>
    run(async () => {
      const data = Object.fromEntries(new FormData(ref.current!));
      if (signup && !agree) throw Error("検証版の利用規約を確認して同意してください。");
      if (signup && !(join ? data.code : data.station))
        throw Error(join ? "事業所の参加コードを入力してください。" : "事業所名を入力してください。");
      if (reset) {
        await rpc("/auth/recover", data);
        setDone("パスワードを更新しました。新しいパスワードでログインしてください。");
        return;
      }
      await enter(signup ? "register" : "login", {
        ...data,
        agree,
        join,
        google,
        tier: tiers.indexOf(plan),
        cycle: path.endsWith("year") ? "年払い" : "月払い",
      });
    });
  return (
    <main className="account-page">
      <div className="account-container">
        <Wordmark />
        <div className="account-box">
          <h1>{signup ? "無料で始める" : reset ? "パスワードの再設定" : "ログイン"}</h1>
          {signup && <p className="micro muted">検証用のアカウントです。架空の情報でお試しください。</p>}
          {done ? (
            <div className="stack">
              <Message text={done} />
              <a href="#/login" className="btn primary">
                ログインへ
              </a>
            </div>
          ) : (
            <form
              className="stack"
              ref={ref}
              onSubmit={(e) => {
                e.preventDefault();
                send();
              }}
            >
              {signup && (
                <>
                  <div className="tabs full">
                    {["事業所を作成", "事業所に参加"].map((v, i) => (
                      <button
                        type="button"
                        key={i}
                        className={join === !!i ? "on" : ""}
                        onClick={() => setJoin(!!i)}
                      >
                        {v}
                      </button>
                    ))}
                  </div>
                  {join ? (
                    <F title="参加コード" req>
                      <input
                        key="code"
                        required
                        name="code"
                        placeholder="管理者が発行したコード"
                        autoComplete="off"
                        maxLength={40}
                      />
                    </F>
                  ) : (
                    <F title="事業所名" req hint={plan.name + "プラン ・ 検証中は請求なし"}>
                      <input
                        key="station"
                        required
                        name="station"
                        placeholder="例：青葉訪問看護ステーション"
                        maxLength={100}
                      />
                    </F>
                  )}
                  {!join && plan.monthly > 0 && !path.endsWith("year") && (
                    <details className="plain-details">
                      <summary>営業特典コードをお持ちの方</summary>
                      <F
                        title="営業特典コード"
                        hint="検証用：TRIAL3（3か月）、TRIAL6（6か月）。特典終了後は閲覧のみになります。"
                      >
                        <input name="promo" maxLength={16} autoComplete="off" />
                      </F>
                    </details>
                  )}
                  <F title="お名前" req>
                    <input
                      name="name"
                      required
                      placeholder="例：青葉 みどり"
                      maxLength={70}
                      autoComplete="off"
                    />
                  </F>
                </>
              )}
              <F title="メールアドレス" req={signup}>
                <input
                  type="email"
                  name="email"
                  placeholder="name@example.com"
                  required
                  autoComplete="username"
                  maxLength={180}
                />
              </F>
              {reset && (
                <F title="アカウントの復旧コード" hint="ログイン後の「設定」から発行できるコードです。">
                  <input name="recovery" required autoComplete="off" />
                </F>
              )}
              <F title={reset ? "新しいパスワード" : "パスワード"} req={signup}>
                <div className="show-pass">
                  <input
                    type={reveal ? "text" : "password"}
                    required
                    minLength={8}
                    maxLength={128}
                    placeholder={signup || reset ? "8文字以上" : "パスワードを入力"}
                    name="password"
                    autoComplete={signup || reset ? "new-password" : "current-password"}
                  />
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={reveal ? "パスワードを隠す" : "パスワードを表示"}
                    onClick={() => setReveal(!reveal)}
                  >
                    {reveal ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
              </F>
              {signup ? (
                <div className="accept">
                  <input
                    id="agree"
                    type="checkbox"
                    required
                    checked={agree}
                    onChange={(e) => setAgree(e.target.checked)}
                  />
                  <div>
                    <button type="button" className="link" onClick={() => setTerms(true)}>
                      検証版の利用規約
                    </button>
                    <label htmlFor="agree">に同意し、実在の患者情報を入力しません。</label>
                  </div>
                </div>
              ) : (
                !reset && (
                  <a className="link align-end micro" href="#/reset">
                    パスワードを忘れた方
                  </a>
                )
              )}
              <Message bad text={error} />
              <button className="btn primary" disabled={working}>
                {working ? <Spinner /> : signup ? <UserRoundPlus size={17} /> : <LockKeyhole size={16} />}
                {signup
                  ? join
                    ? "登録して事業所に参加"
                    : "登録して事業所を作成"
                  : reset
                    ? "パスワードを再設定"
                    : "ログイン"}
              </button>
              {!reset && <GoogleSign clientId={session.googleId} callback={send} />}
              <a className="link center" href={signup || reset ? "#/login" : "#/register"}>
                {signup ? "すでに登録済みの方はログイン" : reset ? "ログインに戻る" : "初めての方は新規登録"}
              </a>
            </form>
          )}
          {!reset && (
            <div className="account-demo">
              <button className="link" disabled={working} onClick={() => run(() => enter("demo"))}>
                <CirclePlay size={18} />
                登録せずにデモを試す
              </button>
            </div>
          )}
        </div>
        <a className="back-home" href="#/">
          <ArrowLeft size={16} />
          トップページに戻る
        </a>
      </div>
      {terms && <Policy close={() => setTerms(false)} />}
    </main>
  );
}
