import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { BlobPreconditionFailedError } from "@vercel/blob";
import sharp from "sharp";
import { policy, type State } from "../shared/schema";
import { paymentDue, funnel } from "../shared/billing";
import { serve } from "./browser";

process.env.VERCEL = "1";
process.env.SHIORI_MASTER_KEY = randomBytes(32).toString("hex");
process.env.BLOB_READ_WRITE_TOKEN = "test-only";
process.env.CRON_SECRET = "test-cron";
process.env.SHIORI_OPERATOR_KEY = "operator-test-only-000";
const { makeHandler, openStorage } = await import("../server/cloud");

// Behaves like the storage service: the download address marks the label of a version as weak,
// an unchanged file is not sent again, and only the current version can be replaced.
const main = "shiori/preview/v1.bin";
function service() {
  const files = new Map<string, { bytes: Buffer; id: string; at: number }>();
  const count = { sent: 0, head: 0, put: 0, originals: 0 };
  const fake = {
    count,
    conflicts: 0,
    // Runs once just before the records are written, as another writer would.
    meanwhile: undefined as (() => Promise<unknown>) | undefined,
    // Changes how the download address labels a version.
    label: (id: string) => "W/" + id,
    get row() {
      return files.get(main);
    },
    originals: () => Array.from(files.keys()).filter((path) => path !== main),
    api: {
      async get(path: string, { ifNoneMatch }: { ifNoneMatch?: string }) {
        const row = files.get(path);
        if (!row) return null;
        const blob = { etag: fake.label(row.id) };
        if (ifNoneMatch === blob.etag) return { statusCode: 304, stream: null, blob };
        if (path === main) count.sent++;
        return { statusCode: 200, stream: new Response(new Uint8Array(row.bytes)).body, blob };
      },
      async head() {
        count.head++;
        return { etag: files.get(main)!.id };
      },
      async put(path: string, data: Buffer, { ifMatch }: { ifMatch?: string }) {
        // Neither a document, the database format nor a name may be readable in a stored file.
        for (const text of ["%PDF", "SQLite format", "佐藤"]) assert.ok(!data.includes(text));
        if (path === main) {
          const other = fake.meanwhile;
          fake.meanwhile = undefined;
          await other?.();
          if (fake.conflicts > 0 || ifMatch !== fake.row?.id) {
            fake.conflicts--;
            throw new BlobPreconditionFailedError();
          }
        }
        const row = { bytes: Buffer.from(data), id: `"${randomBytes(12).toString("hex")}"`, at: Date.now() };
        files.set(path, row);
        count[path === main ? "put" : "originals"]++;
        return { etag: row.id };
      },
      // Lists two files at a time to make sure that every page is read.
      async list({ prefix, cursor = "" }: { prefix: string; cursor?: string }) {
        const paths = Array.from(files.keys())
          .filter((path) => path.startsWith(prefix) && path > cursor)
          .sort();
        return {
          blobs: paths.slice(0, 2).map((path) => ({
            pathname: path,
            url: "https://storage.example/" + path,
            uploadedAt: new Date(files.get(path)!.at),
          })),
          hasMore: paths.length > 2,
          cursor: paths[1],
        };
      },
      async del(urls: string[]) {
        for (const url of urls) files.delete(url.slice("https://storage.example/".length));
      },
    },
  };
  return fake;
}
const instance = (fake: ReturnType<typeof service>) => makeHandler(openStorage(fake.api as any));

