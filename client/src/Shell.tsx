import { useEffect, useState, type ReactNode } from "react";
import {
  Bell,
  BookOpen,
  Building2,
  ChevronDown,
  CalendarCheck,
  ClipboardList,
  CreditCard,
  DatabaseBackup,
  FileSearch,
  LayoutDashboard,
  LogOut,
  Mail,
  Menu,
  MessageSquare,
  Settings2,
  ShieldCheck,
  Users,
  UsersRound,
  X,
  type LucideIcon,
} from "lucide-react";
import { days, longDate, planEnd, policy, type State } from "@shared/schema";
import { queryClient, rpc } from "@/lib/queryClient";
import { A, errMsg, go, passGuard, useDesk, Wordmark } from "./ui";

type Item = [path: string, label: string, icon: LucideIcon];
const menu: Item[] = [
  ["/dashboard", "ダッシュボード", LayoutDashboard],
  ["/renewals", "更新チェック表", CalendarCheck],
  ["/patients", "患者管理", Users],
  ["/instructions", "指示書管理", ClipboardList],
  ["/request-documents", "依頼文作成", Mail],
  ["/settings", "マスタ設定", Settings2],
  ["/plan", "プラン管理", CreditCard],
  ["/manual", "マニュアル", BookOpen],
  ["/feedback", "フィードバック", MessageSquare],
  ["/announcements", "お知らせ", Bell],
];
const adminMenu: Item[] = [
  ["/organizations", "組織管理", Building2],
  ["/backup", "データバックアップ", DatabaseBackup],
  ["/audit-log", "監査ログ", FileSearch],
  ["/patient-merge", "重複患者統合", UsersRound],
  ["/consent-log", "同意ログ", ShieldCheck],
];
// Moves to another practice the person belongs to.
export async function enterStation(station: string) {
  if (!(await passGuard())) return;
  await queryClient.cancelQueries({ queryKey: ["/state"] });
  queryClient.setQueryData(["/state"], await rpc<State>("/enter", { station }));
  go("/dashboard", { force: true });
}
function Strip() {
  const { s, manage, act, ask, notify, leave } = useDesk();
  // The trial is short, so the person who can choose a plan is told a week before it ends.
  const ending = manage && !s.demo && !s.locked && days(planEnd(s), s.today) <= 7;
  const reset = async () => {
    if (
      !(await ask({
        title: "デモを初期化しますか？",
        text: "デモで追加・変更した内容を消し、最初のサンプルデータに戻します。",
        action: "初期化する",
        danger: true,
      }))
    )
      return;
    await act("demo.reset", {}, "デモを最初の状態に戻しました。").catch((e) => notify(errMsg(e), true));
  };
  return (
    <>
      {s.demo ? (
        <div className="strip">
          <span>デモを表示しています。登録されている情報はすべて架空です。</span>
          <button className="link" onClick={reset}>
            デモを初期化
          </button>
          <button className="link" onClick={() => leave().then(() => go("/register"))}>
            新規登録へ
          </button>
        </div>
      ) : (
        <div className="strip">
          <span>先行利用版：実務は更新チェック表の集計のみです。実在する患者の情報や書類は登録できません。</span>
        </div>
      )}
      {!s.demo && s.me.version !== policy && (
        <div className="strip warn" role="status">
          <span>利用規約とプライバシーポリシーを更新しました。内容を確認して、同意してください。</span>
          <A className="link" to="/account">
            確認する
          </A>
        </div>
      )}
      {ending && (
        <div className="strip warn" role="status">
          <span>
            {s.paidThrough ? "有料の利用期間" : "無料期間"}は{longDate(planEnd(s))}までです。自動更新はありません。
          </span>
          <A className="link" to="/plan">
            料金と申込を確認
          </A>
        </div>
      )}
      {s.locked && (
        <div className="strip warn" role="status">
          <span>
            {(s.settings.tier ? "契約期間が" : "無料期間が") + longDate(planEnd(s))}
            に終了したため、現在は閲覧とデータの出力だけができます。
          </span>
          <A className="link" to="/plan">
            プラン管理を開く
          </A>
        </div>
      )}
    </>
  );
}
export function Shell({ path, children }: { path: string; children: ReactNode }) {
  const { s, manage, leave, notify, ask } = useDesk();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [path]);
  useEffect(() => {
    if (!open) return;
    const press = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", press);
    return () => document.removeEventListener("keydown", press);
  }, [open]);
  const links = (list: Item[]) =>
    list.map(([to, label, Icon]) => {
      const on = path === to || path.startsWith(to + "/");
      return (
        <A key={to} to={to} className={on ? "selected" : ""} aria-current={on ? "page" : undefined}>
          <Icon size={18} />
          {label}
        </A>
      );
    });
  const exit = async () => {
    if (
      await ask({
        title: "ログアウトしますか？",
        text: s.demo
          ? "同じブラウザなら、ログイン画面の「登録せずにデモを試す」から続きに戻れます。"
          : "次に使うときは、メールアドレスとパスワードでログインします。",
        action: "ログアウト",
      })
    )
      await leave().catch((e) => notify(errMsg(e), true));
  };
  return (
    <div className="desk">
      <a className="skip-link" href="#main">
        本文へ移動
      </a>
      <div className="phone-bar">
        <button className="icon-btn" aria-label="メニューを開く" aria-expanded={open} onClick={() => setOpen(true)}>
          <Menu size={21} />
        </button>
        <Wordmark to="/dashboard" />
      </div>
      {open && <button className="side-shade" aria-label="メニューを閉じる" onClick={() => setOpen(false)} />}
      <aside className={"side " + (open ? "opened" : "")}>
        <div className="side-logo">
          <Wordmark to="/dashboard" />
          <button className="icon-btn side-close" aria-label="メニューを閉じる" onClick={() => setOpen(false)}>
            <X size={20} />
          </button>
        </div>
        <nav aria-label="メニュー">
          {links(menu)}
          {manage && (
            <>
              <p className="side-group">管理者</p>
              {links(adminMenu)}
            </>
          )}
        </nav>
        <div className="side-lower">
          {s.mine.length > 1 && (
            // Practices often share their first words, so the name wraps instead of being cut off.
            <span className="station-pick">
              <span aria-hidden="true">{s.mine.find((m) => m.id === s.station)?.name}</span>
              <ChevronDown size={15} />
              <select
                aria-label="表示する事業所"
                value={s.station}
                onChange={(e) => enterStation(e.target.value).catch((e) => notify(errMsg(e), true))}
              >
                {s.mine.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </span>
          )}
          <A className="user-block" to="/account" aria-label={s.me.name + "のアカウント"}>
            <span className="user-initial" aria-hidden="true">
              {s.me.name.slice(0, 1)}
            </span>
            <span>
              <b>{s.me.name}</b>
              <small>{s.me.role}</small>
            </span>
          </A>
          <button className="btn logout" onClick={exit}>
            <LogOut size={16} />
            ログアウト
          </button>
        </div>
      </aside>
      <div className="main-frame">
        <Strip />
        <main className="work-main" id="main" tabIndex={-1}>
          {children}
        </main>
      </div>
    </div>
  );
}
