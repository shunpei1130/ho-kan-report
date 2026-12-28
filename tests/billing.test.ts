import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test, type TestContext } from "node:test";
import Papa from "papaparse";
import { dateAt, days, inclusiveMonthEnd, policy, shift, type Ledger, type State } from "../shared/schema";
import {
  billStatus,
  cannotOrder,
  charge,
  eligibleTier,
  funnel,
  paymentDue,
  serviceDates,
  workload,
} from "../shared/billing";
import { batchesCsv, readBatches } from "../shared/csv";
import { serve, type Browser } from "./browser";

// No users, accounts or funds outside this temporary database.
const folder = mkdtempSync(join(tmpdir(), "shiori-billing-"));
const key = "test-local-operator-only",
  password = "test-accounts-only";
process.env.SHIORI_DATA_DIR = folder;
process.env.SHIORI_OPERATOR_KEY = key;
after(() => rmSync(folder, { recursive: true, force: true }));
const { app, errors } = await import("../server/app");
const { registerRoutes } = await import("../server/routes");
const { store, profile, Fail } = await import("../server/storage");
const { operateBilling } = await import("../server/billing");
registerRoutes(app);
app.use(errors);
const seller = {
  name: "架空事業者",
  owner: "試験 担当",
  address: "架空県テスト町",
  tel: "000-0000-0000",
  email: "receipt@example.org",
};
const bank = { bank: "架空銀行", branch: "検証支店", kind: "普通", number: "0000000", holder: "テストヨウ" };
const issuer = (v = 0) => ({ key, action: "issuer", seller, bank, agree: true, version: v });
const state = (desk: Browser): Promise<State> => desk.json("state");
async function signup(desk: Browser, name: string, code?: string) {
  const email = name + "@example.org";
  await desk.json("auth/register", {
    station: "試験事業所" + name,
    name,
    email,
    password,
    agree: true,
    ...(code ? { join: true, code } : {}),
  });
  return state(desk);
}
async function action(desk: Browser, action: string, data: object, status?: number) {
  const { revision } = await state(desk);
  const payload = { action, data, revision };
  if (status) return desk.refused(status, "action", payload);
  return desk.json("action", payload);
}
const ledger = (s: State) => store.ledger(s.station)!;
const offer = (s: State, enable = true) => ({
  action: "offer",
  id: s.station,
  account: s.me.id,
  config: store.billingConfig()?.version ?? 1,
  version: ledger(s)?.version ?? 0,
  enable,
  agree: true,
});
const order = (s: State, patients = 50, cycle: "月払い" | "年払い" = "月払い") => {
  const tier = eligibleTier(patients);
  return {
    station: s.station,
    patients,
    cycle,
    tier,
    price: charge(tier, cycle),
    buyer: "架空事業所",
    agree: true,
    terms: policy,
    due: paymentDue(dateAt()),
    version: store.billingConfig()!.version,
  };
};
const transfer = (s: State, ref: string, index = 0) => {
  const l = ledger(s),
    v = l.invoices[index];
  return { id: s.station, version: l.version, invoice: v.id, day: dateAt(), amount: v.price, ref, agree: true };
};
const conflict = (e: unknown) => e instanceof Fail && e.status === 409;
const row = { due: "2027-01-26", open: 2, sent: 3, done: 4 };
const save = async (desk: Browser, r: object = row, status?: number, mode = "add") =>
  action(desk, "batch.save", { version: (await state(desk)).revision, mode, rows: [r] }, status);
async function admitted(t: TestContext, name: string) {
  if (!store.billingConfig()) operateBilling("issuer", issuer());
  const open = await serve(t, app),
    desk = open(),
    s = await signup(desk, name);
  operateBilling("offer", offer(s));
  return { desk, s, open };
}
async function paper(desk: Browser, id: string, type = "invoice") {
  const response = await desk.send("ticket", { type, id });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("Content-Disposition")!, new RegExp("shiori-" + type + "-" + id.toLowerCase()));
  assert.match(response.headers.get("Content-Type")!, /application\/pdf/);
  assert.match(response.headers.get("Cache-Control")!, /no-store/);
  assert.equal(Buffer.from(await response.arrayBuffer()).toString("ascii", 0, 5), "%PDF-");
}
function advance(t: TestContext) {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  return async (s: State, desk: Browser, n: number) => {
    now += 86400000 * n;
    await desk.json("auth/login", { email: s.me.email, password });
  };
}