test("クラウド版：請求書発行の再試行と2拠点での同時入金確認でも、入金・期間・監査ログは1回分だけ残る", async (t) => {
  const fake = service();
  const [one, two] = await Promise.all([serve(t, instance(fake)), serve(t, instance(fake))]);
  const desk = one(),
    opA = one(),
    opB = two(),
    key = process.env.SHIORI_OPERATOR_KEY!;
  await desk.json("auth/register", {
    station: "検証用事業所",
    name: "架空 担当",
    email: "qa-practice@example.org",
    password: "local-only-qa-test",
    agree: true,
  });
  const s: State = await desk.json("state");
  await opA.json("operator", {
    action: "issuer",
    key,
    version: 0,
    agree: true,
    seller: {
      name: "検証用事業者",
      owner: "架空 販売",
      address: "架空県テスト町",
      tel: "000-0000-0000",
      email: "cloud-qa@example.org",
    },
    bank: { bank: "試験銀行", branch: "架空支店", kind: "普通", number: "0000000", holder: "テストヨウ" },
  });
  await opB.json("operator", {
    key,
    action: "offer",
    id: s.station,
    account: s.me.id,
    version: 0,
    config: 1,
    enable: true,
    agree: true,
  });
  fake.conflicts = 2;
  const placed = await desk.json("action", {
    action: "plan.order",
    revision: s.revision,
    data: {
      station: s.station,
      patients: 10,
      tier: 1,
      cycle: "月払い",
      price: 980,
      buyer: "試験用法人",
      terms: policy,
      version: 1,
      agree: true,
      due: paymentDue(s.today),
    },
  });
  const pending = await opB.json("operator", { action: "open", key });
  assert.equal(pending.ledgers[0].invoices.length, 1);
  assert.equal(pending.ledgers[0].invoices[0].id, placed.id);
  const receive = {
    key,
    action: "receive",
    id: s.station,
    invoice: placed.id,
    day: s.today,
    amount: 980,
    ref: "CLOUD-TEST-1",
    agree: true,
    version: pending.ledgers[0].version,
  };
  // B completes while A's save is in flight. Rerunning A may not renew a second time.
  fake.meanwhile = () => opB.json("operator", receive);
  await opA.refused(409, "operator", receive);
  const saved = await opA.json("operator", { action: "open", key });
  const invoice = saved.ledgers[0].invoices[0];
  assert.deepEqual(
    [saved.ledgers[0].matches.length, funnel(saved.ledgers).amount, funnel(saved.ledgers).renewed],
    [1, 980, 0],
  );
  assert.equal((await desk.json("state")).paidThrough, invoice.paid.end);
  const { rows } = await desk.json("log", { type: "audit" });
  for (const label of ["有料申込・請求書発行", "入金確認："])
    assert.equal(rows.filter((row: { detail: string }) => row.detail.startsWith(label)).length, 1);
  for (const text of ["試験銀行", "架空支店", placed.id, receive.ref]) assert.ok(!fake.row!.bytes.includes(text));
  const receipt = await desk.send("ticket", { type: "receipt", id: placed.id });
  assert.equal(receipt.status, 200);
  assert.equal(Buffer.from(await receipt.arrayBuffer()).toString("ascii", 0, 5), "%PDF-");
});

