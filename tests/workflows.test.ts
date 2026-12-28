import test, { after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  activeOrders,
  blankOrder,
  blankPatient,
  cautions,
  currentEnd,
  dateAt,
  due,
  historyOnly,
  kinds,
  limitInfo,
  maxEnd,
  parseDate,
  phase,
  shift,
  type Order,
  type Patient,
} from "../shared/schema";
import { parsePages, summarize } from "../server/language";

// Test fixtures are isolated from the preview. Mail is never sent from tests.
const sandbox = mkdtempSync(join(tmpdir(), "shiori-tests-"));
process.env.SHIORI_DATA_DIR = sandbox;
process.env.SHIORI_ENABLE_MAIL = "0";
after(() => rmSync(sandbox, { recursive: true, force: true }));
const { store, uid, book, Fail } = await import("../server/storage");
const { newBook, demoProfile } = await import("../server/demo");
const { command } = await import("../server/actions");
const { scheduled, mailReady } = await import("../server/mail");
const { selectPlan, changeCancellation } = await import("../server/plans");
const { scanUploads, orderSheet, sample, preview } = await import("../server/files");
const staff = "試験 職員",
  clinic = "青葉中央クリニック",
  doctor = "青葉 太郎";
const practice = () => newBook("テスト用事業所", staff, "demo@example.org");
const patient = (): Patient => ({
  ...blankPatient(),
  name: "若葉 つばさ",
  id: uid(),
  birth: "1952-09-12",
  clinic,
  doctor,
  memos: [],
  deleted: false,
});
const order = (p: Patient, kind = 0, start = "2026-05-01"): Order => ({
  ...blankOrder(p, start, kind),
  id: uid(),
  raw: "架空の記録を確認してください。",
  closed: false,
  deleted: false,
  files: [],
  form: "別紙様式" + [16, 18, 16, 17, "17の2"][kind],
});
function organization() {
  const id = uid(),
    b = practice(),
    p = patient();
  b.patients.push(p);
  b.orders.push(order(p));
  store.addOrg(id, b);
  const admin = store.addUser(id, demoProfile(uid() + "@example.org", staff), "", "管理者");
  const worker = store.addUser(id, demoProfile(uid() + "@example.org", "職員"), "", "職員");
  const reader = store.addUser(id, demoProfile(uid() + "@example.org", "閲覧者"), "", "閲覧のみ");
  return { id, b, p, admin, worker, reader };
}

test("和暦と境界日、閏年、月末と指示日を含む5種類の最長日", () => {
  assert.equal(parseDate("昭和２７年９月１２日"), "1952-09-12");
  assert.equal(parseDate("平成元年1月8日"), "1989-01-08");
  assert.equal(parseDate("平成31年5月1日"), "");
  assert.equal(parseDate("R.6.2.29"), "2024-02-29");
  assert.equal(parseDate("令和5年2月29日"), "");
  assert.equal(parseDate("20261009"), "2026-10-09");
  assert.deepEqual(
    kinds.map((_, i) => maxEnd(i, "2026-01-01")),
    ["2026-06-30", "2026-01-14", "2026-01-07", "2026-06-30", "2026-01-14"],
  );
  assert.equal(maxEnd(0, "2023-08-31"), "2024-02-29");
  assert.equal(maxEnd(3, "2024-08-31"), "2025-02-28");
  assert.equal(maxEnd(4, "2026-12-31"), "2027-01-13");
});

test("指示書の期限区分と通知対象、患者削除時の一括非表示", () => {
  const b = practice(),
    p = patient(),
    today = "2026-05-15";
  b.patients = [p];
  const os = [-1, 0, 14, 15, 41].map((n) => ({ ...order(p), end: shift(today, n) }));
  os[4].start = shift(today, 1);
  os.push({ ...os[0], id: uid(), closed: true });
  b.orders = os;
  assert.deepEqual(
    os.map((o) => phase(o, b.settings, today).key),
    ["late", "soon", "soon", "ok", "future", "closed"],
  );
  assert.deepEqual(
    due(b, today).map((o) => o.id),
    os.slice(0, 3).map((o) => o.id),
  );
  p.deleted = true;
  assert.equal(activeOrders(b).length, 0);
  assert.equal(limitInfo(b).used, 0);
  p.deleted = false;
  assert.equal(activeOrders(b).length, 6);
});

test("特別は同月2・3件目、精神科特別は2件目、重複と期間超過を判定", () => {
  const b = practice(),
    p = patient();
  b.patients = [p];
  b.orders = [order(p, 1), order(p, 4)];
  assert.match(cautions(order(p, 1, "2026-05-15"), b).join(""), /2件目/);
  assert.match(cautions(order(p, 4, "2026-05-15"), b).join(""), /月1件/);
  assert.match(cautions(order(p, 1, "2026-05-02"), b).join(""), /重な/);
  b.orders.push(order(p, 1, "2026-05-15"));
  assert.match(cautions(order(p, 1, "2026-05-29"), b).join(""), /3件目/);
  assert.equal(cautions(order(p, 1, "2026-06-15"), b).length, 0);
  assert.match(cautions({ ...order(p, 2), end: "2026-05-08" }, b).join(""), /7日/);
});

