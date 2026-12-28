import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import Database from "better-sqlite3";
import { dateAt, policy, shift, type State } from "../shared/schema";
import { serve, type Browser } from "./browser";

const temp = mkdtempSync(join(tmpdir(), "shiori-accounts-"));
process.env.SHIORI_DATA_DIR = temp;
process.env.SHIORI_OPERATOR_KEY = "test-operator-key";
after(() => rmSync(temp, { recursive: true, force: true }));
const { app, errors } = await import("../server/app");
const { registerRoutes } = await import("../server/routes");
const { store } = await import("../server/storage");
registerRoutes(app);
app.use(errors);

const password = "test-pass-1";
const signUp = (desk: Browser, name: string, email: string, more: object) =>
  desk.json("auth/register", { name, email, password, agree: true, ...more });
const state = (desk: Browser): Promise<State> => desk.json("state");
const token = (path: string) => path.replace("/invite/", "");
async function act(desk: Browser, action: string, data: object) {
  const { revision } = await state(desk);
  return desk.json("action", { action, data, revision });
}

test("事前申込は管理者のみ、課金やプラン変更を伴わず、営業メモは運営者だけに返す", async (t) => {
  const open = await serve(t, app),
    owner = open(),
    staff = open(),
    demo = open(),
    op = open();
  const email = "sales@example.org",
    key = process.env.SHIORI_OPERATOR_KEY;
  await signUp(owner, "申込 太郎", email, { station: "事前申込検証" });
  const s = await state(owner);
  await signUp(staff, "試験 職員", "sales-staff@example.org", { join: true, code: s.code });
  await demo.json("auth/demo", {});
  const action = "plan.interest",
    data = { tier: 1, cycle: "年払い", price: 1, agree: true };
  for (const member of [demo, staff])
    await member.refused(403, "action", { action, data, revision: (await state(member)).revision });
  await owner.refused(400, "action", {
    action,
    data: { ...data, agree: false },
    revision: (await state(owner)).revision,
  });
  await act(owner, action, data);
  const now = await state(owner);
  assert.equal(now.interest?.price, 9408);
  assert.equal(now.settings.tier, s.settings.tier);
  assert.equal(now.trialEnd, s.trialEnd);
  assert.equal((await state(staff)).interest, undefined);
  await owner.refused(409, "action", { action, data, revision: now.revision });
  await owner.json("auth/logout", {});
  await owner.json("auth/login", { email, password });
  const desk = async () => (await op.json("operator", { key, action: "open" })).customers;
  const rows = await desk();
  const demoId = (await state(demo)).station;
  assert.ok(!rows.some((r: any) => r.id === demoId));
  const row = rows.find((r: any) => r.id === s.station);
  assert.equal(row.logins, 1);
  assert.equal(row.interest.email, email);
  assert.equal(row.last, dateAt());
  const save = { key, action: "sales", id: s.station, version: row.version, memo: "運営者だけの記録", stage: "商談中" };
  await op.json("operator", save);
  await op.refused(409, "operator", save);
  assert.ok(!JSON.stringify(await state(owner)).includes(save.memo));
  await act(owner, action, { withdraw: true });
  const after = (await desk()).find((r: any) => r.id === s.station);
  assert.equal(after.interest, undefined);
  assert.equal(after.memo, save.memo);
  assert.equal(after.stage, "未対応");
});