test("料金境界、残り期間、月末・うるう日、更新できる最初の日", () => {
  assert.deepEqual(
    [50, 51].flatMap((n) => [charge(eligibleTier(n), "月払い"), charge(eligibleTier(n), "年払い")]),
    [980, 9408, 5000, 48000],
  );
  const b = { settings: { tier: 1 } as State["settings"], trialEnd: "2027-01-30", paidThrough: undefined };
  assert.deepEqual(serviceDates(b, "月払い", "2027-01-24"), { start: "2027-01-31", end: "2027-02-28" });
  assert.deepEqual(serviceDates(b, "年払い", "2028-02-29"), { start: "2028-02-29", end: "2029-02-28" });
  const paid = { ...b, paidThrough: "2027-02-28" };
  assert.ok(cannotOrder(paid, 1, "2027-02-13"));
  assert.equal(cannotOrder(paid, 1, "2027-02-14"), "");
  assert.ok(cannotOrder(paid, 2, "2027-02-28"));
  assert.equal(cannotOrder(paid, 2, "2027-03-01"), "");
  assert.equal(paymentDue("2026-12-28"), "2027-01-04");
  assert.equal(funnel([]).rate, "未集計");
});

test("4列の集計CSVだけを読み、日付の重複、不正な人数、余分な項目は拒否する", () => {
  const csv = batchesCsv([row]);
  assert.ok(csv.startsWith("\ufeff"));
  const table = Papa.parse<Record<string, string>>(csv, { header: true, skipEmptyLines: true }).data;
  assert.deepEqual(readBatches(table), [row]);
  assert.equal(workload(readBatches(table)), 5);
  assert.throws(() => readBatches([...table, ...table]), /重複/);
  for (const value of ["-1", "", "１０００００", "2.5", "式", "2e1"])
    assert.throws(() => readBatches([{ ...table[0], 未依頼: value }]));
  for (const value of ["2026-02-30", "未定", "2027年1月"])
    assert.throws(() => readBatches([{ ...table[0], 作業期限: value }]));
  assert.throws(() => readBatches([{ ...table[0], 患者番号: "仮" }]), /4列/);
  assert.throws(() => readBatches(Array(401).fill(table[0])), /400/);
});

test("更新チェック表：権限、対応中の人数、同時編集、別事業所への非表示、保存した日数", async (t) => {
  const open = await serve(t, app),
    a = open(),
    b = open(),
    c = open();
  const s = await signup(a, "batch"),
    clerk = await signup(b, "staff", s.code);
  await signup(c, "apart");
  await save(b, { ...row, name: "送信不可" }, 400);
  await save(b, { ...row, open: 3 }, 409);
  await save(b, { ...row, sent: -1 }, 400);
  await save(b, { ...row, due: "2026-02-31" }, 400);
  await save(b, { ...row, done: 1.2 }, 400);
  const { revision } = await state(b);
  const data = { mode: "add", rows: [row], version: revision };
  const replies = await Promise.all([a, b].map((x) => x.send("action", { action: "batch.save", revision, data })));
  assert.deepEqual(replies.map((r) => r.status).sort(), [200, 409]);
  await action(a, "batch.save", { ...data, mode: "edit" }, 409);
  await save(a, row, 409);
  assert.deepEqual((await state(b)).batches, [row]);
  assert.deepEqual((await state(c)).batches, []);
  await save(b, { ...row, open: 0, sent: 2, done: 7 }, undefined, "edit");
  const before = await state(a),
    second = { ...row, due: "2027-01-01", open: 3, sent: 0 };
  await action(a, "batch.save", { mode: "csv", rows: [second, second], version: before.revision }, 400);
  await save(a, second, undefined, "csv");
  const now = await state(b);
  assert.deepEqual(
    now.batches.map((r) => r.due),
    [second.due, row.due],
  );
  assert.equal(workload(now.batches), 5);
  assert.equal(store.customers().find((r) => r.id === s.station)?.batchDays, 1);
  assert.equal(now.usage.patients, 0);
  await action(b, "batch.remove", { version: now.revision, due: row.due }, 403);
  store.setMember(clerk.me.id, s.station, { role: "閲覧のみ" });
  await save(b, second, 403, "edit");
  await action(a, "batch.remove", { version: now.revision, due: row.due });
  assert.deepEqual((await state(b)).batches, [second]);
});