test("一体様式の左右・指示期間、続きの指示事項、氏名と生年月日の食い違い", () => {
  const text =
    "別紙様式16\n訪問看護指示書　在宅患者訪問点滴注射指示書\n患者氏名 若葉 つばさ\n生年月日 昭和27年9月12日\n訪問看護指示期間 令和8年5月1日～令和8年10月31日 点滴注射指示期間 令和8年5月4日～令和8年5月10日\n指示事項\n帳票を確認する。";
  const paper = { text, method: "text", mark: "right" };
  const iv = parsePages([paper], "order");
  assert.equal(iv.kind, 2);
  assert.equal(iv.start, "2026-05-04");
  assert.equal(iv.end, "2026-05-10");
  const care = parsePages([{ ...paper, mark: "left" }], "order");
  assert.equal(care.kind, 0);
  assert.equal(care.start, "2026-05-01");
  assert.equal(care.end, "2026-10-31");
  const second = { ...paper, text: "患者氏名 若葉 つばさ\n指示事項\n受付結果を記録する。" };
  const pair = parsePages([paper, second], "order");
  assert.match(pair.raw!, /帳票を確認する。\n受付結果を記録する。/);
  for (const next of [text.replace("若葉", "別名"), text.replace("9月12日", "9月13日")]) {
    const mixed = parsePages([paper, { ...paper, text: next }], "order");
    assert.equal(mixed.mixed, true);
    assert.equal(mixed.name, undefined);
    assert.equal(mixed.raw, undefined);
  }
  assert.equal(summarize("期限は変更しない。\n日時を確認する。"), "・期限は変更しない。\n・日時を確認");
});

test("5種類の架空原本PDFで期間と医師を抽出し、医療証では患者情報だけを抽出", async () => {
  const p = patient();
  for (const [i] of kinds.entries()) {
    const o = order(p, i);
    const { data } = await orderSheet(p, o);
    const r = await scanUploads([{ name: "練習.pdf", data }], "order");
    assert.equal(r.name, "若葉つばさ");
    assert.equal(r.birth, p.birth);
    assert.equal(r.kind, i);
    assert.equal(r.form, o.form);
    assert.equal(r.doctor, "青葉太郎");
    assert.equal(r.clinic, clinic);
    assert.equal(r.start, o.start);
    assert.equal(r.end, o.end);
    assert.equal(r.raw, o.raw);
    assert.ok(r.summary);
  }
  const card = await sample("patient"),
    r = await scanUploads([card], "patient");
  assert.equal(r.birth, "1952-09-12");
  assert.equal(r.name, "若葉つばさ");
  assert.equal(r.kind, undefined);
});

test("文字レイヤーのないJPEGを2枚まとめて日本語OCR処理", async () => {
  const file = await sample("order"),
    page = await preview(file.data, 1, false);
  const src = page.src.split(",")[1];
  const files = [
    { name: "1.jpg", data: src },
    { name: "2.jpg", data: src },
  ];
  const r = await scanUploads(files, "order");
  assert.equal(r.method, "日本語AI-OCR");
  assert.equal(r.name, "若葉つばさ");
  assert.equal(r.birth, "1952-09-12");
  assert.equal(r.kind, 0);
  assert.match(r.warnings.join(""), /複数ページ/);
});

test("2事業所の台帳・原本を分離し、職員に管理者設定を渡さない", async () => {
  const a = organization(),
    b = organization(),
    id = uid();
  const bytes = Buffer.from("synthetic content");
  store.putFile(a.id, id, bytes);
  assert.deepEqual(store.getFile(a.id, id), bytes);
  assert.throws(
    () => store.getFile(b.id, id),
    (e) => e instanceof Fail && e.status === 404,
  );
  const s = store.state(b.worker.id, false);
  assert.ok(!s.patients.some((p) => p.id === a.p.id));
  assert.deepEqual(s.settings.emails, []);
  assert.equal(s.code, "");
  assert.equal(s.history.length, 0);
  await assert.rejects(
    command(b.reader, {
      action: "patient",
      data: { value: { ...blankPatient(), name: "確認用" } },
      revision: 1,
    }),
    (e) => e instanceof Fail && e.status === 403,
  );
  await assert.rejects(
    command(a.worker, { action: "settings", data: { section: "plan", value: a.b.settings }, revision: 1 }),
    (e) => e instanceof Fail && e.status === 403,
  );
});