test("ログインはCookieだけで保持し、アプリ以外からの要求を受け付けない", async (t) => {
  const open = await serve(t, app),
    desk = open();
  assert.deepEqual(await desk.json("bootstrap", {}), { googleId: "", authenticated: false, demo: false });
  await desk.refused(401, "state");
  const account = { name: "試験 管理者", email: "Cookie@example.org", password, station: "試験事業所" };
  await desk.refused(400, "auth/register", account);
  const r = await desk.send("auth/register", { ...account, agree: true });
  assert.equal(r.status, 200);
  assert.match(r.headers.get("Set-Cookie")!, /^shiori_session=[\da-f]{60}; .*HttpOnly; SameSite=Lax$/);
  // The practice arrives with the sign-in, and later only when a screen that needs it asks for it.
  const { state: opened, ...session } = await r.json();
  assert.deepEqual(session, { googleId: "", authenticated: true, demo: false });
  assert.deepEqual(opened, await state(desk));
  assert.deepEqual(await desk.json("bootstrap", {}), session);
  assert.deepEqual(await desk.json("bootstrap", { state: true }), { ...session, state: opened });
  assert.equal((await desk.send("state", undefined, { "X-Shiori-App": "" })).status, 403);
  assert.equal((await desk.send("state", undefined, { "Sec-Fetch-Site": "cross-site" })).status, 403);

  // Signing in again replaces the token, and a token no longer works after signing out.
  const before = desk.jar.get("shiori_session")!;
  await desk.refused(401, "auth/login", { email: account.email, password: "wrong-pass" });
  await desk.json("auth/login", { email: "cookie@example.org", password });
  assert.notEqual(desk.jar.get("shiori_session"), before);
  const copy = open();
  copy.jar.set("shiori_session", before);
  await copy.refused(401, "state");
  copy.jar.set("shiori_session", desk.jar.get("shiori_session")!);
  assert.equal((await state(copy)).me.name, account.name);
  await desk.json("auth/logout", {});
  assert.equal(desk.jar.size, 0);
  await copy.refused(401, "state");
});

test("事業所IDと招待リンクから参加し、役割と複数の事業所を切り替える", async (t) => {
  const open = await serve(t, app),
    admin = open(),
    clerk = open(),
    nurse = open();
  await signUp(admin, "管理 花子", "owner@example.org", { station: "ひなた訪問看護" });
  const s = await state(admin);
  assert.equal(s.me.role, "事業所管理者");
  assert.equal(s.trialEnd, shift(dateAt(), 29));
  await clerk.refused(400, "auth/register", {
    ...{ name: "事務 太郎", email: "clerk@example.org", password, agree: true },
    ...{ join: true, code: "WRONG" },
  });
  await signUp(clerk, "事務 太郎", "clerk@example.org", { join: true, code: s.code.toLowerCase() });
  assert.equal((await state(clerk)).me.role, "事務職員");

  const invitation = { name: "看護 次郎", email: "nurse@example.org", role: "看護師" };
  const { link: first } = await act(admin, "invite.create", invitation);
  const { invites } = await state(admin);
  assert.ok(!("key" in invites[0]));
  const { link } = await act(admin, "invite.renew", { id: invites[0].id });
  await nurse.refused(404, "auth/invite", { token: token(first) });
  assert.deepEqual(await nurse.json("auth/invite", { token: token(link) }), {
    ...{ station: "ひなた訪問看護", known: false },
    ...invitation,
  });
  await nurse.json("auth/join", { token: token(link), name: invitation.name, password, agree: true });
  assert.equal((await state(nurse)).me.role, "看護師");
  await open().refused(404, "auth/join", { token: token(link), password, agree: true });

  // An existing account joins with its own password and can then switch practices.
  const other = open();
  await signUp(other, "別の 管理者", "other@example.org", { station: "みどり訪問看護" });
  const { link: second } = await act(other, "invite.create", { email: "nurse@example.org", role: "事務職員" });
  const joined = { token: token(second), name: "", agree: true };
  await nurse.refused(401, "auth/join", { ...joined, password: "wrong-pass" });
  await nurse.json("auth/join", { ...joined, password });
  let now = await state(nurse);
  assert.deepEqual([now.settings.name, now.me.role, now.mine.length], ["みどり訪問看護", "事務職員", 2]);
  now = await nurse.json("enter", { station: s.station });
  assert.deepEqual([now.settings.name, now.me.role], ["ひなた訪問看護", "看護師"]);
  await clerk.refused(403, "enter", { station: now.mine.find((x) => x.id !== s.station)!.id });

  // Practices are listed in the order in which they were added.
  const names = ["北ひなた", "南ひなた", "東ひなた", "西ひなた"];
  for (const name of names) await act(admin, "org.add", { name });
  const { mine, org } = await state(admin);
  for (const list of [mine, org!.stations])
    assert.deepEqual(
      list.map((x) => x.name),
      ["ひなた訪問看護", ...names],
    );

  // The last administrator cannot leave while other staff remain.
  const { revision } = await state(admin);
  const stay = await admin.refused(409, "action", { action: "station.leave", data: {}, revision });
  assert.match(stay, /事業所管理者に変更/);
  await act(clerk, "station.leave", {});
  await clerk.refused(401, "state");
  assert.equal((await state(admin)).members.length, 2);
});