test("請求元と担当者：設定・承認を分け、別の管理者、一般職員、デモ、別事業所に請求情報を渡さない", async (t) => {
  const open = await serve(t, app),
    op = open(),
    a = open(),
    b = open(),
    c = open(),
    demo = open();
  const s = await signup(a, "approved"),
    staff = await signup(b, "colleague", s.code),
    other = await signup(c, "other");
  await demo.json("auth/demo", {});
  const d = await state(demo);
  const config = issuer(store.billingConfig()?.version ?? 0);
  await op.refused(401, "operator", { ...config, key: "wrong-key" });
  await op.refused(400, "operator", { ...config, agree: false });
  await op.refused(400, "operator", { ...config, bank: { ...bank, number: "12" } });
  await op.refused(400, "operator", { ...config, seller: { ...seller, name: "改行\n不可" } });
  const entered = await op.json("operator", config);
  assert.equal(entered.config.version, config.version + 1);
  await op.refused(409, "operator", config);
  const offerA = { ...offer(s), key };
  await op.refused(404, "operator", { ...offer(d), key });
  await op.refused(409, "operator", { ...offerA, account: staff.me.id });
  await op.refused(409, "operator", { ...offerA, account: other.me.id });
  for (const desk of [a, b, c, demo]) await action(desk, "plan.order", order(s), 403);
  await action(a, "member.save", { id: staff.me.id, role: "事業所管理者" });
  await op.json("operator", offerA);
  await op.refused(409, "operator", offerA);
  assert.equal((await state(a)).billing!.offer?.seller.name, seller.name);
  assert.ok(!JSON.stringify(await state(a)).includes(bank.branch));
  const person = profile(store.user(s.me.id)!);
  store.update(s.me.id, { profile: { ...person, version: "旧版" } });
  await action(a, "plan.order", order(s), 409);
  await save(a, row, 409);
  await action(a, "account.consent", {});
  const view = { station: s.station, version: entered.config.version };
  await a.refused(409, "offer-view", { ...view, station: other.station });
  await a.json("offer-view", view);
  await a.json("offer-view", view);
  assert.equal(funnel([ledger(s)]).seen, 1);
  const { id } = await action(a, "plan.order", order(s));
  for (const desk of [b, c, demo]) {
    const mine = await state(desk);
    assert.equal(mine.billing, undefined);
    assert.ok(!JSON.stringify(mine).includes(bank.branch));
    await desk.refused(404, "ticket", { type: "invoice", id });
    await action(desk, "plan.order", order(s), 403);
    await action(desk, "plan.withdraw", { id, unpaid: true }, 403);
  }
  await action(b, "plan.interest", { agree: true, tier: 1, cycle: "月払い" }, 409);
  await op.json("operator", { ...offer(s, false), key });
  const stopped = await state(a);
  assert.equal(stopped.billing!.offer, undefined);
  assert.equal(stopped.billing!.invoices[0].bank.branch, bank.branch);
  await action(a, "plan.order", order(s), 409);
  await op.json("operator", { ...offer(staff), key });
  assert.equal((await state(a)).billing, undefined);
  await a.refused(404, "ticket", { type: "invoice", id });
  await action(b, "plan.withdraw", { id, unpaid: true });
  await b.refused(404, "ticket", { type: "invoice", id });
});

