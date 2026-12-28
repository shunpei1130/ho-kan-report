import { useMemo, useRef, useState } from "react";
import { useSearch } from "wouter";
import {
  ArchiveRestore,
  CircleCheck,
  FilePlus2,
  Mail,
  Pencil,
  RotateCcw,
  Sparkles,
  Trash2,
  UserPlus,
} from "lucide-react";
import {
  activePatients,
  blankOrder,
  cautions,
  clean,
  kindOf,
  longDate,
  longest,
  longStamp,
  orderInput,
  shift,
  span,
  tiers,
  type Order,
  type OrderInput,
  type ParseResult,
  type PatientInput,
  type State,
} from "@shared/schema";
import { rpc } from "@/lib/queryClient";
import {
  A,
  Advice,
  Area,
  Blank,
  Chips,
  DateInput,
  F,
  Find,
  go,
  Message,
  NewButton,
  Options,
  Pager,
  PageTitle,
  Panel,
  PatientPicker,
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
import { encode, PaperList, Reader, savedPapers, Thumb, uploadLimit, useFill, Viewer, type Paper } from "./Files";
import { CsvImport } from "./CsvImport";
import { CsvButtons, PageSize, PatientDialog, Removed } from "./Patients";
import { count } from "./Dashboard";

const issuer = (o: { clinic: string; doctor: string }) =>
  [o.clinic, o.doctor && o.doctor + " 先生"].filter(Boolean).join(" ");
export const period = (o: { start: string; end: string }) =>
  longDate(o.start) + "〜" + (o.end ? longDate(o.end) : "期間未定");
export function OrderTable({ list, person = true }: { list: Order[]; person?: boolean }) {
  const { s, status } = useDesk();
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            {person && <th scope="col">患者名</th>}
            <th scope="col">指示書種類</th>
            <th scope="col">指示期間</th>
            <th scope="col">医療機関・医師</th>
            <th scope="col">状態</th>
          </tr>
        </thead>
        <tbody>
          {list.map((o) => {
            const p = s.patients.find((x) => x.id === o.patient),
              kind = kindOf(s.kinds, o.kind).name,
              to = "/instructions/" + o.id;
            return (
              <tr key={o.id}>
                {person && (
                  <td className="main-cell">
                    <A to={to} aria-label={(p?.name || "") + " " + kind}>
                      {p?.name}
                    </A>
                    <small>{p?.kana}</small>
                  </td>
                )}
                <td data-label="指示書種類" className={person ? "" : "main-cell"}>
                  {person ? kind : <A to={to}>{kind}</A>}
                </td>
                <td data-label="指示期間">
                  <Units text={period(o)} />
                </td>
                <td data-label="医療機関・医師">{issuer(o) || "—"}</td>
                <td data-label="状態">
                  <StatusTag status={status.get(o.id)} rest />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const filters = ["すべて", "有効", "期限間近", "期限切れ", "期間未定"] as const;
const sorts = ["期限が近い順", "登録順（新しい順）", "フリガナ順"] as const;
export function OrderList() {
  const { s, status, can, canDelete, act } = useDesk();
  const asked = new URLSearchParams(useSearch()).get("status") || "";
  const [word, setWord] = useState(""),
    [filter, setFilter] = useState<string>(filters.includes(asked as never) ? asked : "すべて"),
    [sort, setSort] = useState<string>(sorts[0]),
    [dialog, setDialog] = useState<"" | "csv" | "removed">("");
  const people = useMemo(() => new Map(s.patients.map((p) => [p.id, p])), [s.patients]);
  const live = useMemo(() => s.orders.filter((o) => status.has(o.id)), [s.orders, status]);
  const found = useMemo(() => {
    const key = clean(word),
      name = (o: Order) => people.get(o.patient)?.kana || people.get(o.patient)?.name || "";
    const list = live.filter(
      (o) =>
        (filter === "すべて" || status.get(o.id)?.label === filter) &&
        (!key ||
          [people.get(o.patient)?.name, people.get(o.patient)?.kana, o.doctor, o.clinic].some((t) =>
            clean(t || "").includes(key),
          )),
    );
    // Overdue and expiring instructions come first, then those without an end date, then finished ones.
    const rank = (o: Order) => ({ open: 1, closed: 2 })[status.get(o.id)!.key as string] || 0;
    if (sort === sorts[0])
      list.sort((a, b) => rank(a) - rank(b) || (rank(a) ? b.start.localeCompare(a.start) : a.end.localeCompare(b.end)));
    if (sort === sorts[1]) list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    if (sort === sorts[2]) list.sort((a, b) => name(a).localeCompare(name(b), "ja") || a.end.localeCompare(b.end));
    return list;
  }, [live, people, status, word, filter, sort]);
  const view = usePages(found, word + filter + sort),
    tally = (key: string) => live.filter((o) => status.get(o.id)?.key === key).length;
  const removed = s.orders.filter((o) => o.deleted && people.get(o.patient) && !people.get(o.patient)!.deleted);
  const cards = [
    ["総数", live.length, "すべて", ""],
    ["有効", tally("valid"), "有効", ""],
    ["期限間近（30日以内）", tally("soon"), "期限間近", "soon"],
    ["期限切れ", tally("late"), "期限切れ", "late"],
  ] as const;
  return (
    <>
      <PageTitle title="指示書管理" desc="架空の指示書を使って、登録と期限管理を試せます。">
        {can && <NewButton to="/instructions/new" text="指示書登録" />}
      </PageTitle>
      <div className="stats">
        {cards.map(([label, n, to, tone]) => (
          <button key={label} className="stat" onClick={() => setFilter(to)}>
            <span>{label}</span>
            <b className={n ? tone : ""}>{count(n, "件")}</b>
          </button>
        ))}
      </div>
      <Panel flush>
        <div className="list-tools">
          <Find value={word} change={setWord} hint="患者名・医師名・医療機関名で検索" />
          <Chips label="状態" value={filter} change={setFilter} list={filters} />
        </div>
        <div className="list-bar">
          <b>{count(found.length, "件")}の指示書</b>
          <Pick value={sort} change={setSort} label="並び順">
            <Options list={sorts} />
          </Pick>
          <CsvButtons
            type="orders"
            rows={found.length < live.length ? found.map((o) => o.id) : undefined}
            add={() => setDialog("csv")}
          />
        </div>
        {found.length ? (
          <OrderTable list={view.rows} />
        ) : live.length ? (
          <Blank title="該当する指示書がありません" info="検索する言葉や状態を変えてください。">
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
          <Blank title="指示書がありません" info="指示書はまだ登録されていません。新しい指示書を登録してください。">
            {can && <NewButton to="/instructions/new" text="指示書を登録する" />}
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
          削除した指示書（{removed.length}件）
        </button>
      )}
      {dialog === "csv" && <CsvImport kind="orders" close={() => setDialog("")} />}
      {dialog === "removed" && (
        <Removed
          title="削除した指示書"
          list={removed.map((o) => ({
            id: o.id,
            name: people.get(o.patient)!.name,
            info: kindOf(s.kinds, o.kind).name + "　" + period(o),
          }))}
          restore={(id) => act("order.restore", { id }, "指示書を元に戻しました。")}
          close={() => setDialog("")}
        />
      )}
    </>
  );
}

export function OrderForm({ id = "" }: { id?: string }) {
  const { s, status, can } = useDesk();
  const old = s.orders.find((o) => o.id === id && status.has(o.id));
  if (!can || (id && !old))
    return (
      <>
        <PageTitle title={id ? "指示書の編集" : "指示書登録"} back={["/instructions", "指示書管理"]} />
        <Panel>
          <Blank
            title={can ? "指示書が見つかりません" : "登録・編集はできません"}
            info={can ? "削除された可能性があります。" : "役割またはプランの状態を確認してください。"}
          />
        </Panel>
      </>
    );
  return <OrderEditor old={old} />;
}
const pickInput = (o: Order): OrderInput =>
  Object.fromEntries(Object.keys(blankOrder()).map((k) => [k, o[k as keyof OrderInput]])) as OrderInput;
function firstValue(s: State, query: URLSearchParams): OrderInput {
  const blank = blankOrder(s.kinds, s.today),
    active = activePatients(s);
  const prior = s.orders.find((o) => o.id === query.get("next") && !o.deleted);
  if (prior && active.some((p) => p.id === prior.patient)) {
    // The next instruction begins the day after the current one ends.
    const kind = kindOf(s.kinds, prior.kind),
      start = shift(prior.end, 1) || s.today;
    return {
      ...blank,
      patient: prior.patient,
      doctor: prior.doctor,
      clinic: prior.clinic,
      start,
      ...(kind.deleted
        ? { end: longest(kindOf(s.kinds, blank.kind).days, start) }
        : { kind: kind.id, end: longest(kind.days, start) }),
    };
  }
  return { ...blank, patient: active.find((p) => p.id === query.get("patient"))?.id || "" };
}
// The files that go into the next request, within what one request can carry.
function nextBatch(papers: Paper[]) {
  const list: Paper[] = [];
  let size = 0;
  for (const p of papers) {
    if (p.id) continue;
    if (list.length === 8 || (list.length && size + p.blob!.size > uploadLimit)) break;
    list.push(p);
    size += p.blob!.size;
  }
  return list;
}
function OrderEditor({ old }: { old?: Order }) {
  const { s, act, ask, notify } = useDesk();
  const query = new URLSearchParams(useSearch());
  const start = useRef(old ? pickInput(old) : firstValue(s, query)),
    first = useRef(old ? savedPapers(old.files) : []);
  const [v, setV] = useState(start.current),
    [papers, setPapers] = useState<Paper[]>(first.current),
    [busy, setBusy] = useState(false),
    [errors, setErrors] = useState<Record<string, string>>({});
  const [read, setRead] = useState<ParseResult | null>(null),
    [adding, setAdding] = useState(false),
    // Set once the record exists, so that a retry after a failed upload continues with it.
    [saved, setSaved] = useState(old?.id || "");
  const { working, error, run, setError } = useWork(),
    summary = useWork(),
    unchanged = useOriginal(old),
    fill = useFill<Record<string, unknown>>(start.current);
  const dirty =
    JSON.stringify(v) !== JSON.stringify(start.current) ||
    papers.map((p) => p.key).join() !== first.current.map((p) => p.key).join();
  useGuard(dirty && !working, true);
  const change = (next: OrderInput) => {
    setV(next);
    setErrors((e) =>
      Object.fromEntries(Object.entries(e).filter(([k]) => next[k as keyof OrderInput] === v[k as keyof OrderInput])),
    );
  };
  const put = (key: "doctor" | "clinic" | "raw" | "summary" | "supplement") => ({
    value: v[key],
    change: (text: string) => change({ ...v, [key]: text }),
    error: errors[key],
  });
  const kinds = s.kinds.filter((k) => !k.deleted || k.id === old?.kind),
    kind = kindOf(s.kinds, v.kind),
    limit = longest(kind.days, v.start);
  const setPeriod = (part: Partial<OrderInput>) => {
    const next = { ...v, ...part };
    change({ ...next, end: longest(kindOf(s.kinds, next.kind).days, next.start) });
  };
  const person = s.patients.find((p) => p.id === v.patient);
  const readName = read?.name || [read?.last, read?.first].filter(Boolean).join(" ");
  const matches = readName
    ? activePatients(s).filter(
        (p) => clean(p.name) === clean(readName) && (!read?.birth || !p.birth || p.birth === read.birth),
      )
    : [];
  const apply = (r: ParseResult) => {
    setRead(r);
    const { name: _n, birth: _b, transcript: _t, warnings: _w, method: _m, mixed: _x, ...found } = r;
    const next = fill(v, found) as OrderInput;
    // Without an end date on the paper, use the longest period for the kind and start that were read.
    if (!r.end && next.end === v.end && (next.kind !== v.kind || next.start !== v.start))
      next.end = longest(kindOf(s.kinds, next.kind).days, next.start);
    if (!next.patient) {
      const name = clean(r.name || (r.last || "") + (r.first || ""));
      const same =
        name && r.birth ? activePatients(s).filter((p) => clean(p.name) === name && p.birth === r.birth) : [];
      if (same.length === 1) next.patient = same[0].id;
    }
    change(next);
  };
  const summarize = () =>
    summary.run(async () => {
      const r = await rpc<{ summary: string }>("/summary", { text: v.raw });
      if (!r.summary) throw Error("要約できる文章を見つけられませんでした。");
      change({ ...v, summary: r.summary });
    });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const r = orderInput.safeParse(v),
      found = r.success ? {} : problemsOf(r.error.issues);
    if (!v.end) found.end = "指示終了日を入力してください。";
    else if (v.start && v.end < v.start) found.end = "指示終了日は開始日以降にしてください。";
    setErrors(found);
    if (!r.success || Object.keys(found).length) {
      showProblem();
      return;
    }
    run(async () => {
      if (!saved || saved === old?.id) if (!(await unchanged())) return;
      const gone = first.current.filter((f) => !papers.some((p) => p.key === f.key)).length;
      if (
        gone &&
        !(await ask({
          title: "原本を" + gone + "件削除しますか？",
          text: "一覧から外した原本ファイルは、保存すると完全に削除されます。元に戻すことはできません。",
          action: "削除して保存",
          danger: true,
        }))
      )
        return;
      let list = papers,
        key = saved,
        begun = false;
      do {
        const batch = nextBatch(list);
        const files = await Promise.all(
          batch.map(async (p) => ({ name: p.name.slice(-190), data: await encode(p.blob!) })),
        );
        const arrange = list.filter((p) => p.id || batch.includes(p)).map((p) => p.id || "new:" + batch.indexOf(p));
        const answer = begun
          ? await act("order.attach", { id: key, files, arrange })
          : await act("order.save", { value: { ...r.data, id: key }, files, arrange });
        begun = true;
        key = answer.id!;
        setSaved(key);
        // The server keeps the files in the order given, so their new IDs can be matched by position.
        const ids = answer.state!.orders.find((o) => o.id === key)!.files.map((f) => f.id);
        list = list.map((p) => (p.id || batch.includes(p) ? { ...p, id: ids.shift()! } : p));
        setPapers(list);
      } while (list.some((p) => !p.id));
      notify(old ? "指示書を保存しました。" : "指示書を登録しました。");
      await go("/instructions/" + key, { force: true, replace: true });
    });
  };
  const max = tiers[s.settings.tier].orders,
    warnings = cautions(v, s);
  const back: [string, string] = old ? ["/instructions/" + old.id, "指示書の詳細"] : ["/instructions", "指示書管理"];
  const waiting = saved && !old ? papers.filter((p) => !p.id).length : 0;
  return (
    <>
      <PageTitle title={old ? "指示書の編集" : "指示書登録"} back={back} />
      {!old && !saved && s.usage.orders >= max && (
        <Advice
          list={[
            `現在のプランで1か月に作成できる指示書は${max}件までです。追加するには、プラン管理でプランを変更してください。`,
          ]}
        />
      )}
      <Panel
        title="指示書を読み取る（写真・PDF）（任意）"
        desc="架空の書類専用です。読み取った原本は指示書と一緒に保存されます。実際の書類は選ばないでください。"
      >
        <div className="stack">
          <Reader
            mode="order"
            papers={papers}
            setPapers={setPapers}
            setBusy={setBusy}
            apply={(r) => {
              setError("");
              apply(r);
            }}
          />
          <PaperList papers={papers} change={setPapers} />
        </div>
      </Panel>
      <form onSubmit={submit} noValidate>
        <Panel title="指示書情報" desc="* は必須です。">
          <div className="stack">
            <div className="grid2">
              <PatientPicker
                title="患者"
                req
                value={v.patient}
                change={(patient) => change({ ...v, patient })}
                error={errors.patient}
                keep={old?.patient}
                hint="アクティブな患者のみ表示されます（死亡・終了を除く）。"
              />
              <F
                title="指示書種類"
                req
                hint={`最長${span(kind.days)}。種類に応じた最長有効期間が、終了日に自動で設定されます。`}
              >
                <Pick value={String(v.kind)} change={(k) => setPeriod({ kind: Number(k) })} label="指示書種類">
                  {kinds.map((k) => (
                    <option key={k.id} value={k.id}>
                      {k.name}
                      {k.deleted ? "（削除済み）" : ""}
                    </option>
                  ))}
                </Pick>
              </F>
            </div>
            {readName && !person && (
              <div className="advice" role="note">
                <UserPlus size={16} />
                <div>
                  <p>
                    読み取った患者：<b>{readName}</b>
                    {read?.birth && "（" + longDate(read.birth) + "）"}
                    {matches.length
                      ? "。同じ氏名の患者が登録されています。生年月日を確かめて選択してください。"
                      : "。登録済みの患者に一致しませんでした。"}
                  </p>
                  {!matches.length && (
                    <button type="button" className="btn sm-btn" onClick={() => setAdding(true)}>
                      この内容で患者を登録
                    </button>
                  )}
                </div>
              </div>
            )}
            {readName && person && !matches.some((p) => p.id === person.id) && (
              <Advice
                list={[
                  `読み取った患者（${readName}${read?.birth ? "・" + longDate(read.birth) : ""}）と、選択中の患者（${person.name}・${longDate(person.birth) || "生年月日未登録"}）が一致しません。原本を確認してください。`,
                ]}
              />
            )}
            <div className="grid2">
              <DateInput
                title="指示開始日"
                req
                value={v.start}
                change={(start) => setPeriod({ start })}
                error={errors.start}
              />
              <DateInput
                title="指示終了日"
                req
                value={v.end}
                start={v.start}
                change={(end) => change({ ...v, end })}
                error={errors.end}
                hint={limit && "最長 " + longDate(limit)}
              />
            </div>
            <Advice list={warnings} />
            <div className="grid2">
              <Text title="発行医師名" {...put("doctor")} autoComplete="off" />
              <Text title="発行医療機関名" {...put("clinic")} autoComplete="off" />
            </div>
            <Area title="原文（指示事項）" rows={7} {...put("raw")} />
            <div className="with-action">
              <Area title="要約" rows={4} {...put("summary")} />
              <button
                type="button"
                className="btn sm-btn"
                disabled={!v.raw.trim() || summary.working}
                onClick={summarize}
              >
                {summary.working ? <Spinner /> : <Sparkles size={15} />}
                原文から要約を作成
              </button>
              <Message text={summary.error} bad />
            </div>
            <Area title="補足・未分類事項" rows={3} {...put("supplement")} />
          </div>
        </Panel>
        <div className="save-bar">
          <Message text={error} bad />
          {waiting > 0 && !working && (
            <Message
              text={`指示書は登録しましたが、原本${waiting}件を保存できていません。もう一度「保存する」を押すと、続きから保存します。`}
              bad
            />
          )}
          {Object.keys(errors).length > 0 && <Message text="入力内容を確認してください。" bad />}
          <div className="inline end">
            <A className="btn" to={saved ? "/instructions/" + saved : back[0]}>
              キャンセル
            </A>
            <button className="btn primary" disabled={working || busy}>
              {working && <Spinner />}
              保存する
            </button>
          </div>
        </div>
      </form>
      {adding && read && (
        <PatientDialog
          start={readPerson(read)}
          close={() => setAdding(false)}
          done={(patient) => {
            setAdding(false);
            change({ ...v, patient });
          }}
        />
      )}
    </>
  );
}
const readPerson = (r: ParseResult): Partial<PatientInput> =>
  Object.fromEntries(
    (["last", "first", "lastKana", "firstKana", "birth", "sex", "phone", "address"] as const)
      .filter((k) => r[k])
      .map((k) => [k, r[k]]),
  );

export function OrderDetail({ id }: { id: string }) {
  const { s, status, can, canDelete, act, ask, notify } = useDesk();
  const { working, error, run } = useWork();
  const [open, setOpen] = useState("");
  const o = s.orders.find((x) => x.id === id && status.has(x.id)),
    p = s.patients.find((x) => x.id === o?.patient);
  if (!o || !p)
    return (
      <>
        <PageTitle title="指示書の詳細" back={["/instructions", "指示書管理"]} />
        <Panel>
          <Blank title="指示書が見つかりません" info="削除された可能性があります。">
            <A className="btn" to="/instructions">
              指示書の一覧を見る
            </A>
          </Blank>
        </Panel>
      </>
    );
  const kind = kindOf(s.kinds, o.kind),
    papers = savedPapers(o.files),
    now = status.get(id)!;
  const active = activePatients(s).some((x) => x.id === p.id);
  const close = async () => {
    if (
      o.closed ||
      (await ask({
        title: "この指示書を終了にしますか？",
        text: "終了にすると、期限間近や期限切れの件数に含まれなくなります。あとから取り消せます。",
        action: "終了にする",
      }))
    )
      run(() =>
        act("order.close", { id, closed: !o.closed }, o.closed ? "終了を取り消しました。" : "指示書を終了にしました。"),
      );
  };
  const remove = async () => {
    if (
      await ask({
        title: "この指示書を削除しますか？",
        text: `${p.name}さんの${kind.name}（${period(o)}）を削除します。削除した指示書は、指示書管理の一覧の下から元に戻せます。`,
        action: "削除する",
        danger: true,
      })
    )
      run(async () => {
        await go("/instructions", { force: true });
        await act("order.delete", { id }, "指示書を削除しました。").catch((e) => notify(e.message, true));
      });
  };
  return (
    <>
      <PageTitle title={kind.name} desc={p.name + "さん"} back={["/instructions", "指示書管理"]}>
        {can && (
          <A className="btn" to={"/instructions/" + id + "/edit"}>
            <Pencil size={16} />
            編集
          </A>
        )}
        {can && (
          <button className="btn" disabled={working} onClick={close}>
            {o.closed ? <ArchiveRestore size={16} /> : <CircleCheck size={16} />}
            {o.closed ? "終了を取り消す" : "終了にする"}
          </button>
        )}
        {canDelete && (
          <button className="btn danger" disabled={working} onClick={remove}>
            <Trash2 size={16} />
            削除
          </button>
        )}
      </PageTitle>
      <Message text={error} bad />
      <Advice list={o.closed ? [] : cautions(o, s)} />
      <div className="split">
        <div className="stack">
          <Panel title="指示書情報" actions={<StatusTag status={now} rest />}>
            <dl className="facts">
              <Row name="患者">
                <A className="link" to={"/patients/" + p.id}>
                  {p.name}
                </A>
                <small>
                  <Units text={personLine(p)} />
                </small>
              </Row>
              <Row name="指示期間">
                <Units text={period(o)} />
              </Row>
              <Row name="発行医師名">{o.doctor}</Row>
              <Row name="発行医療機関名">{o.clinic}</Row>
              {o.issued && o.issued !== o.start && <Row name="指示日">{longDate(o.issued)}</Row>}
              {o.form && <Row name="様式">{o.form}</Row>}
              {o.assignee && <Row name="担当者">{o.assignee}</Row>}
              <Row name="登録">
                <Units text={[longStamp(o.createdAt), o.createdBy].filter(Boolean).join("　")} />
              </Row>
              <Row name="原文（指示事項）" wide>
                {o.raw && <span className="prose">{o.raw}</span>}
              </Row>
              <Row name="要約" wide>
                {o.summary && <span className="prose">{o.summary}</span>}
              </Row>
              <Row name="補足・未分類事項" wide>
                {o.supplement && <span className="prose">{o.supplement}</span>}
              </Row>
            </dl>
          </Panel>
        </div>
        <div className="stack">
          <Panel title={"原本" + (papers.length ? `（${papers.length}件）` : "")}>
            {papers.length ? (
              <ul className="papers view">
                {papers.map((f) => (
                  <li key={f.key}>
                    <button type="button" className="paper-open" onClick={() => setOpen(f.key)}>
                      <Thumb paper={f} />
                      <span>{f.name}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="stack tight">
                <p className="muted">保存されている原本はありません。</p>
                {can && (
                  <A className="btn sm-btn" to={"/instructions/" + id + "/edit"}>
                    原本を追加
                  </A>
                )}
              </div>
            )}
          </Panel>
          {can && active && (
            <Panel title="次の手続き">
              <div className="quick">
                <A className="btn" to={"/request-documents?patient=" + p.id}>
                  <Mail size={17} />
                  次回分の依頼文を作成
                </A>
                <A className="btn" to={"/instructions/new?next=" + id}>
                  <FilePlus2 size={17} />
                  次の指示書を登録
                </A>
              </div>
              <p className="muted micro">次の指示書には、患者、種類、医療機関、医師と、続きの指示期間が入ります。</p>
            </Panel>
          )}
        </div>
      </div>
      {open && <Viewer papers={papers} start={open} close={() => setOpen("")} />}
    </>
  );
}
