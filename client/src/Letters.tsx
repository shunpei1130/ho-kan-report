import { useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ClipboardPaste,
  Download,
  FileCheck2,
  History,
  PenLine,
  Plus,
  Save,
  Trash2,
} from "lucide-react";
import {
  dateValid,
  docBody,
  jp,
  kinds,
  maxEnd,
  nice,
  stages,
  type Letter,
  type LetterInput,
  type Order,
  type Template,
} from "@shared/schema";
import { DateField, F, Message, Modal, Options, Row, Spinner, Step, Submit, useDesk, useWork } from "./ui";
export function LetterEditor({
  order,
  letter,
  viewOnly,
}: {
  order: Order;
  letter?: Letter;
  viewOnly?: boolean;
}) {
  const { s, act, ask, download, close, clear, show } = useDesk(),
    { working, error, run } = useWork();
  const p = s.patients.find((x) => x.id === order.patient)!;
  const [v, setV] = useState<LetterInput>(() => letter || docBody(order, p, s));
  const [template, setTemplate] = useState(""),
    [mode, setMode] = useState(viewOnly ? "表示" : "編集"),
    [saveTemplate, setSaveTemplate] = useState(false),
    [name, setName] = useState(""),
    [note, setNote] = useState("");
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const set = (k: keyof LetterInput, value: string) => setV((old) => ({ ...old, [k]: value }));
  const text = (k: keyof LetterInput, title: string, required = false, wide = false) => (
    <F title={title} req={required} wide={wide}>
      <input maxLength={k === "subject" ? 100 : 95} value={v[k]} onChange={(e) => set(k, e.target.value)} />
    </F>
  );
  const insert = () => {
    const t = s.templates.find((t) => t.id === template),
      el = bodyRef.current;
    if (!t || !el) return;
    const start = el.selectionStart,
      end = el.selectionEnd;
    set("body", v.body.slice(0, start) + t.body + v.body.slice(end));
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + t.body.length, start + t.body.length);
    });
  };
  const registerTemplate = () =>
    run(async () => {
      if (!name.trim() || !v.body.trim()) throw Error("テンプレート名と本文を入力してください。");
      const r = await act("template", { value: { id: "", name, body: v.body } });
      setTemplate(r.id || "");
      setSaveTemplate(false);
      setNote("本文をテンプレートに保存しました。");
    });
  const store = (pdf = false) =>
    run(async () => {
      if (viewOnly && letter) {
        await download("pdf", letter.id);
        return;
      }
      if (![v.clinic, v.doctor, v.subject, v.body, v.owner, v.from].every((x) => x.trim()))
        throw Error("宛先、医師名、件名、本文、担当者、送付元は必須です。");
      if (![v.date, v.start, v.end].every(dateValid) || v.end < v.start)
        throw Error("依頼日と希望期間を確認してください。");
      if (
        v.style === "FAX送付状" &&
        !v.fax.trim() &&
        !(await ask(
          "送信先のFAX番号が未入力です。空欄のまま作成しますか？",
          "空欄のまま作成",
          false,
          "FAX番号の確認",
        ))
      )
        return;
      if (v.body.length > 5000) throw Error("本文を5,000文字以内にしてください。");
      const r = await act(
        "letter",
        { value: v },
        pdf ? "依頼書を保存しました。PDFを準備しています。" : "依頼履歴を保存しました",
      );
      if (pdf && r.id) await download("pdf", r.id);
      clear();
    });
  const isFax = v.style === "FAX送付状";
  const patientName = letter?.patientName || p.name,
    birth = letter?.birth || p.birth;
  return (
    <Modal
      title={viewOnly ? "依頼書の詳細" : letter ? "更新依頼の確認・編集" : "更新依頼書を作成"}
      subtitle={patientName + " さん ・ " + kinds[letter?.kind ?? order.kind]}
      size="xl"
      onClose={close}
      guard={working}
      foot={
        <>
          <Message bad text={error} />
          <div className="inline end letter-actions">
            <span className="micro muted left-action">PDFを出力しても、FAXやメールは送信されません。</span>
            {!viewOnly && (
              <button className="btn" disabled={working} onClick={() => store()}>
                <Save size={15} />
                履歴に保存
              </button>
            )}
            <button className="btn primary" disabled={working} onClick={() => store(true)}>
              {working ? <Spinner /> : <Download size={16} />}
              {viewOnly ? "PDFを出力" : "保存してPDF出力"}
            </button>
          </div>
        </>
      }
    >
      {!viewOnly && (
        <div className="mobile-paper-switch tabs full">
          <button className={mode === "編集" ? "on" : ""} onClick={() => setMode("編集")}>
            編集
          </button>
          <button className={mode === "表示" ? "on" : ""} onClick={() => setMode("表示")}>
            プレビュー
          </button>
        </div>
      )}
      <div
        className={"letter-editor " + (mode === "表示" ? "is-viewing" : "") + (viewOnly ? " readonly" : "")}
      >
        <div className="letter-controls stack">
          {!viewOnly ? (
            <>
              <div className="tabs full">
                {["連絡書", "FAX送付状"].map((t) => (
                  <button key={t} className={t === v.style ? "on" : ""} onClick={() => set("style", t)}>
                    {t}
                  </button>
                ))}
              </div>
              <div className="grid2">
                <F title="依頼状況" req>
                  <select value={v.stage} onChange={(e) => set("stage", e.target.value)}>
                    <Options list={stages} />
                  </select>
                </F>
                <F title="担当者" req>
                  <input
                    list="letter-owners"
                    maxLength={100}
                    value={v.owner}
                    onChange={(e) => set("owner", e.target.value)}
                  />
                  <datalist id="letter-owners">
                    {s.members
                      .filter((m) => m.enabled)
                      .map((m) => (
                        <option value={m.name} key={m.id} />
                      ))}
                  </datalist>
                </F>
                <DateField title="依頼日" req value={v.date} change={(t) => set("date", t)} />
                {text("clinic", "宛先の医療機関", true)}
                {text("doctor", "医師名", true)}
                {isFax ? text("fax", "送信先FAX番号") : <div />}
                <DateField
                  title="希望開始日"
                  req
                  value={v.start}
                  change={(start) => setV({ ...v, start, end: maxEnd(order.kind, start) })}
                />
                <DateField title="希望終了日" req value={v.end} change={(t) => set("end", t)} min={v.start} />
                {text("subject", "件名", true, true)}
              </div>
              <div className="stack tight">
                <div className="template-picker">
                  <select
                    aria-label="挿入テンプレート"
                    value={template}
                    onChange={(e) => setTemplate(e.target.value)}
                  >
                    <option value="">テンプレートを選択</option>
                    {s.templates.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                  <button className="btn sm-btn" disabled={!template} onClick={insert}>
                    <ClipboardPaste size={14} />
                    挿入
                  </button>
                </div>
                <F title="本文" req hint="選択した文章を置き換えるか、カーソルの位置に挿入します。">
                  <textarea
                    value={v.body}
                    onChange={(e) => set("body", e.target.value)}
                    rows={6}
                    maxLength={5000}
                    ref={bodyRef}
                  />
                </F>
                {!saveTemplate ? (
                  <button className="link micro align-end" onClick={() => setSaveTemplate(true)}>
                    <Plus size={14} />
                    本文をテンプレートに保存
                  </button>
                ) : (
                  <div className="template-picker">
                    <input
                      value={name}
                      placeholder="テンプレート名"
                      aria-label="テンプレート名"
                      maxLength={80}
                      onChange={(e) => setName(e.target.value)}
                    />
                    <button className="btn sm-btn" disabled={working} onClick={registerTemplate}>
                      保存
                    </button>
                  </div>
                )}
                <Message text={note} />
              </div>
              <details className="plain-details">
                <summary>送付元の事業所情報を編集</summary>
                <div className="grid2">
                  {text("from", "送付元", true, true)}
                  {text("address", "住所", false, true)}
                  {text("tel", "電話番号")}
                  {text("senderFax", "FAX番号")}
                </div>
              </details>
              <F title="申し送りメモ（PDFには記載しません）">
                <textarea
                  rows={2}
                  maxLength={1000}
                  value={v.note}
                  onChange={(e) => set("note", e.target.value)}
                  placeholder="返送予定日や不備の内容など"
                />
              </F>
            </>
          ) : (
            <div className="inline">
              <Step name={v.stage} />
              {v.owner}
            </div>
          )}
          {!!letter && (
            <div className="stack tight">
              <h3>
                <History size={16} /> 対応履歴
              </h3>
              {letter.history.map((h, i) => (
                <div key={i}>
                  <div className="inline">
                    <Step name={h.stage} />
                    <small>
                      {h.at} ・ {h.author}
                    </small>
                  </div>
                  {h.note && <p className="prose micro">{h.note}</p>}
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="letter-render">
          <div className="line-between micro">
            <b>A4 プレビュー</b>
            <span>内容に応じて自動改ページ</span>
          </div>
          <article className="sheet">
            <div className="sheet-date">{jp(v.date)}</div>
            <h3>{isFax ? "FAX送付状" : "連絡書"}</h3>
            <div className="sheet-split">
              <div>
                <b>{v.clinic}</b>
                <br />
                {v.doctor} 先生{isFax && <div>FAX：{v.fax || "　"}</div>}
              </div>
              <div>
                {v.from}
                <br />
                {v.address}
                <br />
                担当：{v.owner}
                <br />
                TEL：{v.tel || "　"}
                <br />
                FAX：{v.senderFax || "　"}
              </div>
            </div>
            <h4>{v.subject}</h4>
            <dl>
              <Row name="患者氏名">{patientName} 様</Row>
              <Row name="生年月日">{jp(birth)}</Row>
              <Row name="指示書">{kinds[letter?.kind ?? order.kind]}</Row>
              <Row name="希望期間">
                {nice(v.start)} 〜 {nice(v.end)}
              </Row>
            </dl>
            <div className="sheet-body">{v.body}</div>
            <p className="sheet-end">以上</p>
            <div className="sheet-foot">検証用・架空データ</div>
          </article>
        </div>
      </div>
    </Modal>
  );
}
export function TemplateEditor({ template }: { template?: Template }) {
  const { act, close, ask } = useDesk(),
    { working, error, run } = useWork();
  const [value, setValue] = useState(template || { id: "", name: "", body: "" });
  const save = (remove = false) =>
    run(async () => {
      if (
        remove &&
        !(await ask("このテンプレートを削除します。作成済みの依頼書は変更されません。", "削除する", true))
      )
        return;
      if (!remove && (!value.name.trim() || !value.body.trim()))
        throw Error("テンプレート名と本文を入力してください。");
      await act(
        "template",
        { value, remove },
        remove ? "テンプレートを削除しました" : "テンプレートを保存しました",
      );
      close();
    });
  return (
    <Modal
      title={template ? "テンプレートを編集" : "テンプレートを追加"}
      onClose={close}
      guard={working}
      foot={
        <Submit working={working} error={error} text="保存" cancel={close} onSave={() => save()}>
          {template && (
            <button className="link danger left-action" onClick={() => save(true)}>
              <Trash2 size={14} />
              削除
            </button>
          )}
        </Submit>
      }
    >
      <div className="stack">
        <F title="テンプレート名" req>
          <input
            maxLength={80}
            value={value.name}
            onChange={(e) => setValue({ ...value, name: e.target.value })}
          />
        </F>
        <F title="本文" req>
          <textarea
            rows={7}
            maxLength={3000}
            value={value.body}
            onChange={(e) => setValue({ ...value, body: e.target.value })}
          />
        </F>
      </div>
    </Modal>
  );
}