test("事前申込・見送り・取消は入金と数えない。料金・期限・規約・対象人数をサーバーで確認する", async (t) => {
  if (!store.billingConfig()) operateBilling("issuer", issuer());
  const open = await serve(t, app),
    desk = open(),
    s = await signup(desk, "pricing");
  await action(desk, "plan.interest", { tier: 1, cycle: "年払い", agree: true });
  assert.equal(ledger(s), undefined);
  operateBilling("offer", offer(s));
  await action(desk, "plan.decline", { reason: "自由記述" }, 400);
  await action(desk, "plan.decline", { reason: "実際の患者情報が使えない" });
  assert.equal(funnel([ledger(s)]).declined, 1);
  assert.equal((await state(desk)).interest, undefined);
  await action(desk, "plan.decline", { clear: true });
  const o = order(s, 50, "年払い");
  for (const patch of [
    { tier: 2 },
    { patients: 51 },
    { price: 1 },
    { version: o.version + 1 },
    { terms: "旧版" },
    { due: dateAt() },
    { station: "other" },
  ])
    await action(desk, "plan.order", { ...o, ...patch }, 409);
  await action(desk, "plan.order", { ...o, agree: false }, 400);
  assert.deepEqual(ledger(s).invoices, []);
  const { id } = await action(desk, "plan.order", o);
  const inv = ledger(s).invoices[0];
  assert.equal(inv.price, 9408);
  assert.equal(inv.terms, policy);
  assert.equal(billStatus(inv, dateAt()), "入金待ち");
  assert.equal((await state(desk)).settings.tier, 0);
  await action(desk, "station.leave", {}, 409);
  await action(desk, "plan.decline", { reason: "価格が合わない" }, 409);
  await action(desk, "plan.withdraw", { id, unpaid: false }, 400);
  await action(desk, "plan.withdraw", { id, unpaid: true });
  assert.throws(() => operateBilling("receive", transfer(s, "T-VOID")), conflict);
  const stats = funnel([ledger(s)]);
  assert.deepEqual(
    [stats.offered, stats.seen, stats.ordered, stats.paid, stats.pending, stats.amount],
    [1, 1, 1, 0, 0, 0],
  );
});

test("実務利用の申告は保存した事業所の管理者だけ。入金前後の申告の変更で申込時点の数字を書き換えない", async (t) => {
  const { desk, s, open } = await admitted(t, "work-confirm");
  const staff = open(),
    other = open();
  await signup(staff, "work-staff", s.code);
  const second = await signup(other, "work-two");
  const confirm = (d: Browser, station: string, used: boolean, status?: number) =>
    action(d, "batch.confirm", { station, used }, status);
  await confirm(desk, s.station, true, 409);
  await save(staff);
  await confirm(staff, s.station, true, 403);
  await confirm(desk, second.station, true, 409);
  await confirm(desk, s.station, true);
  assert.equal((await state(desk)).workConfirmed, true);
  assert.equal((await state(staff)).workConfirmed, undefined);
  await confirm(desk, s.station, false);
  assert.equal(funnel([ledger(s)]).workTotal, 0);
  await confirm(desk, s.station, true);
  await save(other);
  await confirm(other, second.station, true);
  operateBilling("offer", offer(second));
  const report = () => funnel([ledger(s), ledger(second)]);
  assert.equal(report().workTotal, 2);
  assert.equal(report().rateAfterWork, "0.0%");
  await action(desk, "plan.order", order(s));
  await confirm(desk, s.station, false);
  operateBilling("receive", transfer(s, "Q-AFTER-WORK"));
  assert.equal(report().rateAfterWork, "50.0%");
  assert.equal(report().workPaid, 1);
  await confirm(other, second.station, false);
  await action(other, "plan.order", order(second, 51, "年払い"));
  await confirm(other, second.station, true);
  operateBilling("receive", transfer(second, "Q-AFTER-PRACTICE"));
  const info = report();
  assert.deepEqual([info.usedBeforePayment, info.workPaid, info.workTotal, info.repeatUsePaid], [2, 1, 1, 0]);
  assert.deepEqual(
    info.firstPayments.map((m) => [m.amount, m.count]),
    [
      [980, 1],
      [9408, 0],
      [5000, 0],
      [48000, 1],
    ],
  );
  operateBilling("refund", transfer(s, "Q-WORK-REFUND"));
  assert.equal(report().workPaid, 0);
  assert.equal(report().rateAfterWork, "未集計");
});

