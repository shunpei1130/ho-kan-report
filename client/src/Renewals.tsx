import { useRef, useState } from "react";
import { Download, Plus, Upload } from "lucide-react";
import { days, longDate, policy, shift, tiers, type Batch } from "@shared/schema";
import { workload } from "@shared/billing";
import { batchColumns, batchesCsv, readBatches } from "@shared/csv";
import { saveText } from "@/lib/queryClient";
import { readTable } from "./CsvImport";
import { A, Message, Modal, PageTitle, Panel, Text, useDesk, useWork } from "./ui";

export function RenewalSummary() {
  const { s } = useDesk();
  const todo = s.batches.filter((b) => b.open + b.sent);
  const late = workload(todo.filter((b) => b.due < s.today));
  return (
    <Panel
      title="更新チェック表"
      actions={
        <A to="/renewals" className="btn primary sm-btn">
          更新チェック表を開く
        </A>
      }
    >
      {todo.length ? (
        <div className="inline">
          <b>対応中 {workload(todo)}名</b>
          <span>返送待ち {todo.reduce((n, b) => n + b.sent, 0)}名</span>
          {late ? (
            <span className="tag late">期限超過 {late}名</span>
          ) : (
            <span>次の作業期限 {longDate(todo[0].due)}</span>
          )}
        </div>
      ) : (
        <p className="muted">患者名を登録せず、作業期限ごとに未依頼・返送待ち・受領済みの人数を共有できます。</p>
      )}
    </Panel>
  );
}

