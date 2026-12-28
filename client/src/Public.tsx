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
import { billingTerms, payDays, renewDays } from "@shared/billing";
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
    "手元の台帳を使って試せますか？",
    "台帳そのものは取り込まないでください。事業所で作業期限ごとに人数を集計し、更新チェック表に入力します。「作業期限・未依頼・返送待ち・受領済み」の4列だけのCSVも使えます。",
  ],
  [
    "複数のスタッフで使えますか？",
    "使えます。事業所管理者がスタッフを招待し、「事業所管理者」「看護師」「事務職員」の役割を設定します。スタッフの人数による追加料金はありません。",
  ],
  [
    "スマートフォンでも使えますか？",
    "専用アプリのインストールは不要です。ブラウザで更新チェック表を開いて、依頼や受領のたびに人数を変更できます。",
  ],
  [
    "無料で使える範囲を教えてください。",
    `登録から${trialDays}日間、患者${trial.patients}名まで無料です。指示書の作成は月${trial.orders}件、書類の読み取りは月${trial.ocr}回まで使えます。クレジットカードの登録は不要です。`,
  ],
  [
    "お試し期間が終わるとどうなりますか？",
    "自動で有料になることはありません。閲覧と出力は引き続きできます。有料利用を希望する場合は、事業所管理者が「プラン管理」で事前申込をしてください。運営者が確認した担当者に、請求書払いをご案内します。",
  ],
  [
    `患者が${standard.patients}名を超えたらどうなりますか？`,
    `利用予定の患者が${standard.patients + 1}名以上なら、無制限（月額${amount(unlimited.monthly)}円）を選んでください。自動では切り替わりません。契約中に上限を超える見込みがあれば、請求元にご相談ください。`,
  ],
  ["実際の患者情報を使えますか？", "いいえ。有料でも実在の患者の情報や書類は登録できません。" + billingTerms.scope],
  [
    "いつ、どのように支払いますか？",
    `有料申込を確定すると請求書が発行されます。発行日の${payDays}日後までに着金するようお振り込みください。振込手数料は事業所のご負担です。` +
      billingTerms.start +
      billingTerms.stop,
  ],
];
const features = [
  [
    "更新の進み具合を共有",
    "作業期限ごとに、未依頼・返送待ち・受領済みの人数を確認。依頼や受領のたびにボタンで人数を移せます。",
  ],
  [
    "期限が近い作業を確認",
    "今週中に確認したい返送待ちや、作業期限を過ぎた人数がひと目でわかります。集計はCSVで保存できます。",
  ],
  ["架空の書類で操作を体験", "写真やPDFの読み取り、指示書の期限管理、医師への依頼文作成は、架空の見本で試せます。"],
];
const steps = [
  ["アカウントを登録", "メールアドレスとパスワードで登録します。カード情報の入力は不要です。"],
  [
    "事業所を作成、または参加",
    "管理者は事業所を登録します。スタッフは、管理者から届いた招待リンクか事業所IDで参加します。",
  ],
  [
    "更新チェック表を開く",
    "作業の締切日と、未依頼・返送待ち・受領済みの人数を入力します。患者名や書類は必要ありません。",
  ],
];
const terms = [
  [
    "サービスの内容",
    "訪看しおりは、訪問看護事業所向けに指示書の更新事務を支援する先行利用版です。" + billingTerms.scope,
  ],
  [
    "登録できる情報",
    "登録・連絡・契約に必要な事業所情報と、権限のある職員の氏名、業務用メールアドレスなどは登録できます。更新チェック表では個人を特定できない集計だけを扱ってください。実在する患者の氏名、番号、個人にひも付く日付、医療情報、書類は、有料でも入力・送信できません。",
  ],
  [
    "アカウントの管理",
    "アカウントは1人に1つ登録し、共用しないでください。事業所IDと招待リンクは、事業所の中だけで共有してください。スタッフが退職したときは、事業所管理者が「マスタ設定」から削除してください。",
  ],
  [
    "読み取りと期限の表示",
    "書類の読み取りと要約には、誤りや抜けが生じます。必ず原本と照合してください。期限や注意の表示は確認の目安です。医療上の判断や、診療報酬を算定できるかどうかを示すものではありません。",
  ],
  [
    "料金と申込",
    `登録日を含めて${trialDays}日間は無料です。無料登録と事前申込では料金はかかりません。運営者が確認した事業所管理者が、金額を確認して有料申込を確定すると請求書が発行されます。1事業所あたり、患者${standard.patients}名までは月額${amount(standard.monthly)}円または年額${amount(standard.annual)}円、${standard.patients + 1}名以上は月額${amount(unlimited.monthly)}円または年額${amount(unlimited.annual)}円です。いずれも税込で、適格請求書の発行には対応していません。`,
  ],
  [
    "支払いと利用期間",
    `支払期限は発行日の${payDays}日後です。` +
      billingTerms.method +
      billingTerms.start +
      `月払いは1か月、年払いは1年間です。同じプランなら終了日の${renewDays}日前から更新できます。別のプランは期間終了後に申し込めます。`,
  ],
  ["取消・返金と更新", billingTerms.cancel + billingTerms.stop],
  [
    "変更と終了",
    "サービス内容の重要な変更や終了は、お知らせまたは登録連絡先にご案内します。正式な患者台帳としては使えません。必要な集計や請求書は退会前に保存してください。",
  ],
];
const privacy = [
  [
    "保存する情報",
    "アカウントの氏名とメールアドレス、事業所情報、更新チェック表の作業期限と集計人数、練習用に登録した架空の患者・指示書・依頼文・原本、操作の履歴、お問い合わせの内容を保存します。規約に同意した日時、規約のバージョン、IPアドレスも記録します。パスワードは元に戻せない形で保存します。",
  ],
  ["利用目的", "サービスの提供と改善、不具合の調査、お問い合わせへの対応、不正な利用の防止に使います。"],
  [
    "利用状況と事前申込",
    "運営者は利用状況の分析と導入支援のため、事業所名、管理者の氏名とメールアドレス、利用プラン、ログイン回数、最終利用日、チェック表の保存日数、実務利用の任意回答、患者・指示書の登録件数と読み取り回数を確認し、対応状況とメモを記録します。営業管理画面には患者名や書類の内容は表示しません。実務利用の回答はチェック表で取り消せますが、有料申込時点の回答は履歴に残ります。事前申込では申込者の氏名・メールアドレス、希望プラン、料金と申込日時を保存し、連絡に使います。事前申込はプラン管理から取り消せます。",
  ],
  [
    "請求と入金の管理",
    "運営者は有料利用の案内日、対象者の料金閲覧日、任意の見送り理由と、請求先、申込内容、利用条件への同意、請求・入金・返金の記録を保存し、契約管理、精算と利用状況の分析に使います。請求書は運営者が指定した事業所管理者が確認できます。担当者を変更すると、後任者が過去の請求書も確認できます。退会後も、会計処理や問い合わせ対応に必要な取引記録と、転換率の集計に必要な履歴は業務データと別に保管します。",
  ],
  ["共有の範囲", "登録した内容は、同じ事業所のスタッフに役割に応じて表示されます。ほかの事業所には表示されません。"],
  [
    "外部サービス",
    "サーバーとデータの保存には、Vercelのクラウドサービスを使います。書類の読み取りと要約はこのサーバーの中で処理し、外部のAIサービスには送信しません。",
  ],
  ["Cookie", "ログイン状態の維持と、デモの続きを表示するために使います。広告や行動の追跡には使いません。"],
  [
    "保存期間と削除",
    "削除した患者と指示書は復元のために残します。指示書から外した原本は開けなくなり、1日1回の処理で消去します。所属する事業所をすべて退会するとアカウントは削除され、氏名は操作の履歴に残ります。最後のスタッフが退会すると事業所は閉鎖され、業務データと未入金の請求書に記録した申込者の氏名・メールアドレス・宛名は30日を過ぎると削除されます。デモのデータは最後の変更から7日を過ぎると削除されます。お問い合わせの削除はトップページの「お問い合わせ」から依頼できます。",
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
              訪問看護ステーション向け・先行利用版
            </div>
            <h1>
              指示書の期限管理を、
              <br />
              <strong>もっとかんたんに。</strong>
            </h1>
            <p className="hero-copy">
              未依頼と返送待ち、それぞれ何名ですか？
              <br className="desktop-break" />
              更新チェック表で、期限ごとに人数を共有できます。
              <span className="hero-limit">
                実在の患者情報・書類は登録できません。
                <br className="phone" />
                個別管理は架空データ専用です。
              </span>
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
                  自動課金なし
                </span>
                <span>
                  <Check />
                  患者{standard.patients}名まで月額{amount(standard.monthly)}円
                </span>
              </div>
              <p className="hero-limit">有料利用は個別にご案内します（銀行振込・自動更新なし）。</p>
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
                  [Users, "スタッフで進捗を共有"],
                  [FolderOpen, "更新チェック表"],
                  [FileSpreadsheet, "CSVの取り込み・出力"],
                  [History, "操作の履歴"],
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
              1事業所あたりの税込料金です。お支払いは運営者が確認した事業所への請求書払い（銀行振込・前払い）です。自動課金はありません。
              <br />
              更新チェック表では未依頼と返送待ちの合計に人数上限を適用します。患者別の台帳・指示書・読み取りは有料でも架空データ専用です。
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
              まずは5名分の集計から、
              <br className="phone" />
              更新チェック表をお試しください。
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
