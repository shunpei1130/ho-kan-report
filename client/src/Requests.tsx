import { useEffect, useRef, useState } from "react";
import { useSearch } from "wouter";
import { Eye, FileDown, Library, Pencil, Trash2 } from "lucide-react";
import {
  activePatients,
  birthLine,
  longDate,
  longStamp,
  methods,
  requestInput,
  shift,
  type Request,
  type RequestInput,
  type State,
} from "@shared/schema";
import {
  Area,
  CopyButton,
  DateInput,
  F,
  Message,
  Options,
  Pager,
  PageTitle,
  Panel,
  PatientPicker,
  Pick,
  problemsOf,
  showProblem,
  Spinner,
  Text,
  useDesk,
  useGuard,
  usePages,
  useWork,
} from "./ui";
import { CsvImport } from "./CsvImport";
import { CsvButtons } from "./Patients";
import { TemplateDialog } from "./Templates";

// The doctor and clinic on the patient's most recent instruction.
function lastIssuer(s: State, patient: string) {
  const [o] = s.orders
    .filter((x) => x.patient === patient && !x.deleted && (x.clinic || x.doctor))
    .sort((a, b) => b.start.localeCompare(a.start));
  const p = s.patients.find((x) => x.id === patient);
  return { clinic: o?.clinic || p?.clinic || "", doctor: o?.doctor || p?.doctor || "" };
}
function blank(s: State, patient = ""): RequestInput {
  const t = s.templates.find((x) => x.standard) || s.templates[0];
  return {
    id: "",
    patient,
    ...(patient ? lastIssuer(s, patient) : { clinic: "", doctor: "" }),
    method: "FAX",
    due: shift(s.today, 7),
    template: t?.id || "",
    body: t?.body || "",
  };
}
const editable = (r: Request): RequestInput => ({
  id: r.id,
  patient: r.patient,
  clinic: r.clinic,
  doctor: r.doctor,
  method: r.method,
  due: r.due,
  template: r.template,
  body: r.body,
});
const addressee = (r: Pick<Request, "clinic" | "doctor">) =>
  [r.clinic, r.doctor && r.doctor + " 先生"].filter(Boolean).join("　") || "主治医 先生";

