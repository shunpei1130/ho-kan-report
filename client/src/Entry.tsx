import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ArrowLeft, CirclePlay, Eye, EyeOff, LockKeyhole, UserRoundPlus } from "lucide-react";
import { Redirect } from "wouter";
import { roleNotes, tiers, trialDays, type Role, type Start } from "@shared/schema";
import { rpc } from "@/lib/queryClient";
import { A, errMsg, F, Loading, Message, showProblem, Spinner, Text, useWork, Wordmark } from "./ui";
import { Policy } from "./Public";
import "./public.css";

export type EntryProps = { session: Start; enter: (action: string, data?: object) => Promise<void> };

export function PasswordInput({
  title,
  value,
  change,
  error,
  hint,
  ...rest
}: {
  title: string;
  value: string;
  change: (v: string) => void;
  error?: string;
  hint?: ReactNode;
  autoComplete: string;
  autoFocus?: boolean;
}) {
  const [shown, setShown] = useState(false);
  return (
    <F title={title} req error={error} hint={hint}>
      <span className="show-pass">
        <input
          {...rest}
          type={shown ? "text" : "password"}
          maxLength={200}
          value={value}
          aria-invalid={!!error}
          onChange={(e) => change(e.target.value)}
        />
        <button
          type="button"
          className="icon-btn"
          aria-label={shown ? "入力を隠す" : "入力を表示"}
          onClick={() => setShown(!shown)}
        >
          {shown ? <EyeOff size={18} /> : <Eye size={18} />}
        </button>
      </span>
    </F>
  );
}
function GoogleSign({ clientId, callback }: { clientId: string; callback: (credential: string) => void }) {
  const box = useRef<HTMLDivElement>(null),
    latest = useRef(callback);
  latest.current = callback;
  const [bad, setBad] = useState(false);
  useEffect(() => {
    if (!clientId) return;
    const render = () => {
      const google = (window as any).google?.accounts?.id;
      if (!google || !box.current) return;
      try {
        google.initialize({
          client_id: clientId,
          callback: (r: { credential: string }) => latest.current(r.credential),
          auto_select: false,
        });
        google.renderButton(box.current, { locale: "ja", width: 300 });
      } catch {
        setBad(true);
      }
    };
    if ((window as any).google) return render();
    const s = document.createElement("script");
    s.src = "https://accounts.google.com/gsi/client";
    s.async = true;
    s.onload = render;
    s.onerror = () => setBad(true);
    document.head.appendChild(s);
    return () => s.remove();
  }, [clientId]);
  if (!clientId) return null;
  return (
    <>
      <div className="google" ref={box} />
      {bad && <p className="micro muted">Googleに接続できません。メールアドレスを使ってください。</p>}
    </>
  );
}
type PageProps = { title: ReactNode; desc?: string; children: ReactNode; foot?: ReactNode };
function Page({ title, desc, children, foot }: PageProps) {
  return (
    <main className="account-page">
      <div className="account-container">
        <Wordmark />
        <div className="account-box">
          <h1>{title}</h1>
          {desc && <p className="micro muted">{desc}</p>}
          {children}
          {foot}
        </div>
        <A className="back-home" to="/">
          <ArrowLeft size={16} />
          トップページに戻る
        </A>
      </div>
    </main>
  );
}
function DemoLink({ enter }: Pick<EntryProps, "enter">) {
  const { working, error, run } = useWork();
  return (
    <div className="account-demo">
      <button className="link" disabled={working} onClick={() => run(() => enter("demo"))}>
        {working ? <Spinner /> : <CirclePlay size={18} />}
        登録せずにデモを試す
      </button>
      <Message text={error} bad />
    </div>
  );
}
function Agreement({ value, change, error }: { value: boolean; change: (v: boolean) => void; error?: string }) {
  const [reading, setReading] = useState("");
  return (
    <div className="field">
      <div className="accept">
        <input
          id="agree"
          type="checkbox"
          checked={value}
          aria-invalid={!!error}
          onChange={(e) => change(e.target.checked)}
        />
        <div>
          <button type="button" className="link" onClick={() => setReading("terms")}>
            利用規約
          </button>
          と
          <button type="button" className="link" onClick={() => setReading("privacy")}>
            プライバシーポリシー
          </button>
          <label htmlFor="agree">に同意し、実在する患者の情報は登録しません。</label>
        </div>
      </div>
      {error && (
        <small className="danger" role="alert">
          {error}
        </small>
      )}
      {reading && <Policy privacy={reading === "privacy"} close={() => setReading("")} />}
    </div>
  );
}
// Input values and the messages shown under each of them.
function useFields<T extends Record<string, string>>(first: T) {
  const [v, setV] = useState(first),
    [errors, setErrors] = useState<Record<string, string>>({});
  const put = (key: keyof T & string) => ({
    value: v[key],
    change: (text: string) => {
      setV((now) => ({ ...now, [key]: text }));
      setErrors((now) => ({ ...now, [key]: "" }));
    },
    error: errors[key],
  });
  const check = (found: Record<string, string | false>) => {
    const next = Object.fromEntries(Object.entries(found).filter(([, text]) => text)) as Record<string, string>;
    setErrors(next);
    if (Object.keys(next).length) showProblem();
    return !Object.keys(next).length;
  };
  return { v, put, check, errors, setErrors };
}
const mailProblem = (text: string) =>
  !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text.trim()) &&
  "メールアドレスを" + (text.trim() ? "確認" : "入力") + "してください。";
