import React, { useCallback, useEffect, useRef, useState } from "react";
import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import { Router, Switch, Route, useLocation } from "wouter";
import { useHashLocation } from "wouter/use-hash-location";
import { historyOnly, type Start, type State } from "@shared/schema";
import { queryClient, apiRequest, rpc, setProof, ticketDownload } from "@/lib/queryClient";
import {
  Context,
  go,
  Message,
  Spinner,
  Verify,
  errMsg,
  Modal,
  type Answer,
  type DeskState,
  type Layer,
} from "./ui";
import { Landing, Account, Policy } from "./Public";
import { Desk } from "./Desk";
import { MemoEditor, OrderDetails, OrderEditor, PatientEditor } from "./Editors";
import { ImportPatients } from "./ImportPatients";
import { Viewer } from "./Originals";
import { LetterEditor, TemplateEditor } from "./Letters";
import { SettingsPage, Guide, TeamEditor, MailDetails, Backups } from "./Settings";
import "./work.css";

function LayerBody({ layer: l, s, close }: { layer: Layer; s: State; close: () => void }) {
  const p = s.patients.find((p) => p.id === (l.patient || (l.kind === "patient" ? l.id : "")));
  const order = s.orders.find((o) => o.id === l.id);
  const member = s.members.find((m) => m.id === l.id),
    mail = s.outbox.find((m) => m.id === l.id);
  switch (l.kind) {
    case "order":
      return <OrderEditor order={order} patient={p} next={l.next} ai={l.ai} />;
    case "patient":
      return <PatientEditor patient={p} />;
    case "csv":
      return <ImportPatients />;
    case "template":
      return <TemplateEditor template={s.templates.find((t) => t.id === l.id)} />;
    case "memo":
      if (p) return <MemoEditor patient={p} memo={p.memos.find((m) => m.id === l.id)} />;
      break;
    case "detail":
      if (order) return <OrderDetails order={order} />;
      break;
    case "view":
      if (order) return <Viewer order={order} file={l.file} quit={close} />;
      break;
    case "letter":
      if (order)
        return (
          <LetterEditor
            order={order}
            letter={s.letters.find((y) => y.id === l.letter)}
            viewOnly={l.viewOnly}
          />
        );
      break;
    case "team":
      if (member) return <TeamEditor member={member} />;
      break;
    case "mail":
      if (mail) return <MailDetails mail={mail} />;
      break;
    case "backup":
      return <Backups />;
    case "policy":
      return <Policy close={close} />;
  }
  return (
    <Modal title="記録が見つかりません" onClose={close}>
      一覧を再読み込みしてください。
    </Modal>
  );
}
type Decision = {
  title: string;
  text: string;
  action: string;
  danger: boolean;
  resolve: (ok: boolean) => void;
};
const waitView = (
  <div className="loading-view" aria-live="polite">
    <Spinner />
    読み込んでいます
  </div>
);
function Workspace({ path, logout }: { path: string; logout: () => void }) {
  const [layers, setLayers] = useState<Layer[]>([]),
    [question, setQuestion] = useState<Decision | null>(null),
    [banner, setBanner] = useState<{ text: string; bad: boolean } | null>(null);
  const [dlError, setDlError] = useState("");
  const state = useQuery<State>({
    queryKey: ["/api/state"],
    refetchInterval: layers.length || path.includes("/settings") ? false : 90000,
    refetchIntervalInBackground: false,
  });
  const show = (l: Layer) => {
    setDlError("");
    setLayers((all) => [...all, l]);
  };
  const close = useCallback(() => setLayers((all) => all.slice(0, -1)), []),
    clear = useCallback(() => setLayers([]), []);
  const ask = (text: string, action = "確認", danger = false, title = "内容を確認してください") =>
    new Promise<boolean>((resolve) =>
      setQuestion({
        text,
        title,
        action,
        danger,
        resolve: (a: boolean) => {
          setQuestion(null);
          resolve(a);
        },
      }),
    );
  const notify = (text: string, bad = false) => {
    setBanner({ text, bad });
    if (!layers.length) window.scrollTo(0, 0);
  };
  const reload = async () => {
    const q = await state.refetch();
    if (q.error) throw q.error;
    return q.data;
  };
  useEffect(() => {
    setLayers([]);
    setBanner(null);
    setQuestion(null);
    setDlError("");
  }, [path]);
  useEffect(() => {
    if (!layers.length && banner) {
      window.scrollTo(0, 0);
      if (!banner.bad) {
        const t = window.setTimeout(() => setBanner(null), 6500);
        return () => clearTimeout(t);
      }
    }
  }, [banner, layers.length]);
  const s = state.data;
  if (state.isPending) return waitView;
  if (state.isError || !s)
    return (
      <div className="account-page">
        <div className="account-box stack">
          <h1>台帳を開けませんでした</h1>
          <Message text={errMsg(state.error)} bad />
          <button className="btn" onClick={() => state.refetch()}>
            再読み込み
          </button>
          <button className="btn primary" onClick={logout}>
            ログイン画面に戻る
          </button>
        </div>
      </div>
    );
  const act = async (action: string, data: any = {}, ok?: string): Promise<Answer> => {
    await queryClient.cancelQueries({ queryKey: ["/api/state"] });
    const r = await rpc("/action", { action, data, revision: s.revision });
    queryClient.setQueryData(["/api/state"], r.state);
    if (ok) notify(ok);
    return r;
  };
  const download = async (type: string, id?: string, extra?: any) => {
    try {
      await ticketDownload(type, id, extra);
    } catch (e) {
      setDlError(errMsg(e));
    }
  };
  const admin = s.me.role === "管理者",
    can = (admin || s.me.role === "職員") && !historyOnly(s, s.today);
  const context: DeskState = { s, admin, can, act, show, close, clear, ask, notify, reload, download };
  return (
    <Context.Provider value={context}>
      <Desk path={path} logout={logout} banner={banner} clearBanner={() => setBanner(null)}>
        {path === "/app/help" ? <Guide /> : <SettingsPage section={path.split("/")[3]} key={path} />}
      </Desk>
      {layers.map((l, i) => (
        <LayerBody key={i + l.kind + (l.id || "")} layer={l} s={s} close={close} />
      ))}
      {question && <Verify {...question} />}
      {dlError && (
        <Modal title="ダウンロードできませんでした" size="sm" onClose={() => setDlError("")}>
          <Message bad text={dlError} />
        </Modal>
      )}
    </Context.Provider>
  );
}
function Routes() {
  const [path] = useLocation();
  const [session, setSession] = useState<Start | null>(null),
    [error, setError] = useState(""),
    [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const revision = useRef(0);
  const save = (r: Start) => {
    setProof(r.proof || "");
    setSession(r);
  };
  useEffect(() => {
    const id = ++revision.current;
    setError("");
    rpc("/bootstrap", {})
      .then((r) => {
        if (id === revision.current) save(r);
      })
      .catch((e) => {
        if (id === revision.current) setError(errMsg(e));
      });
    return () => {
      revision.current++;
    };
  }, [attempt]);
  useEffect(() => {
    window.scrollTo(0, 0);
    const onPage = path.startsWith("/app");
    document.title =
      "訪看しおり｜" +
      (onPage
        ? "訪問看護の指示書管理"
        : path.startsWith("/register")
          ? "新規登録"
          : path === "/login"
            ? "ログイン"
            : "訪問看護指示書の期限管理");
  }, [path]);
  const enter = async (a: string, data?: any) => {
    revision.current++;
    const next = await rpc("/auth/" + a, data || {});
    queryClient.removeQueries({ queryKey: ["/api/state"] });
    save(next);
    setError("");
    go("/app");
  };
  const logout = async () => {
    setBusy(true);
    try {
      const r = await rpc("/auth/logout", {});
      queryClient.clear();
      save(r);
      go("/login");
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };
  const onDesk = path.startsWith("/app");
  if (error && path !== "/")
    return (
      <div className="account-page">
        <div className="account-box stack">
          <h1>サーバーに接続できませんでした</h1>
          <Message text={error} bad />
          <button className="btn primary" onClick={() => setAttempt((x) => x + 1)}>
            再接続
          </button>
          <a className="link" href="#/">
            トップに戻る
          </a>
        </div>
      </div>
    );
  if ((!session && path !== "/") || busy) return waitView;
  const current = session || { authenticated: false, googleId: "" };
  if (onDesk && current.authenticated) return <Workspace path={path} logout={logout} />;
  if (onDesk || path.startsWith("/register") || path === "/login" || path === "/reset")
    return <Account key={path} path={path} session={current} enter={enter} />;
  return <Landing session={current} enter={enter} />;
}
export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <Router hook={useHashLocation}>
        <Switch>
          <Route>
            <Routes />
          </Route>
        </Switch>
      </Router>
    </QueryClientProvider>
  );
}
