import { useState } from "react";
import { KeyRound } from "lucide-react";
import { longDate, policy } from "@shared/schema";
import {
  CopyButton,
  F,
  Message,
  Modal,
  PageTitle,
  Panel,
  Row,
  showProblem,
  Spinner,
  Text,
  useDesk,
  useGuard,
  useWork,
} from "./ui";
import { PasswordInput } from "./Entry";
import { Policy } from "./Public";

function NamePanel() {
  const { s, act } = useDesk();
  const [name, setName] = useState(s.me.name),
    [bad, setBad] = useState("");
  const { working, error, run } = useWork();
  const dirty = name !== s.me.name;
  useGuard(dirty && !working, true);
  return (
    <Panel title="プロフィール">
      <form
        className="stack"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) {
            setBad("氏名を入力してください。");
            return showProblem();
          }
          run(async () => {
            await act("account.name", { name }, "氏名を保存しました。");
            setName(name.trim());
          });
        }}
      >
        <Text
          title="氏名"
          req
          maxLength={70}
          autoComplete="name"
          value={name}
          change={(v) => {
            setName(v);
            setBad("");
          }}
          error={bad}
        />
        <dl className="facts">
          <Row name="メールアドレス">{s.me.email}</Row>
          <Row name="事業所">{s.settings.name}</Row>
          <Row name="役割">{s.me.role}</Row>
          <Row name="登録日">{longDate(s.me.joined)}</Row>
        </dl>
        <Message text={error} bad />
        <div className="inline end">
          <button className="btn primary" disabled={working || !dirty}>
            {working && <Spinner />}
            保存する
          </button>
        </div>
      </form>
    </Panel>
  );
}
function PasswordPanel() {
  const { act } = useDesk();
  const [v, setV] = useState({ current: "", password: "" }),
    [errors, setErrors] = useState<Record<string, string>>({});
  const { working, error, run } = useWork();
  const put = (key: keyof typeof v) => ({
    value: v[key],
    change: (text: string) => {
      setV({ ...v, [key]: text });
      setErrors({ ...errors, [key]: "" });
    },
    error: errors[key],
  });
  return (
    <Panel title="パスワードの変更">
      <form
        className="stack"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          const found = {
            current: v.current ? "" : "現在のパスワードを入力してください。",
            password: v.password.length < 8 ? "新しいパスワードは8文字以上で入力してください。" : "",
          };
          setErrors(found);
          if (found.current || found.password) return showProblem();
          run(async () => {
            await act("account.password", v, "パスワードを変更しました。");
            setV({ current: "", password: "" });
          });
        }}
      >
        <div className="grid2">
          <PasswordInput title="現在のパスワード" autoComplete="current-password" {...put("current")} />
          <PasswordInput title="新しいパスワード" autoComplete="new-password" hint="8文字以上" {...put("password")} />
        </div>
        <Message text={error} bad />
        <div className="inline end">
          <small className="muted">変更すると、発行済みの復旧コードは使えなくなります。</small>
          <button className="btn primary" disabled={working}>
            {working && <Spinner />}
            パスワードを変更
          </button>
        </div>
      </form>
    </Panel>
  );
}
function Recovery({ close }: { close: () => void }) {
  const { act } = useDesk();
  const [current, setCurrent] = useState(""),
    [code, setCode] = useState("");
  const { working, error, run } = useWork();
  return (
    <Modal title="復旧コードの発行" size="sm" onClose={close} busy={working} keep={!!code}>
      {code ? (
        <div className="stack">
          <p>パスワードを忘れたときに使うコードです。閉じると再表示できないため、安全な場所に控えてください。</p>
          <F title="復旧コード">
            <input value={code} readOnly onFocus={(e) => e.target.select()} />
          </F>
          <div className="inline end">
            <CopyButton text={code} />
            <button className="btn primary" onClick={close}>
              閉じる
            </button>
          </div>
        </div>
      ) : (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            run(async () => setCode((await act("account.recovery", { current })).code || ""));
          }}
        >
          <p>本人確認のため、現在のパスワードを入力してください。以前に発行したコードは使えなくなります。</p>
          <PasswordInput
            title="現在のパスワード"
            autoComplete="current-password"
            value={current}
            change={setCurrent}
            autoFocus
          />
          <Message text={error} bad />
          <div className="inline end">
            <button type="button" className="btn" onClick={close} disabled={working}>
              キャンセル
            </button>
            <button className="btn primary" disabled={working || !current}>
              {working && <Spinner />}
              発行する
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
export function Account() {
  const { s, act } = useDesk();
  const [recovering, setRecovering] = useState(false),
    [reading, setReading] = useState("");
  const { working, error, run } = useWork();
  const outdated = s.me.version !== policy;
  return (
    <>
      <PageTitle title="アカウント" desc="自分の氏名とパスワード、同意した規約を確認します。" />
      <NamePanel />
      {s.me.method === "パスワード" ? (
        <>
          <PasswordPanel />
          <Panel title="復旧コード" desc="パスワードを忘れたときに、自分で再設定するためのコードです。">
            <button className="btn" onClick={() => setRecovering(true)}>
              <KeyRound size={16} />
              復旧コードを発行
            </button>
          </Panel>
        </>
      ) : (
        <Panel title="ログイン方法">
          <p>
            {s.me.method === "Google" ? "Googleアカウントでログインしています。" : "デモにはパスワードがありません。"}
          </p>
        </Panel>
      )}
      <Panel title="規約への同意" id="consent">
        <div className="stack">
          <dl className="facts">
            <Row name="同意したバージョン">{s.me.version}</Row>
            <Row name="現在のバージョン">{policy}</Row>
          </dl>
          <div className="inline">
            <button className="btn sm-btn" onClick={() => setReading("terms")}>
              利用規約を開く
            </button>
            <button className="btn sm-btn" onClick={() => setReading("privacy")}>
              プライバシーポリシーを開く
            </button>
            {outdated && (
              <button
                className="btn sm-btn primary"
                disabled={working}
                onClick={() => run(() => act("account.consent", {}, "最新の規約に同意しました。"))}
              >
                {working && <Spinner />}
                最新の規約に同意する
              </button>
            )}
          </div>
          <Message text={error} bad />
        </div>
      </Panel>
      {recovering && <Recovery close={() => setRecovering(false)} />}
      {reading && <Policy privacy={reading === "privacy"} close={() => setReading("")} />}
    </>
  );
}