test("同時登録の失敗で患者のみを残さない。更新の競合・削除と復元に対応", async () => {
  const a = organization();
  const input = { ...blankPatient(), name: "青葉 例子", clinic, doctor },
    v = { ...blankOrder(undefined, "2026-05-01", 2), end: "2026-05-26" };
  const data = { newPatient: input, value: v };
  await assert.rejects(command(a.worker, { action: "order", data, revision: 1 }), /期間と件数/);
  assert.equal(store.state(a.admin.id, false).patients.length, 1);
  const created = await command(a.worker, {
    action: "order",
    data: { ...data, confirmed: true },
    revision: 1,
  });
  assert.equal(created.state.patients.length, 2);
  const item = created.state.orders.find((o) => o.id === created.id)!;
  const remove = { action: "patientTrash", data: { id: item.patient, deleted: true }, revision: 1 };
  await assert.rejects(command(a.admin, remove), /更新/);
  const moved = await command(a.admin, { ...remove, revision: 2 });
  assert.equal(activeOrders(moved.state).length, 1);
  const back = await command(a.admin, {
    action: "patientTrash",
    data: { id: item.patient, deleted: false },
    revision: 3,
  });
  assert.ok(activeOrders(back.state).some((o) => o.id === created.id));
});

test("患者数の上限とプラン変更、特典の消化・満期、解約の予約と撤回", async () => {
  const a = organization(),
    rows = Array.from({ length: 10 }, (_, i) => ({ ...blankPatient(), name: "試験" + i }));
  await assert.rejects(command(a.admin, { action: "import", data: { rows }, revision: 1 }), /上限/);
  const plan = { tier: 1, cycle: "月払い" as const };
  await command(a.admin, {
    action: "settings",
    data: { section: "plan", value: { ...a.b.settings, ...plan } },
    revision: 1,
  });
  const loaded = await command(a.worker, { action: "import", data: { rows }, revision: 2 });
  assert.equal(limitInfo(loaded.state).used, 11);
  assert.throws(() => selectPlan(loaded.state, a.b.settings, ""), /上限/);
  const b = practice();
  selectPlan(b, plan, "TRIAL3", "2026-11-30");
  assert.equal(b.trialUntil, "2027-02-28");
  assert.equal(historyOnly(b, "2027-02-28"), false);
  assert.equal(historyOnly(b, "2027-03-01"), true);
  selectPlan(b, plan, "", "2027-03-02");
  assert.equal(currentEnd(b, "2027-03-02"), "2027-04-01");
  assert.throws(() => selectPlan(b, plan, "TRIAL6", "2027-03-02"), /すでに/);
  changeCancellation(b, true, "2027-03-03");
  assert.equal(historyOnly(b, "2027-04-02"), true);
  changeCancellation(b, false, "2027-03-04");
  assert.equal(historyOnly(b, "2027-04-02"), false);
  assert.equal(currentEnd(b, "2027-04-02"), "2027-05-01");
  const six = practice();
  selectPlan(six, plan, "TRIAL6", "2026-12-01");
  assert.equal(six.trialUntil, "2027-05-31");
});

test("閲覧専用期間は台帳を変更できずプラン再選択で再開", async () => {
  const a = organization(),
    s = store.station(a.id)!,
    b = book(s);
  selectPlan(b, { tier: 1, cycle: "月払い" }, "TRIAL3", shift(dateAt(), -150));
  store.saveOrg(s, b);
  assert.equal(historyOnly(store.state(a.worker.id, false)), true);
  const cmd = { action: "patient", data: { value: { ...blankPatient(), name: "再開 確認" } }, revision: 2 };
  await assert.rejects(command(a.worker, cmd), /利用期間が終了/);
  const res = await command(a.admin, {
    action: "settings",
    data: { section: "plan", value: b.settings },
    revision: 2,
  });
  assert.equal(historyOnly(res.state), false);
  const inserted = await command(a.worker, { ...cmd, revision: res.state.revision });
  assert.equal(inserted.state.patients.length, 2);
});

test("日本時間の通知時刻と日次の重複抑止、複数宛先と個人名の除外", async () => {
  const a = organization(),
    st = store.station(a.id)!,
    b = book(st);
  assert.equal(mailReady, false);
  b.settings.mailing = true;
  b.settings.hour = 9;
  b.settings.emails = ["first@example.org", "second@example.org"];
  store.saveOrg(st, b);
  const time = Date.parse("2026-10-31T00:00:00Z");
  await scheduled(time - 1000);
  assert.equal(store.state(a.admin.id, false).outbox.length, 0);
  await scheduled(time);
  await scheduled(time + 3600000);
  const out = store.state(a.admin.id, false).outbox;
  assert.equal(out.length, 1);
  assert.match(out[0].status, /未送信/);
  assert.equal(out[0].to, b.settings.emails.join(", "));
  assert.ok(out[0].auto && !out[0].body.includes(a.p.name));
});
