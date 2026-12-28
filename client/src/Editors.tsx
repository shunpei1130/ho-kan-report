import { useRef, useState } from "react";
import {
  ArrowRight,
  ChevronRight,
  Copy,
  Download,
  FileCheck2,
  FolderOpen,
  NotebookPen,
  Paperclip,
  PenLine,
  Plus,
  RotateCcw,
  ScanLine,
  Send,
  Sparkles,
  Trash2,
  UserRoundPlus,
} from "lucide-react";
import {
  activeOrders,
  blankOrder,
  blankPatient,
  categories,
  cautions,
  clean,
  dateValid,
  jp,
  kinds,
  labels,
  maxEnd,
  nice,
  patientStates,
  periods,
  ruleLink,
  sexes,
  shift,
  type Attachment,
  type Memo,
  type Order,
  type OrderInput,
  type ParseResult,
  type Patient,
  type PatientInput,
} from "@shared/schema";
import {
  Blank,
  DateField,
  F,
  Message,
  Modal,
  Options,
  Row,
  Spinner,
  Status,
  Step,
  Submit,
  useDesk,
  useWork,
} from "./ui";
import { Scanner } from "./Originals";
import { rpc } from "@/lib/queryClient";

function PatientFields({
  value,
  change,
  short = false,
}: {
  value: PatientInput;
  change: (x: PatientInput) => void;
  short?: boolean;
}) {
  const { s } = useDesk();
  const set = (k: keyof PatientInput, v: string) => change({ ...value, [k]: v });
  const field = (k: keyof PatientInput, t: string, h = "", max = 170, wide = false) => (
    <F title={t} req={k === "name"} wide={wide}>
      <input
        value={value[k]}
        onChange={(e) => set(k, e.target.value)}
        placeholder={h}
        maxLength={max}
        autoComplete="off"
      />
    </F>
  );
  const extra = (
    <>
      {field("number", "患者番号", "任意")}
      {field("phone", "電話番号", "例：000-0000-0000")}
      {field("contact", "連絡先・続柄")}
      {field("address", "住所", "", 450)}
      {field("clinic", "医療機関")}
      {field("doctor", "担当医")}
      {field("fax", "医療機関のFAX")}
      {field("disease", "主な疾患", "", 1000)}
    </>
  );
  return (
    <div className="grid2">
      {field("name", "患者氏名", "例：青葉 みどり", 80)}
      {field("kana", "フリガナ", "アオバ ミドリ")}
      <DateField title="生年月日" value={value.birth} change={(v) => set("birth", v)} max={s.today} />
      <F title="性別">
        <select value={value.sex} onChange={(e) => set("sex", e.target.value)}>
          <Options list={sexes} />
        </select>
      </F>
      <F title="状態">
        <select value={value.status} onChange={(e) => set("status", e.target.value)}>
          <Options list={patientStates} />
        </select>
      </F>
      {short ? (
        <details className="wide plain-details">
          <summary>住所・担当医なども登録する</summary>
          <div className="grid2">{extra}</div>
        </details>
      ) : (
        extra
      )}
    </div>
  );
}
function mergePatient(p: PatientInput, x: ParseResult) {
  const a = { ...p };
  for (const k of [
    "name",
    "kana",
    "birth",
    "address",
    "phone",
    "clinic",
    "doctor",
    "disease",
    "sex",
  ] as const) {
    if (x[k] && x[k] !== "未選択") {
      (a as any)[k] = x[k];
    }
  }
  return a;
}
function validatePatient(p: PatientInput, today: string) {
  if (!p.name.trim()) throw Error("患者氏名を入力してください。");
  if (p.birth && (!dateValid(p.birth) || p.birth > today)) throw Error("生年月日を確認してください。");
}
export function PatientEditor({ patient }: { patient?: Patient }) {
  const { s, act, close, ask } = useDesk(),
    { working, error, run } = useWork();
  const [value, change] = useState<PatientInput>(patient || blankPatient()),
    [files, setFiles] = useState<Attachment[]>([]);
  const [scanBlock, setScanBlock] = useState(""),
    [needsCheck, setNeedsCheck] = useState(false),
    [checked, setChecked] = useState(false);
  const save = () =>
    run(async () => {
      if (scanBlock) throw Error(scanBlock);
      if (needsCheck && !checked)
        throw Error("読み取り結果と原本を照合し、確認欄にチェックを入れてください。");
      validatePatient(value, s.today);
      const other = s.patients.find(
        (p) =>
          !p.deleted &&
          p.id !== value.id &&
          clean(p.name) === clean(value.name) &&
          (!value.birth || !p.birth || p.birth === value.birth),
      );
      if (
        other &&
        !(await ask(
          "同じ氏名の患者が登録されています。別の患者として保存しますか？",
          "別の患者として保存",
          false,
          "同名の患者を確認",
        ))
      )
        return;
      await act("patient", { value }, patient ? "患者情報を更新しました" : "患者を登録しました");
      close();
    });
  return (
    <Modal
      title={patient ? "患者情報を編集" : "患者を登録"}
      onClose={close}
      guard={working}
      foot={
        <Submit
          working={working}
          error={error}
          cancel={close}
          text={patient ? "変更を保存" : "患者を登録"}
          onSave={save}
        />
      }
    >
      <div className="stack">
        {!patient && (
          <Scanner
            block={setScanBlock}
            files={files}
            change={(f) => {
              setFiles(f);
              setChecked(false);
            }}
            patient
            apply={(x) => {
              setNeedsCheck(true);
              setChecked(false);
              change(mergePatient(value, x));
            }}
          />
        )}
        <PatientFields value={value} change={change} />
        {needsCheck && (
          <label className="accept">
            <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
            読み取り結果を原本と照合し、氏名・生年月日などを確認しました。
          </label>
        )}
      </div>
    </Modal>
  );
}
export function MemoEditor({ patient, memo }: { patient: Patient; memo?: Memo }) {
  const { act, close, ask } = useDesk(),
    { working, error, run } = useWork();
  const [category, setCategory] = useState(memo?.category || "一般"),
    [body, setBody] = useState(memo?.body || "");
  const save = (remove = false) =>
    run(async () => {
      if (remove && !(await ask("選択したメモを削除します。", "削除する", true))) return;
      if (!remove && !body.trim()) throw Error("メモを入力してください。");
      await act(
        "memo",
        { patient: patient.id, id: memo?.id || "", category, body, remove },
        remove ? "メモを削除しました" : "メモを保存しました",
      );
      close();
    });
  return (
    <Modal
      size="sm"
      title={memo ? "患者メモを編集" : "患者メモを追加"}
      subtitle={patient.name + " さん"}
      onClose={close}
      guard={working}
      foot={
        <Submit working={working} error={error} cancel={close} text="保存" onSave={() => save()}>
          {memo && (
            <button className="btn danger sm-btn left-action" onClick={() => save(true)}>
              削除
            </button>
          )}
        </Submit>
      }
    >
      <div className="stack">
        <F title="分類">
          <select value={category} onChange={(e) => setCategory(e.target.value as any)}>
            <Options list={categories} />
          </select>
        </F>
        <F title="メモ" req>
          <textarea rows={6} maxLength={3000} value={body} onChange={(e) => setBody(e.target.value)} />
        </F>
      </div>
    </Modal>
  );
}
export function OrderEditor({
  order,
  patient,
  next = false,
  ai = false,
}: {
  order?: Order;
  patient?: Patient;
  next?: boolean;
  ai?: boolean;
}) {
  const { s, act, ask, close, clear } = useDesk(),
    { working, error, run } = useWork();
  const edit = !!order && !next;
  const patients = s.patients.filter((p) => !p.deleted);
  const origin = patient || patients.find((p) => p.id === order?.patient);
  const initial: OrderInput = edit
    ? order
    : next && order
      ? {
          ...blankOrder(origin, shift(order.end, 1), order.kind),
          doctor: order.doctor,
          clinic: order.clinic,
          assignee: order.assignee,
          form: order.form,
        }
      : blankOrder(origin, s.today);
  const [value, setValue] = useState<OrderInput>(initial),
    [newPerson, setNew] = useState(!origin && !patients.length),
    [person, setPerson] = useState<PatientInput>(blankPatient()),
    [files, setFiles] = useState<Attachment[]>([]),
    [ocrNote, setOcrNote] = useState("");
  const [confirmed, setConfirmed] = useState(false),
    [scanned, setScanned] = useState(false),
    [summarizing, setSummarizing] = useState(false);
  const [scanBlock, setScanBlock] = useState("");
  const latest = useRef(value);
  latest.current = value;
  const set = (k: keyof OrderInput, v: string | number) => setValue((p) => ({ ...p, [k]: v }));
  const warns = cautions(value, s);
  const fill = (x: ParseResult) => {
    const k = x.kind ?? value.kind,
      start = x.start || value.start;
    const np = mergePatient(person, x);
    const matches = patients.filter(
      (p) => x.name && clean(x.name) === clean(p.name) && (!x.birth || !p.birth || x.birth === p.birth),
    );
    let target = patients.find((p) => p.id === value.patient),
      isNew = newPerson;
    let note = "";
    if (!edit && x.name) {
      if (matches.length === 1 && !origin) {
        target = matches[0];
        isNew = false;
        note = "患者台帳の「" + target.name + "」を選択しました。生年月日を確認してください。";
      } else if (!matches.length && !origin) {
        target = undefined;
        isNew = true;
        note = "患者台帳に一致する人がいないため、患者も同時に登録します。";
      } else if (matches.length > 1 && !origin) {
        target = undefined;
        isNew = false;
        note = "同名の患者がいます。対象を選択してください。";
      }
    }
    if (
      target &&
      x.name &&
      (clean(target.name) !== clean(x.name) || (x.birth && target.birth && x.birth !== target.birth))
    )
      note = "選択中の患者と原本の氏名または生年月日が一致しません。患者を再確認してください。";
    setPerson(np);
    setNew(isNew);
    setOcrNote(note);
    setScanned(true);
    setConfirmed(false);
    setValue({
      ...value,
      patient: target?.id || "",
      doctor: x.doctor || target?.doctor || value.doctor,
      clinic: x.clinic || target?.clinic || value.clinic,
      kind: k,
      start,
      end: x.end || maxEnd(k, start),
      issued: x.issued || start,
      form: x.form || value.form,
      raw: x.raw || value.raw,
      summary: x.summary || value.summary,
    });
  };
  const recompute = (k: number, start: string) =>
    setValue({
      ...value,
      kind: k,
      start,
      issued: value.issued === value.start ? start : value.issued,
      end: maxEnd(k, start),
    });
  const save = () =>
    run(async () => {
      if (scanBlock) throw Error(scanBlock);
      if (newPerson) validatePatient(person, s.today);
      else if (!value.patient) throw Error("患者を選択するか、「新規患者」を選んで氏名を入力してください。");
      if (![value.start, value.end, value.issued].every(dateValid) || value.end < value.start)
        throw Error("指示日と期間を確認してください。終了日は開始日以降にします。");
      if (scanned && !confirmed)
        throw Error("読み取り結果と原本を照合し、確認欄にチェックを入れてください。");
      if (
        newPerson &&
        patients.some(
          (p) =>
            clean(p.name) === clean(person.name) && (!p.birth || !person.birth || p.birth === person.birth),
        ) &&
        !(await ask(
          "台帳に同じ氏名の患者がいます。別の患者として追加しますか？",
          "追加する",
          false,
          "同名の患者を確認",
        ))
      )
        return;
      if (
        warns.length &&
        !(await ask(
          warns.join("\n\n") + "\n\n原本の記載と照合し、この内容で登録しますか？",
          "確認して登録",
          false,
          "期間・発行件数を確認",
        ))
      )
        return;
      const np = newPerson
        ? { ...person, doctor: person.doctor || value.doctor, clinic: person.clinic || value.clinic }
        : undefined;
      await act(
        "order",
        { value, newPatient: np, files, confirmed: !!warns.length, previous: next ? order?.id : "" },
        newPerson
          ? "患者と指示書を登録しました"
          : edit
            ? "指示書を更新しました"
            : next
              ? "次回分の指示書を登録しました"
              : "指示書を登録しました",
      );
      clear();
    });
  const summarize = () =>
    run(async () => {
      if (!value.raw.trim()) throw Error("指示事項の原文を入力してください。");
      setSummarizing(true);
      try {
        const r = await rpc("/summary", { text: value.raw });
        if (latest.current.raw === value.raw) set("summary", r.summary);
        else throw Error("原文が更新されたため、もう一度要約してください。");
      } finally {
        setSummarizing(false);
      }
    });
  const changePatient = (id: string) => {
    const p = patients.find((p) => p.id === id);
    setValue({ ...value, patient: id, doctor: p?.doctor || "", clinic: p?.clinic || "" });
    setOcrNote("");
  };
  return (
    <Modal
      size="lg"
      title={edit ? "指示書を編集" : next ? "次回分の指示書を作成" : "指示書を登録"}
      onClose={close}
      guard={working}
      foot={
        <Submit
          working={working}
          error={error}
          cancel={close}
          text={edit ? "変更を保存" : newPerson ? "患者と指示書を登録" : "指示書を登録"}
          onSave={save}
        />
      }
    >
      <div className="stack editor">
        {next && (
          <div className="info">
            前回の終了日の翌日を開始日にしました。次回分の原本と指示事項は新たに登録してください。前回分はそのまま残ります。
          </div>
        )}
        <Scanner
          block={setScanBlock}
          files={files}
          change={(f) => {
            setFiles(f);
            setConfirmed(false);
          }}
          apply={fill}
          expanded={ai}
        />
        {ocrNote && <div className="advice">{ocrNote}</div>}
        <div className="section-heading">
          <h3>患者情報</h3>
          {!edit && !!patients.length && (
            <div className="tabs">
              <button
                className={!newPerson ? "on" : ""}
                onClick={() => {
                  setNew(false);
                  setOcrNote("");
                }}
              >
                台帳から選択
              </button>
              <button
                className={newPerson ? "on" : ""}
                onClick={() => {
                  setNew(true);
                  set("patient", "");
                  setOcrNote("");
                }}
              >
                新規患者
              </button>
            </div>
          )}
        </div>
        {newPerson ? (
          <PatientFields
            short
            value={person}
            change={(v) => {
              setPerson(v);
              if (v.clinic !== person.clinic) set("clinic", v.clinic);
              if (v.doctor !== person.doctor) set("doctor", v.doctor);
            }}
          />
        ) : (
          <F title="患者" req>
            <select disabled={edit} value={value.patient} onChange={(e) => changePatient(e.target.value)}>
              <option value="">患者を選択してください</option>
              {patients.map((p) => (
                <option value={p.id} key={p.id}>
                  {p.name}　{p.number}　{p.birth ? nice(p.birth) + "生" : ""}
                </option>
              ))}
            </select>
          </F>
        )}
        <hr />
        <h3>指示書の内容</h3>
        <div className="grid2">
          <F title="種類" req hint={"最長期間の目安：" + periods[value.kind]}>
            <select value={value.kind} onChange={(e) => recompute(Number(e.target.value), value.start)}>
              {kinds.map((t, i) => (
                <option value={i} key={i}>
                  {t}
                </option>
              ))}
            </select>
          </F>
          <DateField title="指示日（発行日）" value={value.issued} change={(d) => set("issued", d)} req />
          <DateField title="指示開始日" value={value.start} change={(d) => recompute(value.kind, d)} req />
          <DateField
            title="指示終了日"
            value={value.end}
            min={value.start}
            change={(d) => set("end", d)}
            req
          />
          <div className="wide line-between micro">
            <span className="muted">最長終了日の候補：{nice(maxEnd(value.kind, value.start))}</span>
            <button className="link" onClick={() => set("end", maxEnd(value.kind, value.start))}>
              候補の日付を反映
            </button>
          </div>
          {warns.length > 0 && <div className="advice wide">{warns.join("\n")}</div>}
          <F title="医療機関">
            <input maxLength={120} value={value.clinic} onChange={(e) => set("clinic", e.target.value)} />
          </F>
          <F title="医師名">
            <input maxLength={100} value={value.doctor} onChange={(e) => set("doctor", e.target.value)} />
          </F>
          <F title="事業所の担当者">
            <input
              maxLength={80}
              value={value.assignee}
              placeholder={s.me.name}
              onChange={(e) => set("assignee", e.target.value)}
              list="staff-options"
            />
            <datalist id="staff-options">
              {s.members
                .filter((m) => m.enabled)
                .map((m) => (
                  <option key={m.id} value={m.name} />
                ))}
            </datalist>
          </F>
          <F title="様式">
            <input
              value={value.form}
              maxLength={100}
              placeholder="例：別紙様式16"
              onChange={(e) => set("form", e.target.value)}
            />
          </F>
          <F title="指示事項（原文）" wide>
            <textarea
              rows={4}
              value={value.raw}
              maxLength={8000}
              onChange={(e) => {
                set("raw", e.target.value);
                setConfirmed(false);
              }}
              placeholder="原本に記載された指示事項を入力"
            />
          </F>
          <div className="field wide">
            <div className="line-between">
              <label className="label" htmlFor="summary">
                要約
              </label>
              <button
                type="button"
                className="link micro"
                disabled={working || !value.raw.trim()}
                onClick={summarize}
              >
                {summarizing ? <Spinner /> : <Sparkles size={14} />}原文から要約
              </button>
            </div>
            <textarea
              id="summary"
              rows={3}
              value={value.summary}
              maxLength={8000}
              onChange={(e) => set("summary", e.target.value)}
              placeholder="要点を抜き出して保存できます"
            />
            <small>要約は原文とは別に保存されます。判断には必ず原本をご確認ください。</small>
          </div>
          {scanned && (
            <label className="accept wide">
              <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
              読み取り結果を原本と照合し、氏名・日付・指示内容を確認しました。
            </label>
          )}
          <p className="muted micro wide">
            日付・同月の件数は確認の補助です。算定の可否は、
            <a className="link" href={ruleLink} target="_blank" rel="noopener noreferrer">
              厚生労働省の通知
            </a>
            等で別途確認してください。
          </p>
        </div>
      </div>
    </Modal>
  );
}
export function OrderDetails({ order: o }: { order: Order }) {
  const { s, can, show, close, act, ask } = useDesk(),
    { working, error, run } = useWork();
  const p = s.patients.find((p) => p.id === o.patient)!;
  const list = s.letters.filter((l) => l.order === o.id);
  const change = (trash = false) =>
    run(async () => {
      if (
        trash &&
        !(await ask(
          "指示書と関連する依頼履歴をごみ箱に移動します。後で復元できます。",
          "ごみ箱に移動",
          true,
          "指示書を削除しますか？",
        ))
      )
        return;
      if (
        !trash &&
        !o.closed &&
        !(await ask(
          "終了した指示書は期限通知の対象外になります。患者の「過去」から再開できます。",
          "終了する",
          false,
          "指示書を終了しますか？",
        ))
      )
        return;
      await act(
        trash ? "orderTrash" : "closeOrder",
        { id: o.id, deleted: true, closed: !o.closed },
        trash ? "ごみ箱に移動しました" : o.closed ? "終了を取り消しました" : "指示書を終了しました",
      );
      if (trash) close();
    });
  return (
    <Modal
      title={kinds[o.kind]}
      subtitle={p.name + " さん"}
      onClose={close}
      guard={working}
      foot={
        <>
          <Message text={error} bad />
          {can ? (
            <div className="inline end detail-buttons">
              <button className="btn subtle left-action" onClick={() => show({ kind: "order", id: o.id })}>
                <PenLine size={15} />
                編集
              </button>
              <button className="btn" onClick={() => show({ kind: "order", id: o.id, next: true })}>
                <Copy size={15} />
                次回分を作成
              </button>
              <button className="btn primary" onClick={() => show({ kind: "letter", id: o.id })}>
                <Send size={15} />
                依頼書を作成
              </button>
            </div>
          ) : (
            <button className="btn" onClick={close}>
              閉じる
            </button>
          )}
        </>
      }
    >
      <div className="stack detail">
        <div className="line-between">
          <a className="link" href={"#/app/patients/" + p.id} onClick={close}>
            {p.name} さんの台帳
            <ChevronRight size={16} />
          </a>
          <Status order={o} />
        </div>
        <dl className="facts single">
          <Row name="指示期間">
            {nice(o.start)} 〜 {nice(o.end)}
            <small className="muted secondary-date">
              {jp(o.start)} 〜 {jp(o.end)}
            </small>
          </Row>
          <Row name="指示日">{nice(o.issued)}</Row>
          <Row name="医療機関">{o.clinic}</Row>
          <Row name="医師名">{o.doctor}</Row>
          <Row name="担当者">{o.assignee}</Row>
          {o.form && <Row name="様式">{o.form}</Row>}
        </dl>
        <div className="section-heading">
          <h3>原本</h3>
          {(can || !!o.files.length) && (
            <button className="btn sm-btn" onClick={() => show({ kind: "view", id: o.id })}>
              <FolderOpen size={15} />
              {o.files.length ? "閲覧" + (can ? "・追加" : "") : "原本を追加"}
            </button>
          )}
        </div>
        {o.files.length ? (
          <div className="choice-list">
            {o.files.map((f) => (
              <button key={f.id} onClick={() => show({ kind: "view", id: o.id, file: f.id })}>
                <span>
                  <Paperclip size={14} /> {f.name}
                </span>
                <ChevronRight size={15} />
              </button>
            ))}
          </div>
        ) : (
          <p className="micro muted">保存された原本はありません。</p>
        )}
        <div className="summary-box">
          <h4>要約</h4>
          <p className="prose">{o.summary || "未登録"}</p>
        </div>
        <div>
          <h4>指示事項（原文）</h4>
          <p className="prose" style={{ marginTop: 6 }}>
            {o.raw || "未登録"}
          </p>
        </div>
        <hr />
        <h3>依頼履歴</h3>
        {list.length ? (
          <div className="choice-list">
            {list.map((l) => (
              <button
                key={l.id}
                onClick={() => show({ kind: "letter", id: o.id, letter: l.id, viewOnly: !can })}
              >
                <div>
                  {nice(l.date)} ・ {l.style}
                  <small>
                    {l.owner}　{l.clinic}
                  </small>
                </div>
                <Step name={l.stage} />
                <ChevronRight size={15} />
              </button>
            ))}
          </div>
        ) : (
          <span className="muted">まだ依頼していません。</span>
        )}
        {can && (
          <div className="line-between">
            <button className="link micro" disabled={working} onClick={() => change()}>
              {o.closed ? <RotateCcw size={14} /> : <FileCheck2 size={14} />}
              {o.closed ? "終了を取り消す" : "この指示書を終了"}
            </button>
            <button className="link danger micro" disabled={working} onClick={() => change(true)}>
              <Trash2 size={14} />
              ごみ箱に移動
            </button>
          </div>
        )}
      </div>
    </Modal>
  );
}
