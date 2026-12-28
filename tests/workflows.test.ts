import test, { after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Papa from "papaparse";
import {
  ordersCsv,
  patientsCsv,
  readOrders,
  readPatients,
  readTemplates,
  sampleCsv,
  templatesCsv,
} from "../shared/csv";
import {
  activeOrders,
  addMonths,
  age,
  blankOrder,
  blankPatient,
  cautions,
  dateAt,
  defaultKinds,
  duplicates,
  eraYear,
  joinName,
  kindOf,
  longest,
  normalizeBook,
  parseDate,
  periodEnd,
  planEnd,
  readOnly,
  shift,
  span,
  stamp,
  statuses,
  tiers,
  usage,
  type Order,
  type Patient,
  type Role,
} from "../shared/schema";

// Every record here is fictional and kept apart from the preview. Nothing is sent outside.
const sandbox = mkdtempSync(join(tmpdir(), "shiori-tests-"));
process.env.SHIORI_DATA_DIR = sandbox;
after(() => rmSync(sandbox, { recursive: true, force: true }));
const { store, uid, book, Fail } = await import("../server/storage");
const { newBook } = await import("../server/demo");
const { command } = await import("../server/actions");
const { applyPromo, changeCancellation, selectPlan } = await import("../server/plans");
const { orderSheet, preview, sample, scanUploads } = await import("../server/files");
const { parsePages, summarize } = await import("../server/language");

const clinic = "青葉中央クリニック",
  doctor = "青葉 太郎";
const patient = (last = "若葉", first = "つばさ", birth = "1952-09-12"): Patient => ({
  ...blankPatient(),
  id: uid(),
  last,
  first,
  lastKana: "ワカバ",
  firstKana: "ツバサ",
  name: joinName(last, first),
  kana: "ワカバ ツバサ",
  birth,
  sex: "女性",
  memos: [],
  deleted: false,
  createdAt: "2026-04-01 09:00",
});
const order = (p: Patient, kind = 0, start = "2026-05-01"): Order => ({
  ...blankOrder(defaultKinds(), start),
  id: uid(),
  patient: p.id,
  kind,
  end: longest(kindOf(defaultKinds(), kind).days, start),
  issued: start,
  clinic,
  doctor,
  raw: "架空の記録を確認してください。",
  closed: false,
  deleted: false,
  files: [],
  createdAt: start + " 09:00",
  createdBy: "試験 管理者",
});
const entry = (last: string, first = "例子") => ({
  ...blankPatient(),
  last,
  first,
  lastKana: "アオバ",
  firstKana: "レイコ",
  birth: "1950-02-03",
  sex: "女性",
});
const practice = () => newBook("テスト用事業所", "試験 管理者", "test@example.org");

// A practice with one member of each role, signed in as each of them.
function organization(change: (b: ReturnType<typeof practice>, p: Patient) => void = () => {}, demo = false) {
  const id = uid(),
    b = practice(),
    p = patient();
  b.patients.push(p);
  b.orders.push(order(p));
  change(b, p);
  store.addStation(id, b, demo ? uid() : undefined);
  const enter = (name: string, role: Role) => {
    const person = {
      name,
      email: uid() + "@example.org",
      consent: stamp(),
      version: "",
      method: "パスワード" as const,
    };
    const user = store.addUser(id, person, "", role),
      key = uid();
    store.login(key, user.id, id);
    return store.session(key)!;
  };
  const people = {
    admin: enter("管理者", "事業所管理者"),
    nurse: enter("看護師", "看護師"),
    clerk: enter("事務職員", "事務職員"),
    reader: enter("閲覧者", "閲覧のみ"),
  };
  const now = () => store.state(people.admin);
  const run = async (action: string, data: object, who = people.admin) =>
    command(who, { action, data, revision: now().revision });
  return { id, p, ...people, now, run };
}
const refused =
  (status: number, message = /./) =>
  (e: unknown) =>
    e instanceof Fail && e.status === status && message.test(e.message);

test("和暦と境界日、閏年、指示書5種類の最長日", () => {
  assert.equal(parseDate("昭和２７年９月１２日"), "1952-09-12");
  assert.equal(parseDate("平成元年1月8日"), "1989-01-08");
  assert.equal(parseDate("平成31年5月1日"), "");
  assert.equal(parseDate("R.6.2.29"), "2024-02-29");
  assert.equal(parseDate("令和5年2月29日"), "");
  assert.equal(parseDate("20261009"), "2026-10-09");
  assert.equal(eraYear(1989), "昭和64年・平成元年");
  assert.equal(eraYear(2019), "平成31年・令和元年");
  assert.equal(age("1952-09-12", "2026-09-11"), "73");
  assert.equal(age("1952-09-12", "2026-09-12"), "74");
  assert.deepEqual(
    defaultKinds().map((k) => [k.name, span(k.days), longest(k.days, "2026-01-01")]),
    [
      ["訪問看護指示書", "6ヶ月", "2026-06-30"],
      ["精神科訪問看護指示書", "6ヶ月", "2026-06-30"],
      ["精神科特別訪問看護指示書", "14日", "2026-01-14"],
      ["特別訪問看護指示書", "14日", "2026-01-14"],
      ["在宅患者訪問点滴注射指示書", "7日", "2026-01-07"],
    ],
  );
  assert.equal(longest(180, "2023-08-31"), "2024-02-29");
  assert.equal(longest(180, "2024-08-31"), "2025-02-28");
  assert.equal(longest(14, "2026-12-31"), "2027-01-13");
  assert.equal(addMonths("2026-12-25", 12), "2027-12-25");
  assert.equal(addMonths("2028-02-29", 12), "2029-02-28");
});

test("指示書の状況、残り日数、更新済みの判定", () => {
  const b = practice(),
    today = "2026-05-15";
  const add = (end: string, change: Partial<Order> = {}) => {
    const p = patient(),
      o = { ...order(p), end, ...change };
    b.patients.push(p);
    b.orders.push(o);
    return o;
  };
  const list = [
    add(shift(today, -1)),
    add(today),
    add(shift(today, 30)),
    add(shift(today, 31)),
    add(""),
    add(today, { closed: true }),
  ];
  const read = (o: Order) => {
    const { label, rest } = statuses(b, today).get(o.id)!;
    return [label, rest].filter(Boolean).join(" ");
  };
  assert.deepEqual(list.map(read), [
    "期限切れ 1日経過",
    "期限間近 本日まで",
    "期限間近 残り30日",
    "有効 残り31日",
    "期間未定",
    "終了",
  ]);
  // The next instruction only counts when it begins without a gap.
  const next = { ...list[0], id: uid(), start: shift(today, 1), end: shift(today, 90) };
  b.orders.push(next);
  assert.equal(read(list[0]), "期限切れ 1日経過");
  next.start = today;
  assert.equal(read(list[0]), "終了 更新済み");
  next.kind = 1;
  assert.equal(read(list[0]), "期限切れ 1日経過");
  b.patients[1].status = "終了";
  assert.equal(read(list[1]), "終了");
  b.patients[2].deleted = true;
  assert.ok(!activeOrders(b).includes(list[2]));
  assert.equal(usage(b, today).patients, 5);
});

test("期間の重なり、同じ月の特別指示書、最長期間の超過を知らせる", () => {
  const b = practice(),
    p = patient();
  b.patients = [p];
  b.orders = [order(p), order(p, 1), order(p, 4)];
  const read = (o: Order) => cautions(o, b).join("");
  assert.match(read(order(p, 0, "2026-10-31")), /期間が重なって/);
  assert.equal(read(order(p, 0, "2026-11-01")), "");
  assert.match(read(order(p, 1, "2026-05-15")), /同じ月/);
  assert.match(read(order(p, 4, "2026-05-31")), /同じ月/);
  assert.equal(read(order(p, 1, "2026-06-15")), "");
  assert.match(read({ ...order(p, 2), end: "2026-05-08" }), /7日・2026年5月7日まで/);
  assert.equal(read({ ...order(p, 2), end: "" }), "");
});

test("一体様式の左右と指示期間、続きの指示事項、氏名と生年月日の食い違い", () => {
  const text =
    "別紙様式16\n訪問看護指示書　在宅患者訪問点滴注射指示書\n患者氏名 若葉 つばさ\n生年月日 昭和27年9月12日\n訪問看護指示期間 令和8年5月1日～令和8年10月31日 点滴注射指示期間 令和8年5月4日～令和8年5月10日\n指示事項\n帳票を確認する。";
  const paper = { text, method: "text", mark: "right" };
  const drip = parsePages([paper], "order");
  assert.deepEqual([drip.kind, drip.start, drip.end], [2, "2026-05-04", "2026-05-10"]);
  assert.deepEqual([drip.last, drip.first, drip.birth], ["若葉", "つばさ", "1952-09-12"]);
  const care = parsePages([{ ...paper, mark: "left" }], "order");
  assert.deepEqual([care.kind, care.start, care.end], [0, "2026-05-01", "2026-10-31"]);
  const second = { ...paper, text: "患者氏名 若葉 つばさ\n指示事項\n受付結果を記録する。" };
  assert.match(parsePages([paper, second], "order").raw!, /帳票を確認する。\n受付結果を記録する。/);
  for (const next of [text.replace("若葉", "別名"), text.replace("9月12日", "9月13日")]) {
    const mixed = parsePages([paper, { ...paper, text: next }], "order");
    assert.equal(mixed.mixed, true);
    assert.equal(mixed.name, undefined);
    assert.equal(mixed.raw, undefined);
  }
  // A summary must never turn a negative instruction into a positive one.
  assert.equal(
    summarize("期限は変更しない。\n日時を確認する。"),
    "・期限は変更しない。\n・日時を確認".replace("。", ""),
  );
});

test("架空の原本PDFから5種類の指示書を読み取り、医療証では患者情報だけを読み取る", async () => {
  const p = patient();
  for (const kind of defaultKinds()) {
    const o = order(p, kind.id);
    const { data } = await orderSheet(p, o, kind.name);
    const r = await scanUploads([{ name: "練習.pdf", data }], "order");
    assert.deepEqual(
      [r.last, r.first, r.birth, r.kind, r.doctor, r.clinic, r.start, r.end, r.raw],
      [p.last, p.first, p.birth, kind.id, doctor, clinic, o.start, o.end, o.raw],
    );
    assert.ok(r.summary);
  }
  const card = await scanUploads([await sample("patient")], "patient");
  assert.deepEqual([card.last, card.first, card.birth], ["若葉", "つばさ", "1952-09-12"]);
  assert.match(card.medical!, /被保険者番号/);
  assert.equal(card.kind, undefined);
});

test("文字情報のないJPEG2枚をまとめて日本語OCRで読み取る", async () => {
  const file = await sample("order"),
    page = await preview(file.data, 1, false),
    data = page.src.split(",")[1];
  const r = await scanUploads(
    ["1.jpg", "2.jpg"].map((name) => ({ name, data })),
    "order",
  );
  assert.equal(r.method, "日本語AI-OCR");
  assert.equal(r.name, "若葉つばさ");
  assert.equal(r.birth, "1952-09-12");
  assert.equal(r.kind, 0);
  assert.match(r.warnings.join(""), /複数ページ/);
});

test("CSVは書き出した内容をそのまま取り込め、直す箇所を行ごとに知らせる", () => {
  const table = (text: string) =>
    Papa.parse<Record<string, string>>(text.replace(/^\ufeff/, ""), { header: true, skipEmptyLines: "greedy" }).data;
  const p = { ...patient(), phone: "+81-00-0000", note: '=1+1\n"改行"、カンマ,あり', address: "-" };
  const back = readPatients(table(patientsCsv([p])), []);
  assert.deepEqual(back[0].problems, []);
  for (const key of ["last", "first", "lastKana", "firstKana", "birth", "sex", "phone", "note", "address"] as const)
    assert.equal(back[0].value![key], p[key], key);
  // A formula character is kept as text when the file is opened in a spreadsheet.
  assert.match(patientsCsv([p]), /"'=1\+1/);

  assert.ok(readPatients(table(sampleCsv("patients")), []).every((r) => r.value));
  assert.ok(readTemplates(table(sampleCsv("templates")), []).every((r) => r.value));
  assert.match(readPatients(table(patientsCsv([p])), [p])[0].problems.join(""), /登録されています/);
  const bad = readPatients(
    table(
      "氏名,フリガナ,生年月日,性別\n青葉 花,アオバ ハナ,1950/2/30,女\n青葉花,アオバ ハナ,S25.2.3,女\n青葉 花,アオバ ハナ,S25.2.3,女\n青葉 花,アオバ ハナ,1950-02-03,女",
    ),
    [],
  );
  assert.match(bad[0].problems.join(""), /生年月日を確認/);
  assert.equal(bad[0].detail, "1950/2/30");
  assert.match(bad[1].problems.join(""), /空白/);
  assert.equal(bad[2].value!.birth, "1950-02-03");
  assert.match(bad[3].problems.join(""), /4行目と/);

  const kinds = defaultKinds(),
    o = order(p);
  const text = ordersCsv([o, { ...order(p, 1), end: "" }], [p], kinds);
  const orders = readOrders(table(text), { patients: [p], kinds, orders: [] });
  assert.deepEqual(
    orders.map((r) => [r.value!.patient, r.value!.kind, r.value!.start, r.value!.end]),
    [
      [p.id, 0, o.start, o.end],
      [p.id, 1, "2026-05-01", ""],
    ],
  );
  assert.match(readOrders(table(text), { patients: [], kinds, orders: [] })[0].problems.join(""), /先に患者/);
  assert.match(readOrders(table(text), { patients: [p], kinds, orders: [o] })[0].problems.join(""), /登録されて/);
  const templates = practice().templates;
  assert.equal(readTemplates(table(templatesCsv(templates)), [])[0].value!.body, templates[0].body);
});

test("事業所ごとにデータを分け、役割ごとに操作を制限する", async () => {
  const a = organization(),
    b = organization(),
    id = uid(),
    bytes = Buffer.from("synthetic content");
  store.putFile(a.id, id, bytes);
  assert.deepEqual(await store.getFile(a.id, id), bytes);
  await assert.rejects(store.getFile(b.id, id), refused(404));
  assert.throws(() => store.putFile(a.id, uid(), Buffer.alloc(300e6)), refused(507, /合計300MB/));
  await assert.rejects(b.run("patient.delete", { ids: [a.p.id] }), refused(404));

  const seen = store.state(b.nurse);
  assert.ok(!seen.patients.some((p) => p.id === a.p.id));
  assert.equal(seen.code, "");
  assert.equal(seen.org, null);
  assert.deepEqual([seen.invites, seen.backups], [[], []]);
  assert.deepEqual(
    seen.members.map((m) => !!m.email),
    seen.members.map((m) => m.id === b.nurse.id),
  );

  const value = entry("青葉");
  await assert.rejects(a.run("patient.save", { value }, a.reader), refused(403, /閲覧権限/));
  const { id: added } = await a.run("patient.save", { value }, a.clerk);
  await assert.rejects(a.run("patient.delete", { ids: [added] }, a.clerk), refused(403, /削除の権限/));
  const note = { patient: added, body: "架空のメモ", category: "一般" };
  const { id: memo } = await a.run("memo", note, a.clerk);
  await assert.rejects(a.run("memo", { patient: added, id: memo, remove: true }, a.clerk), refused(403));
  await a.run("memo", { patient: added, id: memo, remove: true }, a.nurse);
  await a.run("patient.delete", { ids: [added] }, a.nurse);
  for (const [action, data] of [
    ["station.code", {}],
    ["plan.select", { tier: 1, cycle: "月払い" }],
    ["invite.create", { email: "new@example.org", role: "看護師" }],
    ["member.save", { id: a.clerk.id, role: "看護師" }],
    ["patient.merge", { from: a.p.id, to: a.p.id }],
    ["backup.import", { backup: {} }],
  ] as const)
    await assert.rejects(a.run(action, data, a.nurse), refused(403, /事業所管理者のみ/), action);

  // A change of role applies to a browser that is already signed in.
  await a.run("member.save", { id: a.clerk.id, role: "看護師" });
  await a.run("patient.restore", { ids: [added] }, store.session(a.clerk.key));
  await a.run("member.remove", { id: a.reader.id });
  assert.equal(store.session(a.reader.key), undefined);
});

test("古い画面からの変更と、途中で失敗した登録を保存しない", async () => {
  const a = organization();
  const value = { ...blankOrder(defaultKinds(), "2026-05-01"), patient: a.p.id, clinic, doctor };
  const sheet = await sample("order"),
    before = a.now();
  await assert.rejects(
    command(a.clerk, {
      action: "order.save",
      data: { value: { ...value, end: "2026-04-01" }, files: [sheet] },
      revision: before.revision,
    }),
    refused(400, /開始日以降/),
  );
  await assert.rejects(
    command(a.clerk, {
      action: "order.save",
      data: { value, files: [{ name: "a.pdf", data: "A".repeat(40) }] },
      revision: before.revision,
    }),
    refused(422),
  );
  assert.equal(a.now().orders.length, before.orders.length);
  assert.equal(store.fileIds(a.id).size, 0);

  const saved = await a.run("order.save", { value, files: [sheet, sheet] }, a.clerk),
    find = () => a.now().orders.find((o) => o.id === saved.id)!;
  assert.equal(find().createdBy, "事務職員");
  const [first, second] = find().files.map((f) => f.id);
  await assert.rejects(
    command(a.nurse, { action: "order.delete", data: { id: saved.id }, revision: before.revision }),
    refused(409, /更新されました/),
  );
  // Reorder one original, remove the other and add a new one in a single save.
  await a.run("order.save", { value: { ...value, id: saved.id }, files: [sheet], arrange: ["new:0", second] }, a.clerk);
  assert.equal(find().files.length, 2);
  assert.equal(find().files[1].id, second);
  assert.ok(!store.fileIds(a.id).has(first));

  await a.run("patient.delete", { ids: [a.p.id] });
  assert.equal(activeOrders(a.now()).length, 0);
  await a.run("patient.restore", { ids: [a.p.id] });
  assert.equal(activeOrders(a.now()).length, 2);
});

test("重複した患者を見つけて統合し、指示書・依頼文・メモを引き継ぐ", async () => {
  const twin = { ...patient(), phone: "000-0000-0001", note: "統合元の備考", kana: "", lastKana: "", firstKana: "" };
  const a = organization((b, p) => {
    Object.assign(p, { note: "統合先の備考" });
    twin.memos = [{ id: uid(), body: "引き継ぐメモ", category: "一般", at: stamp(), author: "看護師" }];
    b.patients.push(twin, patient("若葉", "みのる", "1980-01-01"));
    b.orders.push(order(twin, 1));
  });
  const groups = duplicates(a.now().patients);
  assert.deepEqual(
    groups.map((g) => [g.reason, g.ids.length]),
    [["氏名と生年月日が一致", 2]],
  );
  const request = {
    ...{ id: "", patient: twin.id, clinic, doctor, method: "FAX", due: "2026-06-01" },
    ...{ template: "standard-v2", body: "架空の依頼です。" },
  };
  await a.run("request.save", { value: request });
  await assert.rejects(a.run("patient.merge", { from: a.p.id, to: a.p.id }), refused(400, /別の患者/));
  await a.run("patient.merge", { from: twin.id, to: a.p.id });
  const s = a.now(),
    kept = s.patients.find((p) => p.id === a.p.id)!;
  assert.deepEqual([kept.phone, kept.note, kept.kana], ["000-0000-0001", "統合先の備考", "ワカバ ツバサ"]);
  assert.equal(kept.memos[0].body, "引き継ぐメモ");
  assert.ok(s.orders.every((o) => o.patient === a.p.id));
  assert.equal(s.requests[0].patient, a.p.id);
  assert.equal(duplicates(s.patients).length, 0);
  await assert.rejects(a.run("patient.restore", { ids: [twin.id] }), refused(400, /統合した患者/));
});

test("料金は50名まで月980円、51名以上は月5,000円で、年額は12か月分の0.8倍", () => {
  assert.deepEqual(
    tiers.map((t) => [t.name, t.patients, t.monthly, t.annual]),
    [
      ["トライアル", 5, 0, 0],
      ["スタンダード", 50, 980, 9408],
      ["無制限", Infinity, 5000, 48000],
    ],
  );
});

test("デモのスタンダードは50名まで登録でき、51人目からは無制限で登録する", async () => {
  // The practice starts with one patient, so 49 more reach the limit.
  const a = organization((b) => b.patients.push(...Array.from({ length: 48 }, (_, i) => patient("試験" + i))), true);
  await a.run("plan.select", { tier: 1, cycle: "月払い" });
  await a.run("patient.save", { value: entry("五十") });
  assert.equal(a.now().usage.patients, 50);
  await assert.rejects(a.run("patient.save", { value: entry("五十一") }), refused(409, /上限（50名）/));
  await a.run("plan.select", { tier: 2, cycle: "月払い" });
  await a.run("patient.save", { value: entry("五十一") });
  assert.equal(a.now().usage.patients, 51);
  await assert.rejects(a.run("plan.select", { tier: 1, cycle: "月払い" }), refused(409, /上限を超えて/));
  await assert.rejects(a.run("plan.select", { tier: 3, cycle: "月払い" }));
});

test("デモでトライアルの上限、プロモコード、プラン変更、解約の予約と取り消しを試す", async () => {
  const a = organization(undefined, true);
  const rows = ["一", "二", "三", "四", "五"].map((n) => entry("試験" + n));
  await assert.rejects(a.run("patient.import", { rows }), refused(409, /上限（5名）/));
  assert.equal(a.now().patients.length, 1);
  await a.run("plan.select", { tier: 1, cycle: "月払い" });
  await a.run("patient.import", { rows }, a.clerk);
  assert.equal(a.now().usage.patients, 6);
  await assert.rejects(a.run("plan.select", { tier: 0, cycle: "月払い" }), refused(409, /上限を超えて/));

  const b = practice(),
    today = "2026-12-01";
  b.trialEnd = "2027-12-01";
  assert.throws(() => applyPromo(b, "UNKNOWN", today), refused(400));
  applyPromo(b, " trial3 ", today);
  assert.equal(b.trialEnd, "2028-03-01");
  assert.throws(() => applyPromo(b, "TRIAL6", today), refused(409, /使用/));
  assert.equal(readOnly(b, "2028-03-01"), false);
  assert.equal(readOnly(b, "2028-03-02"), true);
  assert.throws(() => changeCancellation(b, true, today), refused(400));

  selectPlan(b, { tier: 2, cycle: "月払い" }, "2027-01-31");
  assert.equal(planEnd(b), "");
  assert.equal(periodEnd(b, "2027-02-01"), "2027-02-28");
  changeCancellation(b, true, "2027-02-10");
  assert.equal(readOnly(b, "2027-02-28"), false);
  assert.equal(readOnly(b, "2027-03-01"), true);
  changeCancellation(b, false, "2027-02-20");
  assert.equal(readOnly(b, "2027-03-01"), false);
});

test("無料期間が終わると閲覧のみになり、プランを選ぶだけでは再開できない", async () => {
  const a = organization((b) => (b.trialEnd = shift(dateAt(), -1)));
  assert.equal(a.now().locked, true);
  await assert.rejects(a.run("patient.save", { value: entry("再開") }), refused(403, /閲覧のみ/));
  await assert.rejects(a.run("plan.select", { tier: 0, cycle: "月払い" }), refused(403));
  await assert.rejects(a.run("plan.select", { tier: 1, cycle: "年払い" }), refused(403));
  await assert.rejects(a.run("plan.promo", { code: "TRIAL6" }), refused(403));
  await assert.rejects(a.run("plan.cancel", { cancel: false }), refused(403));
  assert.equal(a.now().locked, true);
  const legacy = organization((b) => {
    b.settings.tier = 2;
    b.patients.push(...Array.from({ length: 6 }, () => patient()));
  });
  assert.equal(legacy.now().settings.tier, 0);
  assert.equal(legacy.now().patients.length, 7);
  await assert.rejects(legacy.run("patient.save", { value: entry("追加") }), refused(409));
});

test("依頼文、テンプレート、指示書種類を編集でき、最後の1件は削除できない", async () => {
  const a = organization();
  const { id: template } = await a.run("template.save", {
    value: { id: "", name: "継続のお願い", body: "次回分をお願いいたします。", description: "" },
  });
  const value = {
    ...{ id: "", patient: a.p.id, clinic, doctor, method: "郵送", due: "2026-06-01" },
    ...{ template, body: "次回分をお願いいたします。" },
  };
  const { id } = await a.run("request.save", { value }, a.clerk);
  await a.run("request.save", { value: { ...value, id, method: "FAX" } });
  assert.equal(a.now().requests.length, 1);
  assert.equal(a.now().requests[0].method, "FAX");
  assert.equal(a.now().requests[0].createdBy, "事務職員");
  await a.run("template.delete", { id: "standard-v2" });
  assert.equal(a.now().templates[0].standard, true);
  await assert.rejects(a.run("template.delete", { id: template }), refused(409, /1件以上/));

  const { id: kind } = await a.run("kind.save", { value: { id: -1, name: "試験用の指示書", days: 60 } });
  assert.equal(kind, "5");
  await assert.rejects(a.run("kind.save", { value: { id: -1, name: "試験用の指示書", days: 10 } }), refused(409));
  // Instructions already registered keep the name of a kind that has been deleted.
  await a.run("kind.delete", { id: 0 });
  assert.equal(kindOf(a.now().kinds, 0).name, "訪問看護指示書");
  const next = { ...blankOrder(defaultKinds(), "2026-11-01"), patient: a.p.id };
  await assert.rejects(a.run("order.save", { value: next }), refused(400, /選択し直して/));
});

// The format used before the names were split and requests became independent.
const earlier = (p = uid(), o = uid(), l = uid()) => {
  const { supplement: _s, createdAt: _a, createdBy: _b, ...kept } = order({ ...patient(), id: p });
  const { email: _e, ...settings } = practice().settings;
  return {
    settings: { ...settings, tier: 1 },
    code: "ABCDE-12345-ABCD",
    planStart: "2026-01-10",
    patients: [
      {
        id: p,
        name: "若葉　つばさ",
        kana: "ワカバ ツバサ",
        birth: "1952-09-12",
        sex: "未選択",
        status: "介入終了",
        clinic,
        doctor,
        memos: [],
        deleted: false,
      },
      { id: uid(), name: "一語名", kana: "", birth: "", sex: "未選択", status: "介入中", memos: [], deleted: false },
    ],
    orders: [{ ...kept, id: o }],
    templates: [{ id: "old", name: "以前のテンプレート", body: "架空の本文です。" }],
    letters: [
      {
        ...{
          id: l,
          order: o,
          stage: "返送待ち",
          date: "2026-05-01",
          doctor,
          clinic,
          body: "架空の依頼です。",
          owner: "職員",
        },
        ...{ note: "", from: "テスト用事業所", tel: "", senderFax: "", address: "", patientName: "若葉　つばさ" },
        ...{ birth: "1952-09-12", updated: "2026-05-02 10:00", history: [] },
      },
    ],
    history: [{ at: "2026-01-10 09:00", actor: "職員", event: "患者を登録" }],
    outbox: [],
    lastRun: "",
  };
};

test("以前の形式の台帳を失わずに変換する", () => {
  const raw = earlier(),
    b = normalizeBook(structuredClone(raw));
  assert.deepEqual(
    b.patients.map((p) => [p.last, p.first, p.status, p.sex, p.name]),
    [
      ["若葉", "つばさ", "終了", "未回答", "若葉　つばさ"],
      ["一語名", "", "介入中", "未回答", "一語名"],
    ],
  );
  assert.equal(b.patients[0].clinic, clinic);
  assert.equal(b.orders[0].raw, raw.orders[0].raw);
  assert.deepEqual(
    [b.requests[0].status, b.requests[0].patient, b.requests[0].due],
    ["送付済み", raw.patients[0].id, "2026-05-08"],
  );
  assert.deepEqual(
    b.templates.map((t) => !!t.standard),
    [true, false],
  );
  assert.equal(b.createdAt, "2026-01-10");
  assert.equal(b.trialEnd, "2027-01-10");
  assert.equal(b.kinds.length, 5);
  assert.deepEqual([b.letters.length, b.history.length], [1, 1]);
  assert.equal(normalizeBook(b), b);
});

test("以前の4つのプランを新しい3つのプランに引き継ぎ、始まっている無料期間は縮めない", () => {
  const kept = [0, 1, 2, 3].map((tier) => {
    const b = practice();
    return normalizeBook({ ...b, format: 2, trialEnd: "2027-12-01", settings: { ...b.settings, tier } });
  });
  assert.deepEqual(
    kept.map((b) => [tiers[b.settings.tier].name, b.trialEnd, b.format]),
    ["トライアル", "スタンダード", "スタンダード", "無制限"].map((name) => [name, "2027-12-01", 3]),
  );
  // Reading the same book again must not move its plan a second time.
  assert.equal(normalizeBook(kept[2]).settings.tier, 1);
  assert.equal(practice().trialEnd, shift(dateAt(), 29));
});

test("JSONバックアップを復元すると、同じ記録は上書きし、ほかの記録は残す", async () => {
  const old = normalizeBook(earlier() as any),
    a = organization((b) => (b.settings.tier = 1));
  const { patients, orders, requests, templates, kinds } = old;
  const backup = { app: "訪看しおり", format: 2, patients, orders, requests, templates, kinds };
  const first = await a.run("backup.import", { backup, file: "以前の控え.json" });
  assert.match(first.info!, /追加5件・更新6件/);
  let s = a.now();
  assert.equal(s.patients.length, 3);
  assert.equal(s.patients.find((p) => p.name === "一語名")!.birth, "");
  assert.equal(s.templates.filter((t) => t.standard).length, 1);

  await a.run("patient.status", { id: patients[0].id, status: "入院中" });
  const again = await a.run("backup.import", { backup, file: "以前の控え.json" });
  assert.match(again.info!, /追加0件・更新11件/);
  s = a.now();
  assert.equal(s.patients.find((p) => p.id === patients[0].id)!.status, "終了");
  assert.ok(s.patients.some((p) => p.id === a.p.id));
  assert.equal(s.backups[0].kind, "JSONインポート");

  const broken = { ...backup, orders: [{ ...orders[0], patient: "missing" }] };
  await assert.rejects(a.run("backup.import", { backup: broken }), refused(400, /指示書の1件目/));
  await assert.rejects(
    a.run("backup.import", { backup: { ...backup, app: "別のアプリ" } }),
    /訪看しおりのバックアップ/,
  );
  assert.equal(a.now().patients.length, 3);
});

test("監査ログは操作した人と内容を残し、条件で絞り込める", async () => {
  const a = organization((b) => b.history.push({ at: "2026-01-10 09:00", actor: "以前の職員", event: "患者を登録" }));
  await a.run("patient.save", { value: entry("記録") }, a.clerk);
  await a.run("order.close", { id: a.now().orders[0].id, closed: true });
  const all = store.audit(a.id, { type: "audit" });
  assert.deepEqual(
    all.rows.map((r) => [r.name, r.action, r.target]),
    [
      ["管理者", "更新", "指示書"],
      ["事務職員", "登録", "患者"],
      ["以前の職員", "登録", "患者"],
    ],
  );
  assert.match(all.rows[1].detail, /記録 例子/);
  assert.equal(store.audit(a.id, { type: "audit", user: a.clerk.id }).count, 1);
  assert.equal(store.audit(a.id, { type: "audit", target: "患者", from: dateAt() }).count, 1);
  assert.equal(store.audit(a.id, { type: "audit", to: "2026-01-10" }).count, 1);
  assert.equal(book(store.station(a.id)!).history.length, 1);
});
