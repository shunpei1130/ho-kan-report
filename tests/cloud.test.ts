import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { BlobPreconditionFailedError } from "@vercel/blob";
import type { State } from "../shared/schema";
import { serve } from "./browser";

process.env.VERCEL = "1";
process.env.SHIORI_MASTER_KEY = randomBytes(32).toString("hex");
process.env.BLOB_READ_WRITE_TOKEN = "test-only";
process.env.CRON_SECRET = "test-cron";
const { makeHandler, openStorage } = await import("../server/cloud");

// Behaves like the storage service: the download address marks the label of a version as weak,
// an unchanged file is not sent again, and only the current version can be replaced.
function service() {
  let row: { bytes: Buffer; id: string } | null = null;
  const count = { sent: 0, head: 0, put: 0 };
  const fake = {
    count,
    conflicts: 0,
    // Runs once just before the next write, as another writer would.
    meanwhile: undefined as (() => Promise<unknown>) | undefined,
    // Changes how the download address labels a version.
    label: (id: string) => "W/" + id,
    get row() {
      return row;
    },
    api: {
      async get(_path: string, { ifNoneMatch }: { ifNoneMatch?: string }) {
        if (!row) return null;
        const blob = { etag: fake.label(row.id) };
        if (ifNoneMatch === blob.etag) return { statusCode: 304, stream: null, blob };
        count.sent++;
        return { statusCode: 200, stream: new Response(new Uint8Array(row.bytes)).body, blob };
      },
      async head() {
        count.head++;
        return { etag: row!.id };
      },
      async put(_path: string, bytes: Buffer, { ifMatch }: { ifMatch?: string }) {
        const other = fake.meanwhile;
        fake.meanwhile = undefined;
        await other?.();
        if (fake.conflicts > 0 || ifMatch !== row?.id) {
          fake.conflicts--;
          throw new BlobPreconditionFailedError();
        }
        // Neither the database format nor a name may be readable in the stored file.
        assert.ok(!bytes.includes("SQLite format") && !bytes.includes("佐藤"));
        row = { bytes: Buffer.from(bytes), id: `"${randomBytes(12).toString("hex")}"` };
        count.put++;
        return { etag: row.id };
      },
    },
  };
  return fake;
}
const instance = (fake: ReturnType<typeof service>) => makeHandler(openStorage(fake.api as any));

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
  assert.deepEqual(fake.count, { sent: 0, head: 0, put: 1 });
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
