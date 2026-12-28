import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import { flushSync } from "react-dom";
import { Redirect, Route, Switch, useLocation, useSearch } from "wouter";
import { CheckCircle2, CircleAlert, X } from "lucide-react";
import { isAdmin, mayDelete, mayEdit, statuses, type Start, type State } from "@shared/schema";
import { ApiError, downloadFile, onExpired, queryClient, rpc } from "@/lib/queryClient";
import {
  Confirm,
  Context,
  errMsg,
  go,
  Loading,
  Message,
  passGuard,
  type Answer,
  type DeskState,
  type Question,
} from "./ui";
import { Shell } from "./Shell";
import { Dashboard } from "./Dashboard";
import { Renewals } from "./Renewals";
import { PatientDetail, PatientForm, PatientList } from "./Patients";
import { OrderDetail, OrderForm, OrderList } from "./Instructions";
import { Requests } from "./Requests";
import { Settings } from "./Settings";
import { Plan } from "./Plan";
import { Manual } from "./Manual";
import { Announcements, Feedback } from "./Support";
import { Backup, ConsentLog, AuditLog, Merge, Organization } from "./Admin";
import { Account } from "./Account";
import { Landing } from "./Public";
import { Invitation, Login, Recover, Register } from "./Entry";
import { Operator } from "./Operator";
import "./work.css";

const key = ["/state"];
const titles: [RegExp, string][] = [
  [/^\/dashboard/, "ダッシュボード"],
  [/^\/renewals/, "更新チェック表"],
  [/^\/patients\/new/, "新規患者登録"],
  [/^\/patients/, "患者管理"],
  [/^\/instructions\/new/, "指示書登録"],
  [/^\/instructions/, "指示書管理"],
  [/^\/request-documents/, "依頼文作成"],
  [/^\/settings/, "マスタ設定"],
  [/^\/plan/, "プラン管理"],
  [/^\/manual/, "マニュアル"],
  [/^\/feedback/, "フィードバック"],
  [/^\/announcements/, "お知らせ"],
  [/^\/organizations/, "組織管理"],
  [/^\/backup/, "データバックアップ"],
  [/^\/audit-log/, "監査ログ"],
  [/^\/patient-merge/, "重複患者統合"],
  [/^\/consent-log/, "同意ログ"],
  [/^\/account/, "アカウント"],
  [/^\/login/, "ログイン"],
  [/^\/register/, "新規登録"],
  [/^\/recover/, "パスワードの再設定"],
  [/^\/invite/, "招待"],
  [/^\/operator/, "運営者ページ"],
];

function Workspace({ leave }: { leave: DeskState["leave"] }) {
  const [path] = useLocation();
  const [question, setQuestion] = useState<(Question & { answer: (ok: boolean) => void }) | null>(null),
    [toast, setToast] = useState<{ text: string; bad: boolean; at: number } | null>(null);
  // The data may have just arrived together with the session.
  const state = useQuery<State>({ queryKey: key, refetchInterval: 90000, staleTime: 10000 });
  const s = state.data;
  const status = useMemo(() => (s ? statuses(s, s.today) : new Map()), [s]);
  const notify = useCallback((text: string, bad = false) => setToast({ text, bad, at: Date.now() }), []);
  useEffect(() => {
    if (!toast || toast.bad) return;
    const t = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(t);
  }, [toast]);
  const lastPath = useRef(path);
  useEffect(() => {
    if (lastPath.current !== path) window.scrollTo(0, 0);
    lastPath.current = path;
  }, [path]);
  if (!s)
    return state.isError ? (
      <div className="account-page">
        <div className="account-box stack">
          <h1>データを開けませんでした</h1>
          <Message text={errMsg(state.error)} bad />
          <button className="btn primary" onClick={() => state.refetch()}>
            再読み込み
          </button>
          <button className="btn" onClick={() => leave()}>
            ログイン画面に戻る
          </button>
        </div>
      </div>
    ) : (
      <Loading />
    );
  const reload = async () => (await state.refetch()).data;
  const act = async (action: string, data: any = {}, done?: string): Promise<Answer> => {
    await queryClient.cancelQueries({ queryKey: key });
    try {
      const { revision } = queryClient.getQueryData<State>(key)!;
      const r = await rpc<Answer>("/action", { action, data, revision });
      if (r.state) queryClient.setQueryData(key, r.state);
      if (done) notify(done);
      return r;
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) await reload();
      throw e;
    }
  };
  const ask = (q: Question) =>
    new Promise<boolean>((resolve) =>
      setQuestion({
        ...q,
        answer: (ok) => {
          setQuestion(null);
          resolve(ok);
        },
      }),
    );
  const download = async (type: string, extra?: object) => {
    try {
      await downloadFile(type, extra);
      if (["csv", "backup"].includes(type)) await reload();
    } catch (e) {
      notify(errMsg(e), true);
    }
  };
  const context: DeskState = {
    s,
    status,
    can: mayEdit(s.me.role) && !s.locked,
    canDelete: mayDelete(s.me.role) && !s.locked,
    admin: isAdmin(s.me.role) && !s.locked,
    manage: isAdmin(s.me.role),
    act,
    reload,
    ask,
    notify,
    download,
    leave,
  };
  const owner = (page: JSX.Element) => (isAdmin(s.me.role) ? page : <Redirect to="/dashboard" replace />);
  return (
    <Context.Provider value={context}>
      <Shell path={path} key={s.station}>
        <Switch>
          <Route path="/dashboard">
            <Dashboard />
          </Route>
          <Route path="/renewals">
            <Renewals />
          </Route>
          <Route path="/patients">
            <PatientList />
          </Route>
          <Route path="/patients/new">
            <PatientForm />
          </Route>
          <Route path="/patients/:id/edit">{({ id }) => <PatientForm key={id} id={id} />}</Route>
          <Route path="/patients/:id">{({ id }) => <PatientDetail key={id} id={id} />}</Route>
          <Route path="/instructions">
            <OrderList />
          </Route>
          <Route path="/instructions/new">
            <OrderForm />
          </Route>
          <Route path="/instructions/:id/edit">{({ id }) => <OrderForm key={id} id={id} />}</Route>
          <Route path="/instructions/:id">{({ id }) => <OrderDetail key={id} id={id} />}</Route>
          <Route path="/request-documents">
            <Requests />
          </Route>
          <Route path="/settings">
            <Settings />
          </Route>
          <Route path="/plan">
            <Plan />
          </Route>
          <Route path="/manual">
            <Manual />
          </Route>
          <Route path="/feedback">
            <Feedback />
          </Route>
          <Route path="/announcements">
            <Announcements />
          </Route>
          <Route path="/account">
            <Account />
          </Route>
          <Route path="/organizations">{owner(<Organization />)}</Route>
          <Route path="/backup">{owner(<Backup />)}</Route>
          <Route path="/audit-log">{owner(<AuditLog />)}</Route>
          <Route path="/patient-merge">{owner(<Merge />)}</Route>
          <Route path="/consent-log">{owner(<ConsentLog />)}</Route>
          <Route>
            <Redirect to="/dashboard" replace />
          </Route>
        </Switch>
      </Shell>
      {question && <Confirm {...question} />}
      <div className="toasts" aria-live="polite" role="status">
        {toast && (
          <div className={"toast " + (toast.bad ? "bad" : "")} key={toast.at}>
            {toast.bad ? <CircleAlert size={18} /> : <CheckCircle2 size={18} />}
            <span>{toast.text}</span>
            <button className="icon-btn" aria-label="メッセージを閉じる" onClick={() => setToast(null)}>
              <X size={16} />
            </button>
          </div>
        )}
      </div>
    </Context.Provider>
  );
}