test("クラウド版：暗号化して保存し、同時更新をやり直し、改ざんと権限のない要求を拒む", async (t) => {
  const fake = service(),
    open = await serve(t, instance(fake)),
    desk = open();
  assert.deepEqual(await desk.json("health"), { configured: true });
  assert.equal((await desk.send("cron")).status, 403);
  const cron = { Authorization: "Bearer test-cron", "X-Shiori-App": "" };
  assert.equal((await desk.send("state", undefined, { "X-Shiori-App": "" })).status, 403);

  // The hosting rewrite passes the original route as a parameter.
  const started = await desk.send("index?shioriRoute=auth%2Fdemo", {});
  assert.match(started.headers.get("Set-Cookie")!, /^shiori_session=.*HttpOnly; Secure; SameSite=Lax/);
  const s = (await desk.json("state")) as State;
  assert.equal(s.patients.length, 8);
  assert.equal(fake.count.put, 1);
  assert.equal((await desk.send("index?shioriRoute=..%2Fstate")).status, 400);

  for (const [type, id] of [
    ["original", s.orders.flatMap((o) => o.files)[0].id],
    ["letter", s.requests[0].id],
  ]) {
    const r = await desk.send("ticket", { type, id });
    assert.match(r.headers.get("Content-Disposition")!, /shiori-.*\.pdf/);
    assert.equal(Buffer.from(await r.arrayBuffer()).toString("ascii", 0, 5), "%PDF-");
  }
  const sample = await desk.json("sample", { mode: "order" });
  assert.equal((await desk.json("scan", { mode: "order", files: [sample] })).last, "若葉");
  const image = await desk.json("preview", { upload: sample, page: 1 });
  const files = [{ name: "scan.jpg", data: image.src.split(",")[1] }];
  const read = await desk.json("scan", { mode: "order", files });
  assert.equal(read.method, "日本語AI-OCR");
  assert.equal((await desk.json("state")).usage.ocr, 2);

  // A save that meets another one is repeated from the newest data.
  const { revision } = (await desk.json("state")) as State;
  const status = (value: string) => ({
    action: "patient.status",
    data: { id: s.patients[0].id, status: value },
    revision,
  });
  fake.conflicts = 2;
  const saved = await desk.json("action", status("入院中"));
  assert.equal(saved.state.patients[0].status, "入院中");
  assert.match(await desk.refused(409, "action", status("終了")), /更新されました/);

  // If it cannot be saved, nothing prepared for the reply may leave, cookies included.
  fake.conflicts = 5;
  const failed = await desk.send("auth/logout", {});
  assert.equal(failed.status, 409);
  assert.deepEqual(failed.headers.getSetCookie(), []);
  assert.equal((await desk.json("state")).patients[0].status, "入院中");

  // Two people saving at the same moment are both kept.
  const others = [open(), open(), open()];
  await Promise.all(others.map((x) => x.json("auth/demo", {})));
  const stations = await Promise.all(others.map(async (x) => ((await x.json("state")) as State).station));
  assert.equal(new Set([...stations, s.station]).size, 4);

  // Demos unused for more than a week are removed, and the file becomes smaller.
  const tidy = async () => (await desk.send("cron", undefined, cron)).json();
  assert.deepEqual(await tidy(), { ok: true, removed: 0 });
  const size = fake.row!.bytes.length;
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 8 * 86400000 });
  assert.deepEqual(await tidy(), { ok: true, removed: 4 });
  t.mock.timers.reset();
  assert.ok(fake.row!.bytes.length < size / 2);
  await desk.refused(401, "state");

  // A changed file is never opened.
  await desk.json("auth/demo", {});
  fake.row!.bytes[32] ^= 1;
  fake.row!.id = "changed";
  assert.equal((await desk.send("state")).status, 503);
  assert.equal((await desk.send("state")).status, 503);
});

test("クラウド版：変わっていないデータを読み直さず、別のサーバーが先に保存した変更を上書きしない", async (t) => {
  const fake = service(),
    [one, two] = await Promise.all([serve(t, instance(fake)), serve(t, instance(fake))]),
    desk = one(),
    twin = two();
  await desk.json("auth/demo", {});
  twin.jar.set("shiori_session", desk.jar.get("shiori_session")!);
  const act = async (from: typeof desk, action: string, data: object) =>
    from.json("action", { action, data, revision: ((await from.json("state")) as State).revision });
  const [first, second] = ((await desk.json("state")) as State).patients;

  // Reading again sends nothing, and saving needs a single request to the storage API.
  Object.assign(fake.count, { sent: 0, head: 0, put: 0 });
  for (let i = 0; i < 3; i++) await desk.json("state");
  await act(desk, "patient.status", { id: first.id, status: "入院中" });
  assert.deepEqual([fake.count.sent, fake.count.head, fake.count.put], [0, 0, 1]);
  await act(twin, "patient.status", { id: second.id, status: "終了" });
  assert.deepEqual([fake.count.head, fake.count.put], [0, 2]);
  let now: State = await desk.json("state");
  assert.deepEqual([now.patients[0].status, now.patients[1].status], ["入院中", "終了"]);

  // Another server saves between the read and the write: the later request starts over.
  const added = two();
  fake.meanwhile = () => added.json("auth/demo", {});
  await desk.json("feedback", { kind: "機能要望", subject: "件名", body: "架空の要望です。" });
  assert.equal((await added.json("state")).patients.length, 8);
  const audit = await desk.json("log", { type: "audit" });
  assert.equal(audit.rows.filter((r: any) => r.detail.startsWith("フィードバックを送信")).length, 1);

  // Many people starting on both servers at the same moment are all kept.
  const visitors = [one(), two(), one(), two()];
  await Promise.all(visitors.map((x) => x.json("auth/demo", {})));
  const opened = await Promise.all(visitors.map(async (x) => ((await x.json("state")) as State).station));
  assert.equal(new Set([...opened, now.station]).size, 5);
  now = await twin.json("state");
  assert.deepEqual([now.patients[0].status, now.patients[1].status], ["入院中", "終了"]);

  // If the two labels ever stop matching, the storage API is asked for its own.
  fake.label = (id) => "v2-" + id;
  await act(desk, "patient.status", { id: first.id, status: "介入中" });
  fake.count.head = 0;
  await act(twin, "patient.status", { id: second.id, status: "介入中" });
  assert.equal(fake.count.head, 1);
  now = await desk.json("state");
  assert.deepEqual([now.patients[0].status, now.patients[1].status], ["介入中", "介入中"]);
});