export function Requests() {
  const { s, can, canDelete, act, ask, download, notify } = useDesk();
  const query = new URLSearchParams(useSearch()),
    asked = query.get("patient") || "";
  const first = useRef(blank(s, activePatients(s).some((p) => p.id === asked) ? asked : ""));
  const [v, setV] = useState(first.current),
    [errors, setErrors] = useState<Record<string, string>>({}),
    [shown, setShown] = useState(query.get("id") || ""),
    [dialog, setDialog] = useState<"" | "templates" | "csv">(""),
    [saving, setSaving] = useState("");
  const { working, error, run, setError } = useWork();
  const form = useRef<HTMLDivElement>(null),
    paper = useRef<HTMLDivElement>(null);
  // What was filled in automatically can be replaced; what a person typed is kept.
  const filled = useRef(lastIssuer(s, first.current.patient));
  const history = s.requests.filter((r) => !r.deleted),
    view = usePages(history, "", 10),
    current = history.find((r) => r.id === shown);
  useGuard(can && JSON.stringify(v) !== JSON.stringify(first.current) && !working, true);
  useEffect(() => {
    if (query.get("id")) reveal(paper);
  }, []);
  const reveal = (ref: React.RefObject<HTMLDivElement>) =>
    requestAnimationFrame(() => ref.current?.scrollIntoView({ block: "start" }));
  const begin = (next: RequestInput) => {
    first.current = next;
    filled.current = { clinic: "", doctor: "" };
    setV(next);
    setErrors({});
    setError("");
  };
  const change = (next: RequestInput) => {
    setV(next);
    setErrors((e) =>
      Object.fromEntries(
        Object.entries(e).filter(([k]) => next[k as keyof RequestInput] === v[k as keyof RequestInput]),
      ),
    );
  };
  const choosePatient = (patient: string) => {
    const found = lastIssuer(s, patient),
      next = { ...v, patient };
    for (const key of ["clinic", "doctor"] as const)
      if (!v[key] || v[key] === filled.current[key]) next[key] = found[key];
    filled.current = found;
    change(next);
  };
  const chooseTemplate = async (id: string) => {
    const next = s.templates.find((t) => t.id === id),
      now = s.templates.find((t) => t.id === v.template);
    if (!next) return;
    const typed = v.body.trim() && v.body !== now?.body;
    if (
      typed &&
      !(await ask({
        title: "依頼内容を置き換えますか？",
        text: "入力した依頼内容を消して、「" + next.name + "」の文章に置き換えます。",
        action: "置き換える",
      }))
    )
      return;
    change({ ...v, template: id, body: next.body });
  };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const r = requestInput.safeParse(v);
    setErrors(r.success ? {} : problemsOf(r.error.issues));
    if (!r.success) return showProblem();
    run(async () => {
      const { id } = await act(
        "request.save",
        { value: r.data },
        v.id ? "依頼文を保存しました。" : "依頼文を作成しました。",
      );
      begin(blank(s));
      setShown(id!);
      view.setPage(1);
      reveal(paper);
    });
  };
  const edit = async (r: Request) => {
    if (
      JSON.stringify(v) !== JSON.stringify(first.current) &&
      !(await ask({
        title: "入力内容を破棄しますか？",
        text: "作成中の依頼文は保存されていません。選択した依頼文の編集に切り替えます。",
        action: "破棄して編集",
        danger: true,
      }))
    )
      return;
    begin(editable(r));
    reveal(form);
  };
  const remove = async (r: Request) => {
    if (
      !(await ask({
        title: "依頼文を削除しますか？",
        text: `${r.patientName}さんの依頼文（${longStamp(r.createdAt)}作成）を削除します。元に戻すことはできません。`,
        action: "削除する",
        danger: true,
      }))
    )
      return;
    await act("request.delete", { id: r.id }, "依頼文を削除しました。").catch((e) => notify(e.message, true));
    if (v.id === r.id) begin(blank(s));
  };
  const pdf = async (r: Request) => {
    setSaving(r.id);
    await download("letter", { id: r.id });
    setSaving("");
  };
  const show = (r: Request) => {
    setShown(r.id);
    reveal(paper);
  };
  const gone = !s.templates.some((t) => t.id === v.template);
  return (
    <>
      <PageTitle title="依頼文作成" desc="医師に指示書の発行を依頼する文書を作成します。" />
      <div className="split even">
        <div ref={form}>
          <Panel title={v.id ? "依頼文の編集" : "依頼文の作成"} desc={can ? "* は必須です。" : undefined}>
            {can ? (
              <form className="stack" onSubmit={submit} noValidate>
                <PatientPicker
                  title="患者"
                  req
                  value={v.patient}
                  change={choosePatient}
                  error={errors.patient}
                  keep={first.current.patient}
                  hint="アクティブな患者のみ表示されます（死亡・終了を除く）。"
                />
                <Text
                  title="依頼先医療機関名（任意）"
                  value={v.clinic}
                  change={(clinic) => change({ ...v, clinic })}
                  error={errors.clinic}
                  autoComplete="off"
                />
                <Text
                  title="依頼先医師名（任意）"
                  value={v.doctor}
                  change={(doctor) => change({ ...v, doctor })}
                  error={errors.doctor}
                  autoComplete="off"
                />
                <div className="grid2">
                  <F title="連絡方法">
                    <Pick
                      value={v.method}
                      change={(m) => change({ ...v, method: m as RequestInput["method"] })}
                      label="連絡方法"
                    >
                      <Options list={methods} />
                    </Pick>
                  </F>
                  <DateInput
                    title="返信期限"
                    req
                    value={v.due}
                    change={(due) => change({ ...v, due })}
                    error={errors.due}
                  />
                </div>
                <F title="テンプレート" req error={errors.template}>
                  <Pick value={gone ? "" : v.template} change={chooseTemplate} label="テンプレート">
                    {gone && <option value="">選択してください</option>}
                    {s.templates.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </Pick>
                </F>
                <Area
                  title="依頼内容"
                  req
                  rows={7}
                  maxLength={5000}
                  value={v.body}
                  change={(body) => change({ ...v, body })}
                  error={errors.body}
                />
                <Message text={error} bad />
                <div className="inline end">
                  {v.id && (
                    <button type="button" className="btn" disabled={working} onClick={() => begin(blank(s))}>
                      編集をやめる
                    </button>
                  )}
                  <button className="btn primary" disabled={working}>
                    {working && <Spinner />}
                    {v.id ? "変更を保存" : "依頼文を作成"}
                  </button>
                </div>
              </form>
            ) : (
              <p className="muted">作成と編集はできません。役割またはプランの状態を確認してください。</p>
            )}
          </Panel>
        </div>
        <div className="stack">
          <Panel title="テンプレート管理" desc="依頼内容に使う定型文を登録します。">
            <div className="stack tight">
              <button className="btn" onClick={() => setDialog("templates")}>
                <Library size={17} />
                テンプレート管理
              </button>
              <CsvButtons type="templates" add={() => setDialog("csv")} />
            </div>
          </Panel>
          <div ref={paper}>
            <Panel
              title="作成した依頼文のプレビュー"
              actions={
                current && (
                  <>
                    <CopyButton text={current.body} label="本文をコピー" />
                    <button
                      className="btn sm-btn primary"
                      disabled={saving === current.id}
                      onClick={() => pdf(current)}
                    >
                      {saving === current.id ? <Spinner /> : <FileDown size={15} />}
                      PDFで保存
                    </button>
                  </>
                )
              }
            >
              {current ? (
                <Letter r={current} />
              ) : (
                <p className="muted">依頼文を作成すると、ここにプレビューが表示されます。</p>
              )}
            </Panel>
          </div>
        </div>
      </div>
      <Panel title="依頼文の履歴" flush>
        {history.length ? (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">作成日時</th>
                  <th scope="col">患者名</th>
                  <th scope="col">依頼先</th>
                  <th scope="col">連絡方法</th>
                  <th scope="col">返信期限</th>
                  <th scope="col">
                    <span className="sr-only">操作</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {view.rows.map((r) => (
                  <tr key={r.id} className={r.id === shown ? "picked" : ""}>
                    <td data-label="作成日時">{longStamp(r.createdAt)}</td>
                    <td className="main-cell">
                      <b>{r.patientName}</b>
                      {r.status !== "作成済み" && <span className="tag blue">{r.status}</span>}
                    </td>
                    <td data-label="依頼先">{addressee(r)}</td>
                    <td data-label="連絡方法">{r.method}</td>
                    <td data-label="返信期限">{longDate(r.due)}</td>
                    <td className="row-actions">
                      <button className="btn sm-btn" onClick={() => show(r)}>
                        <Eye size={15} />
                        表示
                      </button>
                      <button
                        className="icon-btn"
                        aria-label={r.patientName + "の依頼文をPDFで保存"}
                        disabled={saving === r.id}
                        onClick={() => pdf(r)}
                      >
                        {saving === r.id ? <Spinner /> : <FileDown size={17} />}
                      </button>
                      {can && (
                        <button
                          className="icon-btn"
                          aria-label={r.patientName + "の依頼文を編集"}
                          onClick={() => edit(r)}
                        >
                          <Pencil size={16} />
                        </button>
                      )}
                      {canDelete && (
                        <button
                          className="icon-btn"
                          aria-label={r.patientName + "の依頼文を削除"}
                          onClick={() => remove(r)}
                        >
                          <Trash2 size={16} />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="none">作成した依頼文がありません。</p>
        )}
        <div className="list-foot">
          <Pager {...view} />
        </div>
      </Panel>
      {dialog === "templates" && <TemplateDialog close={() => setDialog("")} />}
      {dialog === "csv" && <CsvImport kind="templates" close={() => setDialog("")} />}
    </>
  );
}
// The same content and order as the PDF.
function Letter({ r }: { r: Request }) {
  return (
    <article className="letter" aria-label="依頼文">
      <h3>{r.method === "FAX" ? "FAX送付状" : "指示書発行のご依頼"}</h3>
      <p className="right">{longDate(r.createdAt)}</p>
      <p className="to">{addressee(r)}</p>
      <p className="right">
        {[
          r.station.name,
          r.station.address,
          r.station.phone && "電話：" + r.station.phone,
          r.station.fax && "FAX：" + r.station.fax,
          r.station.email && "メール：" + r.station.email,
        ]
          .filter(Boolean)
          .map((t) => (
            <span key={t}>{t}</span>
          ))}
      </p>
      <dl>
        <div>
          <dt>患者氏名</dt>
          <dd>{r.patientName} 様</dd>
        </div>
        <div>
          <dt>生年月日</dt>
          <dd>{birthLine(r.birth)}</dd>
        </div>
        <div>
          <dt>ご返信期限</dt>
          <dd>{longDate(r.due)}</dd>
        </div>
        <div>
          <dt>連絡方法</dt>
          <dd>{r.method}</dd>
        </div>
      </dl>
      <h4>ご依頼内容</h4>
      <p className="prose">{r.body}</p>
    </article>
  );
}
