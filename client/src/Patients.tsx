import { useMemo, useRef, useState } from "react";
import {
  Download,
  FileSpreadsheet,
  FileUp,
  Keyboard,
  Pencil,
  Plus,
  RotateCcw,
  ScanText,
  Trash2,
  Upload,
} from "lucide-react";
import {
  blankPatient,
  clean,
  dateAt,
  joinName,
  legacyPatientFields,
  longDate,
  longStamp,
  pageSizes,
  patientInput,
  patientStates,
  sexes,
  tiers,
  type Patient,
  type PatientInput,
} from "@shared/schema";
import {
  A,
  Advice,
  Area,
  Blank,
  Chips,
  DateInput,
  Find,
  Label,
  go,
  Message,
  Modal,
  NewButton,
  Options,
  Pager,
  PageTitle,
  Panel,
  PatientTag,
  personLine,
  Pick,
  problemsOf,
  Row,
  showProblem,
  Spinner,
  StatusTag,
  Text,
  Units,
  useDesk,
  useGuard,
  useOriginal,
  usePages,
  useWork,
} from "./ui";
import { Reader, useFill } from "./Files";
import { CsvImport } from "./CsvImport";
import { OrderTable } from "./Instructions";

const sorts = ["登録順（新しい順）", "登録順（古い順）", "フリガナ順"] as const;
export function CsvButtons({
  type,
  rows,
  add,
}: {
  type: "patients" | "orders" | "templates";
  rows?: string[];
  add: () => void;
}) {
  const { can, download } = useDesk();
  return (
    <div className="inline csv">
      <button type="button" className="btn sm-btn" onClick={() => download(type, rows && { ids: rows })}>
        <Download size={15} />
        CSVエクスポート
      </button>
      <button type="button" className="btn sm-btn" disabled={!can} onClick={add}>
        <Upload size={15} />
        CSVインポート
      </button>
      <button type="button" className="btn sm-btn" onClick={() => download("sample", { kind: type })}>
        <FileSpreadsheet size={15} />
        CSVサンプル
      </button>
    </div>
  );
}
export function PageSize({ size, setSize }: { size: number; setSize: (n: number) => void }) {
  return (
    <div className="page-size">
      <label>
        <b>表示件数</b>
        <Pick value={String(size)} change={(v) => setSize(Number(v))} label="表示件数">
          {pageSizes.map((n) => (
            <option key={n} value={n}>
              {n}件
            </option>
          ))}
        </Pick>
      </label>
      <small>1ページあたりの件数を選択できます。</small>
    </div>
  );
}
export function PatientList() {
  const { s, status, can, canDelete, act, ask } = useDesk();
  const { working, error, run } = useWork();
  const [word, setWord] = useState(""),
    [filter, setFilter] = useState<string>("すべて"),
    [sort, setSort] = useState<string>(sorts[0]),
    [picked, setPicked] = useState<string[]>([]),
    [dialog, setDialog] = useState<"" | "csv" | "removed">("");
  const live = useMemo(() => s.patients.filter((p) => !p.deleted), [s.patients]);
  const found = useMemo(() => {
    const key = clean(word);
    const list = live.filter(
      (p) =>
        (filter === "すべて" || p.status === filter) &&
        (!key || clean(p.name).includes(key) || clean(p.kana).includes(key)),
    );
    // Patients are stored in the order they were registered.
    if (sort === sorts[0]) list.reverse();
    if (sort === sorts[2]) list.sort((a, b) => (a.kana || a.name).localeCompare(b.kana || b.name, "ja"));
    return list;
  }, [live, word, filter, sort]);
  const view = usePages(found, word + filter + sort),
    chosen = picked.filter((id) => found.some((p) => p.id === id));
  const removed = s.patients.filter((p) => p.deleted && !p.mergedInto);
  const nearest = useMemo(() => {
    const map = new Map<string, string>();
    for (const o of s.orders) {
      const key = status.get(o.id)?.key;
      if (!key || key === "closed" || !o.end) continue;
      const other = s.orders.find((x) => x.id === map.get(o.patient));
      if (!other || o.end < other.end) map.set(o.patient, o.id);
    }
    return map;
  }, [s.orders, status]);
  const all = view.rows.length > 0 && view.rows.every((p) => picked.includes(p.id));
  const toggle = (ids: string[], on: boolean) =>
    setPicked((list) => (on ? Array.from(new Set([...list, ...ids])) : list.filter((id) => !ids.includes(id))));
  const remove = async () => {
    const names = chosen.map((id) => live.find((p) => p.id === id)!.name);
    if (
      !(await ask({
        title: chosen.length + "名の患者を削除しますか？",
        text:
          names.slice(0, 5).join("、") +
          (names.length > 5 ? " ほか" + (names.length - 5) + "名" : "") +
          "\n\n患者に登録した指示書も一覧に表示されなくなります。削除した患者は、一覧の下の「削除した患者」から元に戻せます。",
        action: "削除する",
        danger: true,
      }))
    )
      return;
    await run(async () => {
      await act("patient.delete", { ids: chosen }, chosen.length + "名の患者を削除しました。");
      setPicked([]);
    });
  };
  return (
    <>
      <PageTitle title="患者管理" desc="練習用の画面です。登録できるのは架空の患者だけです。">
        {can && <NewButton to="/patients/new" text="新規患者登録" />}
      </PageTitle>
      <Message text={error} bad />
      <Panel flush>
        <div className="list-tools">
          <Find value={word} change={setWord} hint="患者名またはフリガナで検索" />
          <Chips label="状態" value={filter} change={setFilter} list={["すべて", ...patientStates]} />
        </div>
        <div className="list-bar">
          <b>{found.length.toLocaleString("ja-JP")}名の患者</b>
          <Pick value={sort} change={setSort} label="並び順">
            <Options list={sorts} />
          </Pick>
          <CsvButtons
            type="patients"
            rows={chosen.length ? chosen : found.length < live.length ? found.map((p) => p.id) : undefined}
            add={() => setDialog("csv")}
          />
          <button className="btn sm-btn danger" disabled={!canDelete || !chosen.length || working} onClick={remove}>
            {working ? <Spinner /> : <Trash2 size={15} />}
            患者を削除{chosen.length > 0 && `（${chosen.length}）`}
          </button>
        </div>
        {found.length ? (
          <div className="table-wrap">
            <table className="table people">
              <thead>
                <tr>
                  {canDelete && (
                    <th scope="col" className="tick">
                      <input
                        type="checkbox"
                        aria-label="このページの患者をすべて選択"
                        checked={all}
                        onChange={(e) =>
                          toggle(
                            view.rows.map((p) => p.id),
                            e.target.checked,
                          )
                        }
                      />
                    </th>
                  )}
                  <th scope="col">患者名</th>
                  <th scope="col">生年月日</th>
                  <th scope="col">性別</th>
                  <th scope="col">電話番号</th>
                  <th scope="col">直近の指示期限</th>
                  <th scope="col">状態</th>
                </tr>
              </thead>
              <tbody>
                {view.rows.map((p) => {
                  const o = s.orders.find((x) => x.id === nearest.get(p.id));
                  return (
                    <tr key={p.id} className={picked.includes(p.id) ? "picked" : ""}>
                      {canDelete && (
                        <td className="tick">
                          <input
                            type="checkbox"
                            aria-label={p.name + "を選択"}
                            checked={picked.includes(p.id)}
                            onChange={(e) => toggle([p.id], e.target.checked)}
                          />
                        </td>
                      )}
                      <td className="main-cell">
                        <A to={"/patients/" + p.id}>{p.name}</A>
                        <small>{p.kana}</small>
                      </td>
                      <td data-label="生年月日">
                        <Units text={personLine(p)} />
                      </td>
                      <td data-label="性別">{p.sex}</td>
                      <td data-label="電話番号">{p.phone || "—"}</td>
                      <td data-label="直近の指示期限">
                        {o ? (
                          <>
                            {longDate(o.end)} <StatusTag status={status.get(o.id)} />
                          </>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td data-label="状態">
                        <PatientTag status={p.status} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : live.length ? (
          <Blank title="該当する患者がいません" info="検索する言葉や状態を変えてください。">
            <button
              className="btn"
              onClick={() => {
                setWord("");
                setFilter("すべて");
              }}
            >
              条件を解除
            </button>
          </Blank>
        ) : (
          <Blank title="まだ患者が登録されていません">
            {can && <NewButton to="/patients/new" text="患者を登録する" />}
          </Blank>
        )}
        <div className="list-foot">
          <PageSize size={view.size} setSize={view.setSize} />
          <Pager {...view} />
        </div>
      </Panel>
      {canDelete && !!removed.length && (
        <button className="link after-list" onClick={() => setDialog("removed")}>
          <RotateCcw size={15} />
          削除した患者（{removed.length}名）
        </button>
      )}
      {dialog === "csv" && <CsvImport kind="patients" close={() => setDialog("")} />}
      {dialog === "removed" && (
        <Removed
          title="削除した患者"
          list={removed.map((p) => ({ id: p.id, name: p.name, info: personLine(p) }))}
          restore={(id, name) => act("patient.restore", { ids: [id] }, name + "を元に戻しました。")}
          close={() => setDialog("")}
        />
      )}
    </>
  );
}
export function Removed({
  title,
  list,
  restore,
  close,
}: {
  title: string;
  list: { id: string; name: string; info: string }[];
  restore: (id: string, name: string) => Promise<unknown>;
  close: () => void;
}) {
  const { working, error, run } = useWork();
  return (
    <Modal title={title} onClose={close} busy={working}>
      <Message text={error} bad />
      {list.length ? (
        <ul className="rows flat">
          {list.map((x) => (
            <li key={x.id}>
              <span>
                <b>{x.name}</b>
                <small>
                  <Units text={x.info} />
                </small>
              </span>
              <button className="btn sm-btn" disabled={working} onClick={() => run(() => restore(x.id, x.name))}>
                <RotateCcw size={15} />
                元に戻す
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">削除した記録はありません。</p>
      )}
    </Modal>
  );
}

type Errors = Record<string, string>;
export function PatientFields({
  value: v,
  change,
  errors,
  state = false,
}: {
  value: PatientInput;
  change: (next: PatientInput) => void;
  errors: Errors;
  // The status is chosen after registration.
  state?: boolean;
}) {
  const put = (key: keyof PatientInput) => (text: string) => change({ ...v, [key]: text });
  const at = (key: keyof PatientInput) => ({ value: String(v[key]), change: put(key), error: errors[key] });
  const old = legacyPatientFields.filter(([key]) => v[key]);
  return (
    <div className="stack">
      <fieldset className="pair">
        <legend>
          <Label title="患者名" req />
        </legend>
        <div className="grid2 keep">
          <Text title="姓" aria-required {...at("last")} autoComplete="off" />
          <Text title="名" aria-required {...at("first")} autoComplete="off" />
        </div>
      </fieldset>
      <fieldset className="pair">
        <legend>
          <Label title="フリガナ" req />
        </legend>
        <div className="grid2 keep">
          <Text title="セイ" aria-required {...at("lastKana")} autoComplete="off" />
          <Text title="メイ" aria-required {...at("firstKana")} autoComplete="off" />
        </div>
      </fieldset>
      <div className="grid2">
        <DateInput title="生年月日" req {...at("birth")} max={dateAt()} start="1945-01" />
        <fieldset className="field choice">
          <legend className="label">
            <Label title="性別" req />
          </legend>
          <div>
            {sexes.map((t) => (
              <label key={t}>
                <input
                  type="radio"
                  name="sex"
                  value={t}
                  checked={v.sex === t}
                  aria-invalid={!!errors.sex}
                  onChange={() => put("sex")(t)}
                />
                {t}
              </label>
            ))}
          </div>
          {errors.sex && (
            <small className="danger" role="alert">
              {errors.sex}
            </small>
          )}
        </fieldset>
        {state && (
          <label className="field">
            <span className="label">状態</span>
            <Pick value={v.status} change={put("status")} label="状態">
              <Options list={patientStates} />
            </Pick>
          </label>
        )}
        <Text title="電話番号" type="tel" inputMode="tel" {...at("phone")} autoComplete="off" />
      </div>
      <div className="grid3">
        <Text title="保険情報" {...at("insurance")} />
        <Text title="介護保険情報" {...at("care")} />
        <Text title="医療保険情報" {...at("medical")} />
      </div>
      <Text title="住所" {...at("address")} autoComplete="off" />
      <fieldset className="pair">
        <legend>緊急連絡先</legend>
        <div className="grid3">
          <Text title="名前" {...at("emergencyName")} autoComplete="off" />
          <Text title="続柄" {...at("emergencyRelation")} autoComplete="off" />
          <Text title="電話番号" type="tel" inputMode="tel" {...at("emergencyPhone")} autoComplete="off" />
        </div>
      </fieldset>
      <Area title="備考" rows={4} {...at("note")} />
      {!!old.length && (
        <fieldset className="pair">
          <legend>以前の版で登録した項目</legend>
          <div className="grid2">
            {old.map(([key, title]) => (
              <Text key={key} title={title} {...at(key)} />
            ))}
          </div>
        </fieldset>
      )}
    </div>
  );
}
// Checks the input and saves it. Asks first when the same person may already be registered.
export function useSavePatient() {
  const { s, act, ask } = useDesk();
  const [errors, setErrors] = useState<Errors>({});
  const check = (v: PatientInput) => {
    const r = patientInput.safeParse(v);
    setErrors(r.success ? {} : problemsOf(r.error.issues));
    if (!r.success) showProblem();
    return r.data;
  };
  const save = async (v: PatientInput, done: string) => {
    const twin = s.patients.find(
      (p) => !p.deleted && p.id !== v.id && p.birth === v.birth && clean(p.name) === clean(v.last + v.first),
    );
    if (
      twin &&
      !(await ask({
        title: "同じ患者が登録されている可能性があります",
        text: `${twin.name}さん（${longDate(twin.birth)}生まれ）が登録されています。別の患者として登録しますか？`,
        action: "別の患者として登録",
      }))
    )
      return;
    return act("patient.save", { value: v }, done);
  };
  return { errors, setErrors, check, save };
}
export function PatientForm({ id = "" }: { id?: string }) {
  const { s, can } = useDesk();
  const old = s.patients.find((p) => p.id === id && !p.deleted);
  if (!can || (id && !old))
    return (
      <>
        <PageTitle title={id ? "患者情報の編集" : "新規患者登録"} back={["/patients", "患者管理"]} />
        <Panel>
          <Blank
            title={can ? "患者が見つかりません" : "登録・編集はできません"}
            info={can ? "削除された可能性があります。" : "役割またはプランの状態を確認してください。"}
          />
        </Panel>
      </>
    );
  return <PatientEditor old={old} />;
}
function PatientEditor({ old }: { old?: Patient }) {
  const { s, download } = useDesk();
  const start = useRef<PatientInput>(
    old
      ? (Object.fromEntries(Object.keys(blankPatient()).map((k) => [k, old[k as keyof PatientInput]])) as PatientInput)
      : blankPatient(),
  );
  const [v, setV] = useState(start.current),
    [method, setMethod] = useState<"hand" | "read">("hand"),
    [csv, setCsv] = useState(false),
    [busy, setBusy] = useState(false);
  const { working, error, run } = useWork(),
    { errors, setErrors, check, save } = useSavePatient(),
    unchanged = useOriginal(old),
    fill = useFill(blankPatient()),
    form = useRef<HTMLFormElement>(null);
  const dirty = JSON.stringify(v) !== JSON.stringify(start.current);
  useGuard(dirty && !working, true);
  const change = (next: PatientInput) => {
    setV(next);
    const fixed = Object.keys(errors).filter((k) => next[k as keyof PatientInput] !== v[k as keyof PatientInput]);
    if (fixed.length) setErrors(Object.fromEntries(Object.entries(errors).filter(([k]) => !fixed.includes(k))));
  };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const value = check(v);
    if (!value) return;
    run(async () => {
      if (!(await unchanged())) return;
      const r = await save(
        value,
        old ? "患者情報を保存しました。" : joinName(value.last, value.first) + "さんを登録しました。",
      );
      if (r) await go("/patients/" + r.id, { force: true, replace: true });
    });
  };
  const max = tiers[s.settings.tier].patients;
  const back: [string, string] = old ? ["/patients/" + old.id, old.name] : ["/patients", "患者管理"];
  return (
    <>
      <PageTitle
        title={old ? "患者情報の編集" : "新規患者登録"}
        back={back}
        desc="架空のデータ専用です。実在する患者の情報や書類を入力・送信しないでください。"
      />
      {!old && s.usage.patients >= max && (
        <Advice
          list={[
            `現在のプランで登録できる患者は${max}名までです。追加するには、プラン管理でプランを変更してください。`,
          ]}
        />
      )}
      {!old && (
        <Panel title="登録方法">
          <div className="methods">
            <button
              type="button"
              aria-pressed={method === "hand"}
              onClick={() => {
                setMethod("hand");
                form.current?.querySelector<HTMLElement>("input")?.focus();
              }}
            >
              <Keyboard size={20} />
              手入力で登録
            </button>
            <button type="button" onClick={() => setCsv(true)}>
              <FileUp size={20} />
              CSVから一括登録
            </button>
            <button type="button" onClick={() => download("sample", { kind: "patients" })}>
              <FileSpreadsheet size={20} />
              CSVサンプルをダウンロード
            </button>
            <button type="button" aria-pressed={method === "read"} onClick={() => setMethod("read")}>
              <ScanText size={20} />
              写真・PDFからAIで読み取り
            </button>
          </div>
          <div className="method-body">
            <p>架空の指示書や保険証の写真・PDFから、読み取った内容を入力欄に反映できます。</p>
            {method === "read" && (
              <Reader mode="patient" setBusy={setBusy} apply={(r) => change(fill(v, r as Partial<PatientInput>))} />
            )}
          </div>
        </Panel>
      )}
      <form ref={form} onSubmit={submit} noValidate>
        <Panel title="患者情報" desc="* は必須です。">
          <PatientFields value={v} change={change} errors={errors} state={!!old} />
        </Panel>
        <div className="save-bar">
          <Message text={error} bad />
          {Object.keys(errors).length > 0 && <Message text="入力内容を確認してください。" bad />}
          <div className="inline end">
            <A className="btn" to={back[0]}>
              キャンセル
            </A>
            <button className="btn primary" disabled={working || busy}>
              {working && <Spinner />}
              {old ? "保存する" : "患者を登録する"}
            </button>
          </div>
        </div>
      </form>
      {csv && (
        <CsvImport
          kind="patients"
          close={(ids) => {
            setCsv(false);
            if (ids?.length) go("/patients", { force: !dirty });
          }}
        />
      )}
    </>
  );
}
// Registers a person found on an instruction without leaving its form.
export function PatientDialog({
  start,
  done,
  close,
}: {
  start: Partial<PatientInput>;
  done: (id: string) => void;
  close: () => void;
}) {
  const [v, setV] = useState<PatientInput>({ ...blankPatient(), ...start });
  const { working, error, run } = useWork(),
    { errors, check, save } = useSavePatient();
  const submit = () => {
    const value = check(v);
    if (value)
      run(async () => {
        const r = await save(value, joinName(value.last, value.first) + "さんを登録しました。");
        if (r?.id) done(r.id);
      });
  };
  return (
    <Modal
      title="患者を登録"
      size="lg"
      onClose={close}
      busy={working}
      keep
      foot={
        <>
          <Message text={error} bad />
          <div className="inline end">
            <button className="btn" type="button" disabled={working} onClick={close}>
              キャンセル
            </button>
            <button className="btn primary" type="button" disabled={working} onClick={submit}>
              {working && <Spinner />}
              患者を登録する
            </button>
          </div>
        </>
      }
    >
      <PatientFields value={v} change={setV} errors={errors} />
    </Modal>
  );
}

export function PatientDetail({ id }: { id: string }) {
  const { s, can, canDelete, act, ask, notify } = useDesk();
  const { working, error, run } = useWork();
  const p = s.patients.find((x) => x.id === id && !x.deleted);
  if (!p)
    return (
      <>
        <PageTitle title="患者管理" back={["/patients", "患者管理"]} />
        <Panel>
          <Blank title="患者が見つかりません" info="削除または統合された可能性があります。">
            <A className="btn" to="/patients">
              患者の一覧を見る
            </A>
          </Blank>
        </Panel>
      </>
    );
  const orders = s.orders.filter((o) => o.patient === id && !o.deleted),
    requests = s.requests.filter((r) => r.patient === id && !r.deleted),
    old = legacyPatientFields.filter(([key]) => p[key]);
  const setStatus = (status: string) =>
    run(() => act("patient.status", { id, status }, `状態を「${status}」に変更しました。`));
  const remove = async () => {
    if (
      await ask({
        title: p.name + "さんを削除しますか？",
        text: "患者に登録した指示書も一覧に表示されなくなります。削除した患者は、患者管理の一覧の下から元に戻せます。",
        action: "削除する",
        danger: true,
      })
    )
      run(async () => {
        await go("/patients", { force: true });
        await act("patient.delete", { ids: [id] }, p.name + "さんを削除しました。").catch((e) => {
          notify(e.message, true);
        });
      });
  };
  const removeMemo = async (memo: string) => {
    if (
      await ask({
        title: "メモを削除しますか？",
        text: "削除したメモは元に戻せません。",
        action: "削除する",
        danger: true,
      })
    )
      run(() => act("memo", { patient: id, id: memo, remove: true }, "メモを削除しました。"));
  };
  return (
    <>
      <PageTitle title={p.name} desc={p.kana} back={["/patients", "患者管理"]}>
        {can ? (
          <Pick value={p.status} change={setStatus} label="状態" disabled={working}>
            <Options list={patientStates} />
          </Pick>
        ) : (
          <PatientTag status={p.status} />
        )}
        {can && (
          <A className="btn" to={"/patients/" + id + "/edit"}>
            <Pencil size={16} />
            編集
          </A>
        )}
        {canDelete && (
          <button className="btn danger" disabled={working} onClick={remove}>
            <Trash2 size={16} />
            削除
          </button>
        )}
      </PageTitle>
      <Message text={error} bad />
      <div className="stack">
        <Panel title="基本情報">
          <dl className="facts">
            <Row name="生年月日">
              <Units text={personLine(p)} />
            </Row>
            <Row name="性別">{p.sex}</Row>
            <Row name="電話番号">{p.phone}</Row>
            <Row name="保険情報">{p.insurance}</Row>
            <Row name="介護保険情報">{p.care}</Row>
            <Row name="医療保険情報">{p.medical}</Row>
            <Row name="住所" wide>
              {p.address}
            </Row>
            <Row name="緊急連絡先" wide>
              {[
                p.emergencyName && p.emergencyName + (p.emergencyRelation && `（${p.emergencyRelation}）`),
                !p.emergencyName && p.emergencyRelation,
                p.emergencyPhone,
              ]
                .filter(Boolean)
                .join("　")}
            </Row>
            <Row name="備考" wide>
              {p.note}
            </Row>
            {old.map(([key, title]) => (
              <Row key={key} name={title}>
                {p[key]}
              </Row>
            ))}
          </dl>
        </Panel>
        <Panel
          title="指示書"
          flush={!!orders.length}
          actions={can && <NewButton to={"/instructions/new?patient=" + id} text="指示書を登録" />}
        >
          {orders.length ? (
            <OrderTable list={[...orders].sort((a, b) => (b.end || "9").localeCompare(a.end || "9"))} person={false} />
          ) : (
            <p className="muted">登録されている指示書はありません。</p>
          )}
        </Panel>
        <Panel
          title="依頼文"
          flush={!!requests.length}
          actions={
            can && (
              <A className="btn" to={"/request-documents?patient=" + id}>
                <Plus size={16} />
                依頼文を作成
              </A>
            )
          }
        >
          {requests.length ? (
            <ul className="rows">
              {requests.map((r) => (
                <li key={r.id}>
                  <A to={"/request-documents?id=" + r.id}>
                    <span>
                      <b>
                        {[r.clinic, r.doctor && r.doctor + " 先生"].filter(Boolean).join(" ") || "依頼先の指定なし"}
                      </b>
                      <small>
                        {r.method}・返信期限 {longDate(r.due)}
                      </small>
                    </span>
                    <small>{longStamp(r.createdAt)}</small>
                  </A>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">作成した依頼文はありません。</p>
          )}
        </Panel>
        {!!p.memos.length && (
          <Panel title="以前の版で登録したメモ" flush>
            <ul className="rows flat">
              {p.memos.map((m) => (
                <li key={m.id}>
                  <span>
                    <span className="prose">{m.body}</span>
                    <small>
                      {m.category}・{longStamp(m.at)}・{m.author}
                    </small>
                  </span>
                  {canDelete && (
                    <button
                      className="icon-btn"
                      aria-label="このメモを削除"
                      disabled={working}
                      onClick={() => removeMemo(m.id)}
                    >
                      <Trash2 size={16} />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </Panel>
        )}
      </div>
    </>
  );
}