test("復旧コードで再設定し、同意と監査のログを管理者だけが確認できる", async (t) => {
  const open = await serve(t, app),
    desk = open(),
    email = "recover@example.org";
  await signUp(desk, "復旧 花子", email, { station: "復旧試験" });
  await desk.refused(400, "action", { action: "account.recovery", data: { current: "wrong" }, revision: 1 });
  const { code } = await act(desk, "account.recovery", { current: password });
  const other = open();
  await other.refused(400, "auth/recover", { email, password: "next-pass-1", recovery: "WRONG" });
  await other.json("auth/recover", { email, password: "next-pass-1", recovery: code.toLowerCase() });
  await desk.refused(401, "state");
  await other.refused(400, "auth/recover", { email, password: "next-pass-2", recovery: code });
  await other.refused(401, "auth/login", { email, password });
  await other.json("auth/login", { email, password: "next-pass-1" });

  const consent = await other.json("log", { type: "consent" });
  assert.deepEqual(
    consent.rows.map((r: any) => [r.kind, r.version, r.ip]),
    [
      ["プライバシーポリシー", policy, "127.0.0.1"],
      ["利用規約", policy, "127.0.0.1"],
    ],
  );
  const audit = await other.json("log", { type: "audit" });
  assert.deepEqual(
    audit.rows.map((r: any) => r.detail),
    ["ログイン", "復旧コードでパスワードを再設定", "復旧コードを発行", "事業所を登録"],
  );
  const clerk = open();
  await signUp(clerk, "事務 太郎", "viewer@example.org", { join: true, code: (await state(other)).code });
  await clerk.refused(403, "log", { type: "audit" });
  await clerk.refused(403, "ticket", { type: "backup" });
});

test("デモはブラウザごとに分かれ、初期化しても登録した事業所に影響しない", async (t) => {
  const open = await serve(t, app),
    a = open(),
    b = open();
  for (const desk of [a, b]) await desk.json("auth/demo", {});
  const [mine, theirs] = [await state(a), await state(b)];
  assert.notEqual(mine.station, theirs.station);
  assert.deepEqual([mine.demo, mine.patients.length, mine.members.length], [true, 8, 3]);
  await act(a, "patient.delete", { ids: mine.patients.slice(0, 3).map((p) => p.id) });
  await a.json("auth/logout", {});
  await a.json("auth/demo", {});
  const kept = await state(a);
  assert.equal(kept.station, mine.station);
  assert.equal(kept.patients.filter((p) => !p.deleted).length, 5);
  await act(a, "demo.reset", {});
  assert.equal((await state(a)).patients.filter((p) => !p.deleted).length, 8);
  assert.deepEqual((await state(b)).patients, theirs.patients);
  const { link } = await act(a, "invite.create", { email: "guest@example.org", role: "看護師" });
  assert.match(await b.refused(400, "auth/invite", { token: token(link) }), /デモ/);
});

test("問い合わせとフィードバックを運営者だけが確認し、お知らせを配信できる", async (t) => {
  const open = await serve(t, app),
    desk = open(),
    visitor = open();
  const { number } = await visitor.json("contact", {
    name: "相談者",
    email: "visitor@example.org",
    body: "架空の相談です。",
  });
  assert.match(number, /^[\dA-F]{9}$/);
  await visitor.refused(401, "feedback", { kind: "機能要望", subject: "件名", body: "内容" });
  await signUp(desk, "送信 花子", "feedback@example.org", { station: "送信試験" });
  await desk.json("feedback", { kind: "機能要望", subject: "件名", body: "架空の要望です。" });
  await visitor.refused(401, "operator", { key: "wrong", action: "open" });
  const key = process.env.SHIORI_OPERATOR_KEY!;
  const { contacts } = await visitor.json("operator", { key, action: "open" });
  assert.deepEqual(contacts.map((c: any) => c.name).sort(), ["相談者", "送信 花子"]);
  await visitor.json("operator", { key, action: "notice", title: "点検のお知らせ", body: "架空のお知らせです。" });
  const [notice] = (await state(desk)).notices;
  assert.equal(notice.title, "点検のお知らせ");
  await visitor.json("operator", { key, action: "remove", id: notice.id });
  assert.deepEqual((await state(desk)).notices, []);

  // Only the letter with this exact number is removed.
  for (const id of ["", "%", number.slice(0, 8), number + "%"])
    await visitor.refused(400, "operator", { key, action: "erase", id });
  const left = await visitor.json("operator", { key, action: "erase", id: number });
  assert.deepEqual(
    left.contacts.map((c: any) => c.name),
    ["送信 花子"],
  );
});

