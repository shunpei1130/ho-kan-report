import { ArrowRight, ClipboardList, FilePlus2, Mail, UserPlus } from "lucide-react";
import { kindOf, longDate, tiers, type Order } from "@shared/schema";
import { A, PageTitle, Panel, StatusTag, useDesk } from "./ui";
import { RenewalSummary } from "./Renewals";
import { isPending, workload } from "@shared/billing";

export const count = (n: number, unit: string) => n.toLocaleString("ja-JP") + unit;
export const quota = (used: number, max: number, unit: string) =>
  Number.isFinite(max) ? `${used}/${max}${unit}` : `${used}${unit}（無制限）`;
export function Meter({ name, used, max, unit }: { name: string; used: number; max: number; unit: string }) {
  return (
    <div className="meter">
      <span>{name}</span>
      <b>{quota(used, max, unit)}</b>
      {Number.isFinite(max) && <progress max={max} value={Math.min(used, max)} aria-label={name} />}
    </div>
  );
}
function OrderRows({ list, by }: { list: Order[]; by: "createdAt" | "end" }) {
  const { s, status } = useDesk();
  return (
    <ul className="rows">
      {list.map((o) => (
        <li key={o.id}>
          <A to={"/instructions/" + o.id}>
            <span>
              <b>{s.patients.find((p) => p.id === o.patient)?.name}</b>
              <small>{kindOf(s.kinds, o.kind).name}</small>
            </span>
            <span>
              <StatusTag status={status.get(o.id)} />
              <small>
                {by === "end" ? longDate(o.end) + "まで・" + status.get(o.id)?.rest : longDate(o.createdAt) + "登録"}
              </small>
            </span>
          </A>
        </li>
      ))}
    </ul>
  );
}
const steps = [
  ["患者を登録する", "手入力のほか、CSVや保険証の写真からも登録できます。", "/patients", "患者管理へ"],
  [
    "指示書を登録する",
    "届いた指示書の写真やPDFを読み取り、内容を確かめて保存します。",
    "/instructions",
    "指示書管理へ",
  ],
  [
    "依頼文を作成する",
    "次の指示書が必要になったら、医師あての依頼文を作ります。",
    "/request-documents",
    "依頼文作成へ",
  ],
];
const guide = [
  ["患者の登録", "「患者管理」の「新規患者登録」から登録します。CSVを使うと、まとめて登録できます。"],
  ["指示書の登録", "患者と種類、開始日を選ぶと、終了日が自動で入ります。原本の写真やPDFも一緒に保存できます。"],
  ["指示書の管理", "期限が近い順に並びます。「期限間近」は残り30日以内、「期限切れ」は終了日を過ぎた指示書です。"],
  ["依頼文の作成", "患者とテンプレートを選ぶと文面が入ります。作成した依頼文はPDFで保存できます。"],
  ["契約・退会", "料金、申込、入金の確認は「プラン管理」、事業所の退会は「マスタ設定」の一番下から行います。"],
];
export function Dashboard() {
  const { s, status, manage } = useDesk();
  const all = s.orders.filter((o) => status.has(o.id)),
    tally = (key: string) => all.filter((o) => status.get(o.id)?.key === key).length;
  const recent = [...all].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 5);
  const near = all
    .filter((o) => status.get(o.id)?.key === "soon")
    .sort((a, b) => a.end.localeCompare(b.end))
    .slice(0, 5);
  const tier = tiers[s.settings.tier],
    late = tally("late"),
    soon = tally("soon");
  return (
    <>
      <PageTitle title="ダッシュボード" />
      <RenewalSummary />
      <div className="stats">
        <A to="/patients" className="stat">
          <span>登録患者数</span>
          <b>{count(s.usage.patients, "名")}</b>
        </A>
        <A to="/instructions" className="stat">
          <span>今月の指示書作成</span>
          <b>{count(s.usage.orders, "件")}</b>
        </A>
        <div className="stat">
          <span>訪問指示書の有効期限</span>
          <dl>
            <div>
              <dt>期限切れ</dt>
              <dd className={late ? "late" : ""}>
                <A to="/instructions?status=期限切れ">{count(late, "件")}</A>
              </dd>
            </div>
            <div>
              <dt>期限間近</dt>
              <dd className={soon ? "soon" : ""}>
                <A to="/instructions?status=期限間近">{count(soon, "件")}</A>
              </dd>
            </div>
          </dl>
        </div>
        <div className="stat">
          <span>指示書の状況</span>
          <dl>
            <div>
              <dt>有効</dt>
              <dd>{count(tally("valid"), "件")}</dd>
            </div>
            <div>
              <dt>期限切れ</dt>
              <dd>{count(late, "件")}</dd>
            </div>
            <div>
              <dt>期限間近</dt>
              <dd>{count(soon, "件")}</dd>
            </div>
          </dl>
        </div>
      </div>
      <div className="split home">
        <div className="stack">
          <Panel
            title="最近の指示書"
            flush={!!recent.length}
            actions={
              <A className="link" to="/instructions">
                指示書管理
                <ArrowRight size={15} />
              </A>
            }
          >
            {recent.length ? (
              <OrderRows list={recent} by="createdAt" />
            ) : (
              <p className="muted">登録されている指示書はありません。</p>
            )}
          </Panel>
          <Panel title="期限が近い指示書" flush={!!near.length}>
            {near.length ? (
              <OrderRows list={near} by="end" />
            ) : (
              <p className="muted">残り30日以内の指示書はありません。</p>
            )}
          </Panel>
          <Panel title="個別管理の練習" desc="以下の操作は架空の患者と書類でお試しください。">
            <ol className="steps">
              {steps.map(([title, text, to, label], i) => (
                <li key={title}>
                  <span className="step-no">ステップ{i + 1}</span>
                  <div>
                    <h3>{title}</h3>
                    <p>{text}</p>
                  </div>
                  <A className="btn sm-btn" to={to}>
                    {label}
                  </A>
                </li>
              ))}
            </ol>
          </Panel>
        </div>
        <div className="stack">
          <Panel title="今月のご利用状況">
            <div className="stack tight">
              <div className="meter">
                <span>プラン</span>
                <b>{tier.name}</b>
              </div>
              <Meter name="チェック表の対応中" used={workload(s.batches)} max={tier.patients} unit="名" />
              <Meter name="登録患者数" used={s.usage.patients} max={tier.patients} unit="名" />
              <Meter name="今月の指示書作成" used={s.usage.orders} max={tier.orders} unit="件" />
              <A className="btn sm-btn" to="/plan">
                プラン管理を見る
              </A>
              {manage && !s.demo && (!s.managedBilling || s.billing?.offer || s.billing?.invoices.length) ? (
                <A className="btn primary sm-btn" to="/plan">
                  {s.billing?.invoices.some((v) => isPending(v, s.today))
                    ? "振込先と期限を確認"
                    : s.paidThrough
                      ? "利用期限と領収書を見る"
                      : s.billing?.offer
                        ? "有料利用の申込・見送り"
                        : s.managedBilling
                          ? "請求履歴を見る"
                          : s.interest
                            ? "事前申込の内容を見る"
                            : "有料利用の事前申込"}
                </A>
              ) : null}
            </div>
          </Panel>
          <Panel title="クイックアクション" desc="架空データ専用です。">
            <div className="quick">
              {(
                [
                  ["/patients/new", "患者を登録", UserPlus],
                  ["/instructions/new", "指示書を登録", FilePlus2],
                  ["/request-documents", "依頼文を作成", Mail],
                ] as const
              ).map(([to, label, Icon]) => (
                <A key={to} to={to} className="btn">
                  <Icon size={18} />
                  {label}
                </A>
              ))}
            </div>
          </Panel>
          <Panel title="使い方ガイド">
            <dl className="guide-list">
              {guide.map(([title, text]) => (
                <div key={title}>
                  <dt>{title}</dt>
                  <dd>{text}</dd>
                </div>
              ))}
            </dl>
            <A className="btn sm-btn" to="/manual">
              <ClipboardList size={15} />
              マニュアルを見る
            </A>
          </Panel>
        </div>
      </div>
    </>
  );
}