const fields = [
  ["open", "未依頼"],
  ["sent", "返送待ち"],
  ["done", "受領済み"],
] as const;
const example = (today: string): Batch => ({ due: shift(today, 7), open: 2, sent: 1, done: 0 });
export function Renewals() {
  const { s, can: mayEdit, canDelete, manage, act, ask, reload } = useDesk();
  const can = mayEdit && (s.demo || s.me.version === policy);
  const [mode, setMode] = useState<"" | "add" | "edit" | "csv">("");
  const [filter, setFilter] = useState("すべて");
  const [entry, setEntry] = useState<Batch>(example(s.today));
  const [version, setVersion] = useState(s.revision);
  const [rows, setRows] = useState<Batch[]>([]);
  const work = useWork(),
    input = useRef<HTMLInputElement>(null);
  const list = s.batches,
    limit = tiers[s.settings.tier].patients;
  const shown = list.filter(
    (r) =>
      filter === "すべて" ||
      (filter === "対応中"
        ? r.open + r.sent > 0
        : filter === "返送待ち"
          ? r.sent > 0
          : r.due < s.today && r.open + r.sent > 0),
  );
  const add = (row?: Batch) => {
    work.setError("");
    setMode(row ? "edit" : "add");
    setVersion(s.revision);
    setEntry(row || { due: "", open: 1, sent: 0, done: 0 });
  };
  const close = () => {
    setMode("");
    work.setError("");
    setRows([]);
  };
  const save = (data: object, done: string) =>
    work.run(async () => {
      await act("batch.save", { ...data, version: mode ? version : s.revision }, done);
      setFilter("すべて");
      close();
    });
  const remove = async (b: Batch) => {
    if (
      await ask({
        title: "この作業期限の集計を削除しますか？",
        text: longDate(b.due) + "の行だけを削除します。元には戻せません。",
        action: "集計を削除",
        danger: true,
      })
    )
      work.run(() => act("batch.remove", { due: b.due, version: s.revision }, "集計を削除しました。"));
  };
  const dueSoon = workload(list.filter((r) => r.due >= s.today && days(r.due, s.today) <= 7));
  const stats = [
    ["期限超過", workload(list.filter((r) => r.due < s.today))],
    ["今日から7日後まで", dueSoon],
    ["未依頼", list.reduce((n, r) => n + r.open, 0)],
    ["返送待ち", list.reduce((n, r) => n + r.sent, 0)],
  ] as const;
  return (
    <>
      <PageTitle
        title="更新チェック表"
        desc="個人を特定できない集計だけを共有します。作業期限は事業所で決めた事務の締切日です。"
      >
        {can && (
          <button className="btn primary" onClick={() => add()}>
            <Plus size={16} />
            作業期限を追加
          </button>
        )}
      </PageTitle>
      <div className="stats">
        {stats.map(([label, n]) => (
          <div className="stat" key={label}>
            <span>{label}</span>
            <b className={label === "期限超過" && n ? "danger" : ""}>{n}名</b>
          </div>
        ))}
      </div>
      <Panel
        title={"対応中 " + workload(list) + (isFinite(limit) ? " / " + limit : "") + "名"}
        desc="対応中は未依頼と返送待ちの合計です。氏名、患者番号、個人にひも付く日付や書類は登録しないでください。"
        actions={
          <>
            <button className="btn sm-btn" onClick={reload}>
              最新の集計を表示
            </button>
            {can && (
              <button
                className="btn sm-btn"
                onClick={() => {
                  setMode("csv");
                  setVersion(s.revision);
                  work.setError("");
                }}
              >
                <Upload size={15} />
                CSV取込
              </button>
            )}
            <button
              className="btn sm-btn"
              disabled={!list.length}
              onClick={() =>
                saveText("shiori-renewals-" + s.today + ".csv", batchesCsv(list), "text/csv;charset=utf-8")
              }
            >
              <Download size={15} />
              CSV出力
            </button>
          </>
        }
      >
        <div className="stack">
          {!!list.length && (
            <div className="inline">
              <div className="tabs renewal-tabs" role="group" aria-label="作業の絞り込み">
                {["すべて", "対応中", "返送待ち", "期限超過"].map((key) => (
                  <button
                    key={key}
                    aria-pressed={filter === key}
                    className={filter === key ? "on" : ""}
                    onClick={() => setFilter(key)}
                  >
                    {key}
                  </button>
                ))}
              </div>
            </div>
          )}
          {!mode && <Message text={work.error} bad />}
          {!shown.length && (
            <p className="none">
              {!list.length
                ? "作業期限は未登録です。締切日ごとに、3つの状態別に人数を入力してください。"
                : "該当する作業はありません。"}
            </p>
          )}
          {shown.map((b) => {
            const distance = days(b.due, s.today),
              todo = b.open + b.sent;
            return (
              <article key={b.due} className="batch-row">
                <div className="stack tight">
                  <b>{longDate(b.due)}</b>
                  <span
                    className={"tag " + (!todo ? "valid" : distance < 0 ? "late" : distance <= 7 ? "soon" : "blue")}
                  >
                    {!todo
                      ? "受領完了"
                      : distance === 0
                        ? "本日まで"
                        : distance < 0
                          ? -distance + "日超過"
                          : "残り" + distance + "日"}
                  </span>
                </div>
                <div className="batch-counts">
                  {fields.map(([key, label]) => (
                    <div key={key}>
                      <small>{label}</small>
                      <b>{b[key]}名</b>
                    </div>
                  ))}
                </div>
                {can && (
                  <div className="inline">
                    <button
                      className="btn sm-btn"
                      disabled={!b.open || work.working}
                      onClick={() =>
                        save(
                          { mode: "edit", rows: [{ ...b, open: b.open - 1, sent: b.sent + 1 }] },
                          "1名を返送待ちに移しました。",
                        )
                      }
                    >
                      1名依頼
                    </button>
                    <button
                      className="btn sm-btn"
                      disabled={!b.sent || work.working}
                      onClick={() =>
                        save(
                          { mode: "edit", rows: [{ ...b, sent: b.sent - 1, done: b.done + 1 }] },
                          "1名を受領済みに移しました。",
                        )
                      }
                    >
                      1名受領
                    </button>
                    <button className="link" disabled={work.working} onClick={() => add(b)}>
                      修正
                    </button>
                    {canDelete && (
                      <button className="link danger" disabled={work.working} onClick={() => remove(b)}>
                        削除
                      </button>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      </Panel>
      <p className="muted">
        個別の状況は事業所内の台帳で確認してください。人数の上限や利用期限は
        <A className="link" to="/plan">
          プラン管理
        </A>
        で確認できます。
      </p>
      {manage && !s.demo && s.me.version === policy && (!!list.length || s.workConfirmed) && (
        <div className="stack tight">
          <label className="sales-option">
            <input
              type="checkbox"
              disabled={work.working}
              checked={!!s.workConfirmed}
              onChange={(e) => {
                const used = e.target.checked;
                work.run(() =>
                  act(
                    "batch.confirm",
                    { used, station: s.station },
                    used ? "実務での利用を運営者に伝えました。" : "実務利用の回答を取り消しました。",
                  ),
                );
              }}
            />
            <span>この事業所で更新チェック表を実務に使いました（任意）</span>
          </label>
          <small className="muted">
            運営者が利用状況を確認するための回答です。料金や利用期間は変わりません。チェックを外すと取り消せますが、有料申込時点の回答は履歴に残ります。
          </small>
        </div>
      )}
      {mode && (
        <Modal
          title={mode === "csv" ? "更新チェック表のCSV取込" : mode === "edit" ? "集計を修正" : "作業期限を追加"}
          busy={work.working}
          onClose={close}
          keep
        >
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              save(
                { mode, rows: mode === "csv" ? rows : [entry] },
                mode === "csv" ? "更新チェック表に取り込みました。" : "集計を保存しました。",
              );
            }}
          >
            <p className="note">事業所で集計した人数だけを使います。個人が特定できる情報は扱えません。</p>
            {mode === "csv" ? (
              <>
                <p>
                  「作業期限・未依頼・返送待ち・受領済み」の4列を用意してください。ファイルは端末上で読み取り、確認後に日付と人数だけを送信します。
                </p>
                <button
                  type="button"
                  className="link"
                  onClick={() =>
                    saveText("shiori-renewals-sample.csv", batchesCsv([example(s.today)]), "text/csv;charset=utf-8")
                  }
                >
                  ひな形CSVを保存
                </button>
                <input
                  ref={input}
                  type="file"
                  hidden
                  accept=".csv"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    setRows([]);
                    if (file) work.run(async () => setRows(readBatches(await readTable(file, batchColumns))));
                  }}
                />
                <button type="button" className="btn" disabled={work.working} onClick={() => input.current?.click()}>
                  集計CSVを選択
                </button>
                {!!rows.length && (
                  <>
                    <b>
                      {rows.length}行 ／ 対応中 {workload(rows)}名
                    </b>
                    <p>
                      同じ作業期限の{rows.filter((r) => list.some((b) => b.due === r.due)).length}
                      行は上書きされます。ほかの行は変わりません。
                    </p>
                    <div className="batch-preview">
                      {rows.map((r) => (
                        <p key={r.due}>
                          {r.due}　未依頼 {r.open}名・返送待ち {r.sent}名・受領済み {r.done}名
                        </p>
                      ))}
                    </div>
                  </>
                )}
              </>
            ) : (
              <>
                <Text
                  title="作業期限"
                  req
                  type="date"
                  value={entry.due}
                  disabled={mode === "edit"}
                  change={(due) => setEntry({ ...entry, due })}
                />
                <div className="batch-counts">
                  {fields.map(([k, l]) => (
                    <Text
                      key={k}
                      title={l + "（名）"}
                      req
                      type="number"
                      min={0}
                      max={99999}
                      inputMode="numeric"
                      value={isNaN(entry[k]) ? "" : String(entry[k])}
                      change={(v) => setEntry({ ...entry, [k]: v ? Number(v) : NaN })}
                    />
                  ))}
                </div>
              </>
            )}
            <Message text={work.error} bad />
            <div className="inline end">
              <button className="btn" type="button" disabled={work.working} onClick={close}>
                キャンセル
              </button>
              <button className="btn primary" disabled={work.working || (mode === "csv" && !rows.length)}>
                {mode === "csv" ? "この集計を取り込む" : "集計を保存"}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