test("クラウド版：原本を記録とは別に暗号化して保存し、使われなくなったものだけを消す", async (t) => {
  const fake = service(),
    [one, two] = await Promise.all([serve(t, instance(fake)), serve(t, instance(fake))]),
    desk = one(),
    twin = two(),
    other = two();
  await desk.json("auth/demo", {});
  await other.json("auth/demo", {});
  twin.jar.set("shiori_session", desk.jar.get("shiori_session")!);
  const now = async () => (await desk.json("state")) as State,
    { id } = (await now()).orders[5],
    files = async () => (await now()).orders.find((o) => o.id === id)!.files.map((f) => f.id);
  const attach = async (list: object[], arrange?: string[]) =>
    desk.json("action", {
      action: "order.attach",
      data: { id, files: list, arrange },
      revision: (await now()).revision,
    });
  const download = async (from: typeof desk, file: string) => {
    const r = await from.send("ticket", { type: "original", id: file });
    assert.equal(r.status, 200);
    return Buffer.from(await r.arrayBuffer());
  };

  // The records stay small, and another server opens the same original.
  const paper = await desk.json("sample", { mode: "order" }),
    body = Buffer.from(paper.data, "base64"),
    size = fake.row!.bytes.length;
  await attach([paper, paper]);
  assert.equal(fake.originals().length, 2);
  assert.ok(fake.row!.bytes.length - size < 2000);
  const [first, second] = await files();
  assert.ok((await download(twin, second)).equals(body));
  assert.match((await twin.json("preview", { id: second, page: 1 })).src, /^data:image\/jpeg/);
  await other.refused(404, "ticket", { type: "original", id: second });

  // A request that has to start over does not send its original again.
  fake.count.originals = 0;
  fake.meanwhile = () => other.json("feedback", { kind: "機能要望", subject: "件名", body: "架空の要望です。" });
  await attach([paper]);
  assert.equal(fake.count.originals, 1);
  assert.equal(fake.originals().length, 3);
  const third = (await files())[2];

  // One that was taken off the instruction cannot be opened any more, and its file is deleted later.
  // An unknown file may belong to a request that is still running, so a new one is left alone.
  await attach([paper], [second, "new:0"]);
  await desk.refused(404, "ticket", { type: "original", id: first });
  const cron = { Authorization: "Bearer test-cron", "X-Shiori-App": "" };
  await desk.send("cron", undefined, cron);
  assert.equal(fake.originals().length, 4);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 2 * 3600000 });
  await desk.send("cron", undefined, cron);
  assert.equal(fake.originals().length, 2);
  assert.ok(!fake.originals().some((path) => path.endsWith(first) || path.endsWith(third)));
  assert.ok((await download(twin, second)).equals(body));

  // Originals kept apart count towards the limit.
  const data = await sharp(randomBytes(3e6), { raw: { width: 1000, height: 1000, channels: 3 } })
    .png()
    .toBuffer();
  const photo = { name: "photo.png", data: data.toString("base64") };
  for (let i = 0; i < 3; i++) await attach([photo]);
  const message = await desk.refused(507, "action", {
    action: "order.attach",
    data: { id, files: [photo] },
    revision: (await now()).revision,
  });
  assert.match(message, /合計10MBまで/);

  // Nothing is left of a demo that was removed.
  t.mock.timers.setTime(Date.now() + 9 * 86400000);
  assert.deepEqual(await (await desk.send("cron", undefined, cron)).json(), { ok: true, removed: 2 });
  assert.deepEqual(fake.originals(), []);
});
