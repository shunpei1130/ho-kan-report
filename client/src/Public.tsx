import { useState } from "react";
import {
  ArrowRight,
  Check,
  ChevronRight,
  CirclePlay,
  FileSpreadsheet,
  FolderOpen,
  History,
  Menu,
  Minus,
  Plus,
  Users,
  X,
} from "lucide-react";
import { defaultKinds, policy, tiers, trialDays, yearlyOff } from "@shared/schema";
import { A, Area, Message, Modal, Spinner, Text, useWork, Wordmark } from "./ui";
import { rpc } from "@/lib/queryClient";
import type { EntryProps } from "./Entry";
import "./public.css";

const [trial, standard, unlimited] = tiers;
const amount = (n: number) => n.toLocaleString("ja-JP");
const sections = [
  ["features", "主な機能"],
  ["guide", "使い方"],
  ["pricing", "料金プラン"],
  ["faq", "よくある質問"],
];
const faqs = [
  [
    "どの指示書に対応していますか？",
    defaultKinds()
      .map((k) => k.name)
      .join("、") +
      "の5種類です。種類ごとの最長の有効期間から終了日の候補を表示し、期間の超過や重なりがあれば注意を表示します。",
  ],
  [
    "手持ちの患者台帳を取り込めますか？",
    "はい。ひな形のCSVをダウンロードして入力すると、患者も指示書もまとめて登録できます。患者情報の手入力や、保険証などからの読み取りにも対応しています。",
  ],
  [
    "複数のスタッフで使えますか？",
    "使えます。事業所管理者がスタッフを招待し、「事業所管理者」「看護師」「事務職員」の役割を設定します。スタッフの人数による追加料金はありません。",
  ],
  [
    "スマートフォンでも使えますか？",
    "専用アプリのインストールは不要です。スマートフォンのブラウザから書類の撮影、期限の確認、原本の閲覧ができます。",
  ],
  [
    "無料で使える範囲を教えてください。",
    `登録から${trialDays}日間、患者${trial.patients}名まで無料です。指示書の作成は月${trial.orders}件、書類の読み取りは月${trial.ocr}回まで使えます。クレジットカードの登録は不要です。`,
  ],
  [
    "お試し期間が終わるとどうなりますか？",
    `自動で有料になることはありません。登録した内容は残り、閲覧とデータの出力だけができます。続けて使うときは、プラン管理でスタンダード（月額${amount(standard.monthly)}円）か無制限（月額${amount(unlimited.monthly)}円）を選んでください。`,
  ],
  [
    `患者が${standard.patients}名を超えたらどうなりますか？`,
    `${standard.patients + 1}人目を登録する前に、プラン管理で無制限（月額${amount(unlimited.monthly)}円）に変更してください。その後は、患者が増えても料金は変わりません。プランが自動で切り替わることはありません。`,
  ],
  [
    "実際の患者情報を使えますか？",
    "いいえ。現在は操作を試すための検証版です。氏名や連絡先、アップロードする書類には、架空のデータだけを使ってください。",
  ],
];
const features = [
  [
    "写真やPDFを読み取り",
    "スマートフォンで撮った指示書から、患者名や指示期間を抽出。原本と見比べて、修正してから登録できます。",
  ],
  ["期限が近い指示書がわかる", "5種類の指示書に対応。誰の指示書がいつ切れるのかを、期限が近い順に確認できます。"],
  ["医師への依頼文を作成", "患者と医療機関を選び、指示書の発行を依頼する文書を作成。A4のPDFで保存できます。"],
];
const steps = [
  ["アカウントを登録", "メールアドレスとパスワードで登録します。カード情報の入力は不要です。"],
  [
    "事業所を作成、または参加",
    "管理者は事業所を登録します。スタッフは、管理者から届いた招待リンクか事業所IDで参加します。",
  ],
  [
    "患者と指示書を登録",
    "患者台帳をCSVで取り込み、写真やPDFの指示書を読み取ります。内容を確認して保存すると、期限の一覧に加わります。",
  ],
];
const terms = [
  [
    "サービスの内容",
    "訪看しおりは、訪問看護指示書の期限管理と、発行依頼の文書作成を支援するサービスです。現在は、操作を確認するための検証版として提供しています。",
  ],
  [
    "登録できる情報",
    "登録できるのは架空の情報だけです。実在する患者や職員の個人情報、医療情報、本人確認書類は登録しないでください。",
  ],
  [
    "アカウントの管理",
    "アカウントは1人に1つ登録し、共用しないでください。事業所IDと招待リンクは、事業所の中だけで共有してください。スタッフが退職したときは、事業所管理者が「マスタ設定」から削除してください。",
  ],
  [
    "読み取りと期限の表示",
    "書類の読み取りと要約には、誤りや抜けが生じます。必ず原本と照合してください。期限や注意の表示は確認の目安です。医療上の判断や、診療報酬を算定できるかどうかを示すものではありません。",
  ],
  ["料金", "検証版には決済機能がありません。どのプランを選んでも料金は発生しません。"],
  [
    "変更と終了",
    "検証版の内容は、予告なく変更または終了することがあります。その際に、保存した内容が失われる場合があります。正式な台帳としては使わず、必要なデータはバックアップを保存してください。",
  ],
];
const privacy = [
  [
    "保存する情報",
    "アカウントの氏名とメールアドレス、登録した患者・指示書・依頼文、アップロードした原本、操作の履歴、お問い合わせの内容を保存します。規約に同意したときは、日時、規約のバージョン、IPアドレスも記録します。パスワードは、元の文字列に戻せない形で保存します。",
  ],
  ["利用目的", "サービスの提供と改善、不具合の調査、お問い合わせへの対応、不正な利用の防止に使います。"],
  [
    "利用状況と事前申込",
    "運営者は利用状況の分析と導入支援のため、事業所名、管理者の氏名とメールアドレス、利用プラン、ログイン回数、最終利用日、患者・指示書の登録件数と読み取り回数を確認し、対応状況とメモを記録します。営業管理画面には患者名や書類の内容は表示しません。有料利用の事前申込では、申込者の氏名・メールアドレス、希望プラン、料金と申込日時を保存し、正式提供のご案内に使います。契約や請求は発生しません。プラン管理から申込を取り消せます。",
  ],
  ["共有の範囲", "登録した内容は、同じ事業所のスタッフに役割に応じて表示されます。ほかの事業所には表示されません。"],
  [
    "外部サービス",
    "サーバーとデータの保存には、Vercelのクラウドサービスを使います。書類の読み取りと要約はこのサーバーの中で処理し、外部のAIサービスには送信しません。",
  ],
  ["Cookie", "ログイン状態の維持と、デモの続きを表示するために使います。広告や行動の追跡には使いません。"],
  [
    "保存期間と削除",
    "削除した患者と指示書は、復元できるように残します。指示書から外した原本は開けなくなり、ファイルは1日1回の処理で消去します。所属する事業所をすべて退会すると、アカウントは削除されます。退会した人の氏名は、その事業所の操作の履歴に残ります。最後のスタッフが退会した事業所は閉鎖され、登録したデータは30日を過ぎると自動で削除されます。デモのデータは、最後の変更から7日を過ぎると自動で削除されます。お問い合わせの内容の削除は、トップページの「お問い合わせ」から依頼できます。",
  ],
];
export function Policy({ close, privacy: isPrivacy = false }: { close: () => void; privacy?: boolean }) {
  return (
    <Modal
      title={isPrivacy ? "プライバシーポリシー" : "利用規約"}
      onClose={close}
      foot={
        <button type="button" className="btn primary" onClick={close}>
          閉じる
        </button>
      }
    >
      <div className="reading">
        <p className="micro">バージョン：{policy}</p>
        {(isPrivacy ? privacy : terms).map(([title, text]) => (
          <section key={title}>
            <h3>{title}</h3>
            <p>{text}</p>
          </section>
        ))}
      </div>
    </Modal>
  );
}
function Contact({ close }: { close: () => void }) {
  const [done, setDone] = useState(""),
    [v, setV] = useState({ name: "", email: "", body: "" });
  const { working, error, run } = useWork();
  const put = (key: keyof typeof v) => ({
    value: v[key],
    change: (text: string) => setV({ ...v, [key]: text }),
    req: true,
  });
  return (
    <Modal
      title="お問い合わせ"
      onClose={close}
      size="sm"
      busy={working}
      keep={!done && !!(v.name || v.email || v.body)}
    >
      {done ? (
        <div className="stack">
          <Message text={"お問い合わせを受け付けました。\n受付番号：" + done} />
          <p>確認メールは届きません。受付番号を控えてください。</p>
          <button className="btn primary" onClick={close}>
            閉じる
          </button>
        </div>
      ) : (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            run(async () => setDone((await rpc<{ number: string }>("/contact", v)).number));
          }}
        >
          <p className="muted">患者の氏名などの個人情報は書かないでください。</p>
          <Text title="お名前" maxLength={70} autoComplete="name" {...put("name")} />
          <Text title="メールアドレス" type="email" maxLength={180} autoComplete="email" {...put("email")} />
          <Area title="お問い合わせ内容" rows={5} maxLength={2000} {...put("body")} />
          <Message text={error} bad />
          <button disabled={working} className="btn primary">
            {working && <Spinner />}
            送信する
          </button>
        </form>
      )}
    </Modal>
  );
}
export function Landing({ session, enter }: EntryProps) {
  const [nav, setNav] = useState(false),
    [annual, setAnnual] = useState(false),
    [modal, setModal] = useState(""),
    [switching, setSwitching] = useState(false);
  const { working, error, run } = useWork();
  const signedIn = session.authenticated && !session.demo;
  const demo = () => (signedIn ? setSwitching(true) : run(() => enter("demo")));
  const behavior = () =>
    window.matchMedia("(prefers-reduced-motion: reduce)").matches ? ("auto" as const) : ("smooth" as const);
  const toTop = () => {
    setNav(false);
    window.scrollTo({ top: 0, behavior: behavior() });
  };
  const links = sections.map(([id, label]) => (
    <button
      key={id}
      onClick={() => {
        setNav(false);
        document.getElementById(id)?.scrollIntoView({ behavior: behavior() });
      }}
    >
      {label}
    </button>
  ));
  const start = (
    <A to="/register" className="btn primary lp-primary">
      無料で始める
      <ArrowRight size={19} />
    </A>
  );
  const demoButton = (
    <button className="btn outline" onClick={demo} disabled={working}>
      {working ? <Spinner /> : <CirclePlay size={21} />}
      デモを試す
    </button>
  );
  const account = (className?: string) => (
    <A to={signedIn ? "/dashboard" : "/login"} className={className}>
      {signedIn ? "管理画面へ" : "ログイン"}
    </A>
  );
  return (
    <div className="landing">
      <header className="lp-nav">
        <div className="lp-width nav-frame">
          <Wordmark onClick={toTop} />
          <nav aria-label="サービス案内">{links}</nav>
          <div className="lp-profile">
            {account("login-link")}
            <A className="btn primary" to="/register">
              無料で始める
              <ChevronRight size={17} />
            </A>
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
          <nav className="nav-mobile" aria-label="メニュー">
            {links}
            {account()}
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
              写真やPDFから指示書を読み取り、期限が近い順に表示。
              <br className="desktop-break" />
              医師への依頼文も、そのまま作成できます。
            </p>
            <div className="hero-actions">
              <div className="lp-cta">
                {start}
                {demoButton}
              </div>
              <div className="hero-checks">
                <span>
                  <Check />
                  {trialDays}日間無料でお試し
                </span>
                <span>
                  <Check />
                  クレジットカード不要
                </span>
                <span>
                  <Check />
                  患者{standard.patients}名まで月額{amount(standard.monthly)}円
                </span>
              </div>
              <Message text={error} bad />
            </div>
          </div>
          <div className="hero-visual">
            <img
              src="/nurse.webp"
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
                  <img src={"/feature-" + i + ".webp"} alt="" width="180" height="153" loading="lazy" />
                  <h3>{title}</h3>
                  <p>{copy}</p>
                </article>
              ))}
            </div>
            <div className="more-features">
              {(
                [
                  [Users, "患者の情報と連絡先"],
                  [FolderOpen, "原本の保管・閲覧"],
                  [FileSpreadsheet, "CSVの取り込み・出力"],
                  [History, "依頼文と操作の履歴"],
                ] as const
              ).map(([Icon, text]) => (
                <span key={text}>
                  <Icon />
                  {text}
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
            {demoButton}
          </div>
          <ol>
            {steps.map(([title, copy], i) => (
              <li key={title}>
                <b>0{i + 1}</b>
                <div>
                  <h3>{title}</h3>
                  <p>{copy}</p>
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
            <p className="center">
              {`${trialDays}日間のお試しのあとは、患者${standard.patients}名まで一律で月額${amount(standard.monthly)}円です。`}
              <br className="phone" />
              スタッフの人数による追加料金はありません。
            </p>
            <div className="cycle" role="group" aria-label="支払い方法">
              {["月払い", "年払い"].map((label, i) => (
                <button key={label} aria-pressed={annual === !!i} onClick={() => setAnnual(!!i)}>
                  {label}
                </button>
              ))}
            </div>
            <div className="price-grid">
              {tiers.map((t, i) => (
                <article key={t.name} className={i === 1 ? "main" : ""}>
                  {i === 1 && (
                    <span className="price-next" aria-hidden="true">
                      <ArrowRight size={18} />
                    </span>
                  )}
                  <h3>{t.name}</h3>
                  <div className="price">
                    <b>{amount(annual ? t.annual : t.monthly)}</b> 円{" "}
                    <small>/ {i ? (annual ? "年" : "月") : trialDays + "日間"}</small>
                  </div>
                  <p className="price-sub">
                    {!i
                      ? "期間が終わっても、自動で課金されません"
                      : annual
                        ? `1か月あたり${amount(t.annual / 12)}円`
                        : `年額一括なら${amount(t.annual)}円`}
                    {!!i && <span>（{yearlyOff}%お得）</span>}
                  </p>
                  <ul>
                    <li>
                      <Check />
                      {isFinite(t.patients) ? `患者${t.patients}名まで` : `患者${standard.patients + 1}名以上も定額`}
                    </li>
                    <li>
                      <Check />
                      指示書は{isFinite(t.orders) ? `月${t.orders}件まで` : "無制限"}
                    </li>
                    <li>
                      <Check />
                      読み取りは{isFinite(t.ocr) ? `月${t.ocr}回まで` : "無制限"}
                    </li>
                  </ul>
                  <A to="/register" className={i ? "btn outline" : "btn primary"} aria-label={t.name + "で始める"}>
                    無料で始める
                    <ChevronRight size={15} />
                  </A>
                </article>
              ))}
            </div>
            <p className="price-note">
              税込の予定価格です。検証版のため、どのプランでも請求は発生しません。プランは、登録後に「プラン管理」で変更できます。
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
              {start}
              {demoButton}
            </div>
            <Message text={error} bad />
          </div>
        </section>
      </main>
      <footer className="lp-width">
        <Wordmark onClick={toTop} />
        <nav aria-label="規約とお問い合わせ">
          <button onClick={() => setModal("terms")}>利用規約</button>
          <button onClick={() => setModal("privacy")}>プライバシーポリシー</button>
          <button onClick={() => setModal("contact")}>お問い合わせ</button>
        </nav>
        <small>© 訪看しおり</small>
      </footer>
      {modal === "contact" && <Contact close={() => setModal("")} />}
      {["terms", "privacy"].includes(modal) && <Policy close={() => setModal("")} privacy={modal === "privacy"} />}
      {switching && (
        <Modal
          title="デモに切り替えますか？"
          size="sm"
          onClose={() => setSwitching(false)}
          busy={working}
          foot={
            <div className="inline end">
              <button className="btn" onClick={() => setSwitching(false)} disabled={working}>
                キャンセル
              </button>
              <button className="btn primary" disabled={working} onClick={() => run(() => enter("demo"))}>
                {working && <Spinner />}
                デモに切り替える
              </button>
            </div>
          }
        >
          <div className="stack">
            <p>今の事業所からログアウトします。登録した内容は残り、もう一度ログインすると続きから使えます。</p>
            <Message text={error} bad />
          </div>
        </Modal>
      )}
    </div>
  );
}