test("請求書PDF、着金照合、二重計上の防止、領収書、全額返金と利用枠の復元", async (t) => {
  const { desk, s, open } = await admitted(t, "receive");
  const op = open(),
    o = order(s);
  await save(desk);
  const { revision } = await state(desk);
  const replies = await Promise.all([1, 2].map(() => desk.send("action", { action: "plan.order", data: o, revision })));
  assert.deepEqual(replies.map((r) => r.status).sort(), [200, 409]);
  await action(desk, "plan.order", o, 409);
  const before = await state(desk),
    id = before.billing!.invoices[0].id;
  assert.equal(before.billing!.invoices.length, 1);
  assert.equal(before.settings.tier, 0);
  await paper(desk, id);
  await desk.refused(404, "ticket", { type: "receipt", id });
  const payment = { ...transfer(s, "BANK-001"), key, action: "receive" };
  await op.refused(409, "operator", { ...payment, amount: 979 });
  await op.refused(400, "operator", { ...payment, day: shift(dateAt(), 1) });
  await op.refused(400, "operator", { ...payment, agree: false });
  await op.refused(400, "operator", { ...payment, day: shift(dateAt(), -1) });
  assert.equal(funnel([ledger(s)]).paid, 0);
  await op.json("operator", payment);
  await op.refused(409, "operator", payment);
  const paid = await state(desk);
  assert.equal(paid.settings.tier, 1);
  assert.equal(paid.planStart, shift(s.trialEnd, 1));
  assert.equal(paid.paidThrough, inclusiveMonthEnd(paid.planStart!, 1));
  assert.equal(paid.trialEnd, s.trialEnd);
  assert.ok(!JSON.stringify(paid).includes("BANK-001"));
  await paper(desk, id, "receipt");
  await action(desk, "plan.withdraw", { id, unpaid: true }, 409);
  await action(desk, "plan.order", o, 409);
  await save(desk, { ...row, open: 47 }, undefined, "edit");
  await save(desk, { ...row, open: 48 }, 409, "edit");
  const other = open(),
    second = await signup(other, "match");
  operateBilling("offer", offer(second));
  await action(other, "plan.order", order(second, 51, "年払い"));
  assert.throws(() => operateBilling("receive", transfer(second, "bank-001")), conflict);
  const report = () => funnel([ledger(s), ledger(second)]);
  assert.deepEqual(
    [report().paid, report().pending, report().amount, report().rate, report().rateAfterUse],
    [1, 1, 980, "50.0%", "100.0%"],
  );
  await save(other);
  operateBilling("receive", transfer(second, "BANK-002"));
  const r = report();
  assert.deepEqual([r.usedBeforePayment, r.tried, r.paid, r.standard, r.unlimited, r.amount], [1, 1, 2, 1, 1, 48980]);
  assert.equal((await state(other)).settings.tier, 2);
  await save(other, { ...row, open: 60 }, undefined, "edit");
  const back = { ...transfer(s, "REF-001"), key, action: "refund" };
  await op.refused(409, "operator", { ...back, amount: 500 });
  await op.json("operator", back);
  await op.refused(409, "operator", back);
  const returned = await state(desk);
  assert.equal(returned.settings.tier, 0);
  assert.equal(returned.paidThrough, undefined);
  assert.equal(returned.trialEnd, s.trialEnd);
  assert.equal(workload(returned.batches), 50);
  await save(desk, { ...row, open: 48 }, 409, "edit");
  await save(desk, row, undefined, "edit");
  await desk.refused(404, "ticket", { type: "receipt", id });
  assert.deepEqual([report().paid, report().amount, report().refunds, report().usedBeforePayment], [1, 48000, 980, 0]);
  assert.equal(ledger(s).matches.length, 2);
});