const mailField = {
  title: "メールアドレス",
  req: true,
  type: "email",
  maxLength: 180,
  placeholder: "name@example.com",
};

export function Login({ session, enter, notice }: EntryProps & { notice: string }) {
  const { v, put, check } = useFields({ email: "", password: "" });
  const { working, error, run } = useWork();
  // Checked once, because signing in on this page also changes the session.
  const [signedIn] = useState(session.authenticated && !session.demo);
  if (signedIn) return <Redirect to="/dashboard" replace />;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (check({ email: mailProblem(v.email), password: !v.password && "パスワードを入力してください。" }))
      run(() => enter("login", v));
  };
  return (
    <Page title="ログイン" foot={<DemoLink enter={enter} />}>
      <form className="stack" onSubmit={submit} noValidate>
        {!error && <Message text={notice} />}
        <Text {...mailField} autoComplete="username" {...put("email")} />
        <PasswordInput title="パスワード" autoComplete="current-password" {...put("password")} />
        <A className="link align-end micro" to="/recover">
          パスワードを忘れた方
        </A>
        <Message text={error} bad />
        <button className="btn primary" disabled={working}>
          {working ? <Spinner /> : <LockKeyhole size={16} />}
          ログイン
        </button>
        <GoogleSign clientId={session.googleId} callback={(google) => run(() => enter("login", { google }))} />
        <A className="link center" to="/register">
          初めての方は新規登録
        </A>
      </form>
    </Page>
  );
}
export function Register({ session, enter }: EntryProps) {
  const { v, put, check, errors, setErrors } = useFields({ station: "", code: "", name: "", email: "", password: "" });
  const [join, setJoin] = useState(false),
    [agree, setAgree] = useState(false);
  const { working, error, run, setError } = useWork();
  const place = {
    station: !join && !v.station.trim() && "事業所名を入力してください。",
    code: join && !v.code.trim() && "事業所IDを入力してください。",
  };
  const consent = { agree: !agree && "利用規約とプライバシーポリシーに同意してください。" };
  const send = (google?: string) =>
    run(() => enter("register", { ...(google ? { ...v, google, email: "", password: "" } : v), agree, join }));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (
      check({
        ...place,
        name: !v.name.trim() && "氏名を入力してください。",
        email: mailProblem(v.email),
        password: v.password.length < 8 && "パスワードは8文字以上で入力してください。",
        ...consent,
      })
    )
      send();
  };
  return (
    <Page
      title="新規登録"
      desc={`登録から${trialDays}日間、患者${tiers[0].patients}名まで無料です。実務には作業期限と集計人数だけを使えます。自動課金はありません。`}
      foot={<DemoLink enter={enter} />}
    >
      <form className="stack" onSubmit={submit} noValidate>
        <div className="tabs full" role="group" aria-label="登録方法">
          {["事業所を作成", "事業所に参加"].map((label, i) => (
            <button
              type="button"
              key={label}
              className={join === !!i ? "on" : ""}
              aria-pressed={join === !!i}
              onClick={() => {
                setJoin(!!i);
                setErrors({});
                setError("");
              }}
            >
              {label}
            </button>
          ))}
        </div>
        {join ? (
          <Text
            key="code"
            title="事業所ID"
            req
            maxLength={40}
            autoComplete="off"
            hint="事業所管理者が「マスタ設定」で確認できます。参加後の役割は「事務職員」です。"
            {...put("code")}
          />
        ) : (
          <Text
            key="station"
            title="事業所名"
            req
            maxLength={100}
            autoComplete="off"
            placeholder="例：青葉訪問看護ステーション"
            {...put("station")}
          />
        )}
        <Text title="氏名" req maxLength={70} autoComplete="name" placeholder="例：青葉 みどり" {...put("name")} />
        <Text
          {...mailField}
          autoComplete="username"
          hint="ご担当者の業務用メールアドレスを入力してください。"
          {...put("email")}
        />
        <PasswordInput title="パスワード" autoComplete="new-password" hint="8文字以上" {...put("password")} />
        <Agreement
          value={agree}
          change={(ok) => {
            setAgree(ok);
            setErrors({ ...errors, agree: "" });
          }}
          error={errors.agree}
        />
        <Message text={error} bad />
        <button className="btn primary" disabled={working}>
          {working ? <Spinner /> : <UserRoundPlus size={17} />}
          {join ? "登録して事業所に参加" : "登録して事業所を作成"}
        </button>
        <GoogleSign
          clientId={session.googleId}
          callback={(google) => {
            if (check({ ...place, ...consent })) send(google);
          }}
        />
        <A className="link center" to="/login">
          登録済みの方はログイン
        </A>
      </form>
    </Page>
  );
}
export function Recover() {
  const { v, put, check } = useFields({ email: "", recovery: "", password: "" });
  const [done, setDone] = useState(false);
  const { working, error, run } = useWork();
  if (done)
    return (
      <Page title="パスワードの再設定">
        <div className="stack">
          <Message text="パスワードを変更しました。新しいパスワードでログインしてください。" />
          <A className="btn primary" to="/login">
            ログインへ
          </A>
        </div>
      </Page>
    );
  return (
    <Page title="パスワードの再設定">
      <form
        className="stack"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (
            check({
              email: mailProblem(v.email),
              recovery: !v.recovery.trim() && "復旧コードを入力してください。",
              password: v.password.length < 8 && "パスワードは8文字以上で入力してください。",
            })
          )
            run(async () => {
              await rpc("/auth/recover", v);
              setDone(true);
            });
        }}
      >
        <Text {...mailField} autoComplete="username" {...put("email")} />
        <Text
          title="復旧コード"
          req
          maxLength={90}
          autoComplete="off"
          hint="ログインしている間に「アカウント」で発行したコードです。"
          {...put("recovery")}
        />
        <PasswordInput title="新しいパスワード" autoComplete="new-password" hint="8文字以上" {...put("password")} />
        <Message text={error} bad />
        <button className="btn primary" disabled={working}>
          {working ? <Spinner /> : <LockKeyhole size={16} />}
          パスワードを再設定
        </button>
        <p className="micro muted">
          復旧コードがない場合は、事業所管理者に連絡し、別のメールアドレスで招待を受けてください。
        </p>
        <A className="link center" to="/login">
          ログインに戻る
        </A>
      </form>
    </Page>
  );
}
type Invited = { station: string; email: string; name: string; role: Role; known: boolean };
export function Invitation({ enter, token }: EntryProps & { token: string }) {
  const { v, put, check, errors, setErrors } = useFields({ name: "", password: "" });
  const [invited, setInvited] = useState<Invited | null>(null),
    [problem, setProblem] = useState(""),
    [agree, setAgree] = useState(false);
  const { working, error, run } = useWork();
  useEffect(() => {
    let gone = false;
    rpc<Invited>("/auth/invite", { token })
      .then((r) => {
        if (gone) return;
        setInvited(r);
        put("name").change(r.name);
      })
      .catch((e) => gone || setProblem(errMsg(e)));
    return () => {
      gone = true;
    };
  }, [token]);
  if (problem)
    return (
      <Page title="招待">
        <div className="stack">
          <Message text={problem} bad />
          <A className="btn" to="/login">
            ログインへ
          </A>
        </div>
      </Page>
    );
  if (!invited) return <Loading />;
  const { known } = invited;
  return (
    <Page
      title={
        <>
          「{invited.station}」<span className="unit">に参加</span>
        </>
      }
    >
      <form
        className="stack"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (
            check({
              name: !known && !v.name.trim() && "氏名を入力してください。",
              password: v.password.length < 8 && "パスワードは8文字以上で入力してください。",
              agree: !agree && "利用規約とプライバシーポリシーに同意してください。",
            })
          )
            run(() => enter("join", { token, ...v, agree }));
        }}
      >
        <F title="役割" hint={roleNotes[invited.role]}>
          <input value={invited.role} readOnly />
        </F>
        <F title="メールアドレス">
          <input value={invited.email} readOnly autoComplete="username" />
        </F>
        {known ? (
          <PasswordInput
            title="パスワード"
            autoComplete="current-password"
            hint="登録済みのメールアドレスです。普段のパスワードを入力してください。"
            {...put("password")}
          />
        ) : (
          <>
            <Text title="氏名" req maxLength={70} autoComplete="name" {...put("name")} />
            <PasswordInput
              title="パスワード"
              autoComplete="new-password"
              hint="8文字以上。次からのログインに使います。"
              {...put("password")}
            />
          </>
        )}
        <Agreement
          value={agree}
          change={(ok) => {
            setAgree(ok);
            setErrors({ ...errors, agree: "" });
          }}
          error={errors.agree}
        />
        <Message text={error} bad />
        <button className="btn primary" disabled={working}>
          {working ? <Spinner /> : <UserRoundPlus size={17} />}
          {known ? "事業所に参加" : "登録して参加"}
        </button>
      </form>
    </Page>
  );
}