const publicPages = /^\/(login|register|recover|invite|operator)(\/|$)/;
function Pages() {
  const [path] = useLocation(),
    search = useSearch();
  const [session, setSession] = useState<Start | null>(null),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [attempt, setAttempt] = useState(0);
  const home = path === "/",
    open = home || publicPages.test(path);
  const begin = ({ state, ...next }: Start) => {
    if (state) queryClient.setQueryData(key, state);
    setSession(next);
  };
  useEffect(() => {
    let gone = false;
    setError("");
    rpc<Start>("/bootstrap", { state: !open })
      .then((r) => gone || begin(r))
      .catch((e) => gone || setError(errMsg(e)));
    return () => {
      gone = true;
    };
  }, [attempt]);
  useEffect(
    () =>
      onExpired(() => {
        setNotice("ログインの有効期限が切れました。もう一度ログインすると、元の画面に戻ります。");
        setSession((x) => x && { ...x, authenticated: false, demo: false });
        queryClient.clear();
      }),
    [],
  );
  useEffect(() => {
    const title = titles.find(([p]) => p.test(path))?.[1];
    document.title = title ? title + "｜訪看しおり" : "訪看しおり｜訪問看護指示書の期限管理";
  }, [path]);
  const enter = async (action: string, data: object = {}) => {
    const next = await rpc<Start>("/auth/" + action, data);
    queryClient.clear();
    // The new session has to be in place before the address changes.
    flushSync(() => {
      setNotice("");
      setError("");
      begin(next);
    });
    const to = new URLSearchParams(search).get("next") || "";
    // Only a path inside this app is accepted as the place to return to.
    go(/^\/(?![/\\])/.test(to) && !publicPages.test(to) ? to : "/dashboard", { force: true, replace: true });
  };
  const leave = async (text = "") => {
    if (!(await passGuard())) return;
    const next = await rpc<Start>("/auth/logout");
    queryClient.clear();
    flushSync(() => {
      setNotice(text);
      setSession(next);
    });
    go("/login", { force: true, replace: true });
  };
  if (!home && error)
    return (
      <div className="account-page">
        <div className="account-box stack">
          <h1>サーバーに接続できませんでした</h1>
          <Message text={error} bad />
          <button className="btn primary" onClick={() => setAttempt((n) => n + 1)}>
            再接続
          </button>
        </div>
      </div>
    );
  if (!home && !session) return <Loading />;
  const current = session || { googleId: "", authenticated: false, demo: false };
  if (!open)
    return current.authenticated ? (
      <Workspace leave={leave} />
    ) : (
      <Redirect to={"/login?next=" + encodeURIComponent(path + (search && "?" + search))} replace />
    );
  const props = { session: current, enter };
  return (
    <Switch>
      <Route path="/">
        <Landing {...props} />
      </Route>
      <Route path="/login">
        <Login {...props} notice={notice} />
      </Route>
      <Route path="/register">
        <Register {...props} />
      </Route>
      <Route path="/recover">
        <Recover />
      </Route>
      <Route path="/invite/:token">{({ token }) => <Invitation {...props} token={token} />}</Route>
      <Route path="/operator">
        <Operator />
      </Route>
      <Route>
        <Redirect to="/" replace />
      </Route>
    </Switch>
  );
}
export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <Pages />
    </QueryClientProvider>
  );
}