test("振込期限内の着金を後日記録できる。設定変更で新規受付は止まり、発行済みの請求書は変わらない", async (t) => {
  const jump = advance(t);
  const { desk, s } = await admitted(t, "due");
  const { id } = await action(desk, "plan.order", order(s));
  const previous = store.billingConfig()!;
  operateBilling("issuer", { ...issuer(previous.version), bank: { ...bank, branch: "変更支店" } });
  assert.equal((await state(desk)).billing!.offer, undefined);
  assert.equal(ledger(s).invoices[0].bank.branch, previous.bank.branch);
  await jump(s, desk, 8);
  assert.equal(billStatus(ledger(s).invoices[0], dateAt()), "期限切れ");
  await desk.refused(404, "ticket", { id, type: "invoice" });
  assert.throws(() => operateBilling("receive", transfer(s, "DUE-LATE")), conflict);
  operateBilling("receive", { ...transfer(s, "DUE-TIME"), day: shift(dateAt(), -1) });
  assert.equal((await state(desk)).settings.tier, 1);
  assert.equal(funnel([ledger(s)]).amount, 980);
});

test("期限切れの再発行、更新期間、二度目の入金、期間終了後のロック、退会後の会計履歴", async (t) => {
  const jump = advance(t);
  const { desk, s } = await admitted(t, "renew");
  await save(desk);
  await jump(s, desk, 29);
  assert.equal((await state(desk)).locked, false);
  await save(desk, { ...row, done: 5 }, undefined, "edit");
  await jump(s, desk, 1);
  assert.equal((await state(desk)).locked, true);
  await save(desk, row, 403, "edit");
  await action(desk, "plan.order", order(s));
  assert.equal((await state(desk)).locked, true);
  await jump(s, desk, 8);
  await action(desk, "plan.order", order(s));
  assert.throws(() => operateBilling("receive", { ...transfer(s, "R-OLD", 1), day: shift(dateAt(), -1) }), conflict);
  operateBilling("receive", transfer(s, "R-ONE"));
  const paid = await state(desk),
    until = paid.paidThrough!;
  assert.equal(paid.locked, false);
  assert.equal(paid.planStart, dateAt());
  assert.equal(ledger(s).invoices[0].daysAtOrder, 2);
  assert.equal(funnel([ledger(s)]).repeatUsePaid, 1);
  await jump(s, desk, days(until) - 15);
  await action(desk, "plan.order", order(s), 409);
  await jump(s, desk, 1);
  await action(desk, "plan.order", order(s, 51), 409);
  await action(desk, "plan.order", order(s, 35, "年払い"));
  operateBilling("receive", transfer(s, "R-TWO"));
  const updated = await state(desk);
  assert.equal(updated.paidThrough, inclusiveMonthEnd(shift(until, 1), 12));
  assert.equal(funnel([ledger(s)]).renewed, 1);
  assert.equal(funnel([ledger(s)]).paid, 1);
  assert.throws(() => operateBilling("refund", transfer(s, "REF-OLD", 1)), conflict);
  operateBilling("refund", transfer(s, "R-BACK"));
  assert.equal((await state(desk)).paidThrough, until);
  assert.equal(funnel([ledger(s)]).renewed, 0);
  await jump(s, desk, 15);
  assert.equal((await state(desk)).locked, true);
  assert.equal((await state(desk)).batches.length, 1);
  await save(desk, row, 403, "edit");
  await action(desk, "station.leave", {});
  store.atomic(() => store.prune(Date.now() + 31 * 86400000));
  assert.equal(store.station(s.station), undefined);
  const journal: Ledger = ledger(s);
  assert.equal(journal.account, "");
  assert.equal(journal.invoices[2].email, "");
  assert.equal(journal.invoices[1].buyer, "架空事業所");
  assert.equal(funnel([journal]).amount, 980);
  operateBilling("refund", transfer(s, "R-CLOSED", 1));
  assert.equal(funnel([ledger(s)]).amount, 0);
});