test("使われなくなったデモと、閉鎖した事業所のデータだけを期限後に削除する", async (t) => {
  const open = await serve(t, app),
    [owner, clerk, nurse, other, visitor] = [open(), open(), open(), open(), open()];
  await visitor.json("auth/demo", {});
  const demo = (await state(visitor)).station;
  await signUp(owner, "閉鎖 花子", "closing@example.org", { station: "閉鎖する事業所" });
  const { station: closed, code } = await state(owner);
  await signUp(clerk, "停止 太郎", "stopped@example.org", { join: true, code });
  await signUp(nurse, "兼務 次郎", "both@example.org", { join: true, code });
  await signUp(other, "継続 三郎", "open@example.org", { station: "続ける事業所" });
  const { station: kept } = await state(other);
  const { link } = await act(other, "invite.create", { email: "both@example.org", role: "看護師" });
  await nurse.json("auth/join", { token: token(link), name: "", password, agree: true });
  await act(other, "org.save", { name: "続ける組織" });
  await act(owner, "org.save", { name: "閉鎖する組織" });
  const { id: org } = store.org(closed);
  store.putFile(closed, "closed-file", Buffer.from("架空の原本"));
  store.putFile(kept, "kept-file", Buffer.from("架空の原本"));
  for (const m of (await state(owner)).members.filter((m) => m.email !== "closing@example.org"))
    await act(owner, "member.save", { id: m.id, enabled: false });
  await act(owner, "station.leave", {});

  // The owner's address is free at once. That of a suspended member is still in use.
  await signUp(owner, "閉鎖 花子", "closing@example.org", { station: "新しい事業所" });
  const again = { name: "停止 太郎", email: "stopped@example.org", password, agree: true, station: "太郎の事業所" };
  await clerk.refused(409, "auth/register", again);

  const after = (n: number) => store.prune(Date.now() + n * 86400000),
    exists = () => [demo, closed, kept].map((id) => !!store.station(id));
  after(7);
  assert.deepEqual(exists(), [true, true, true]);
  after(8);
  assert.deepEqual(exists(), [false, true, true]);
  assert.equal(after(30), 0);
  assert.equal(after(31), 1);
  assert.deepEqual(exists(), [false, false, true]);
  assert.equal(after(400), 0);

  // Nothing about it remains, while the other practice keeps its file and organization.
  const sql = new Database(join(temp, "practice.db"), { readonly: true });
  t.after(() => sql.close());
  const rows = (id: string) =>
    ["originals", "audit", "consents", "branches", "memberships", "users"].map(
      (table) => sql.prepare(`SELECT count(*) > 0 FROM ${table} WHERE station = ?`).pluck().get(id) as number,
    );
  assert.deepEqual(rows(closed), [0, 0, 0, 0, 0, 0]);
  assert.deepEqual(rows(kept), [1, 1, 1, 1, 1, 1]);
  assert.equal(store.org(kept).name, "続ける組織");
  assert.equal(sql.prepare("SELECT count(*) FROM organizations WHERE id = ?").pluck().get(org), 0);
  await clerk.json("auth/register", again);
  await nurse.json("auth/login", { email: "both@example.org", password });
  assert.deepEqual(
    (await state(nurse)).mine.map((x) => x.name),
    ["続ける事業所"],
  );
});
