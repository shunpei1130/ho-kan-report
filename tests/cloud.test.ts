import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { BlobPreconditionFailedError } from "@vercel/blob";
import type { State } from "../shared/schema";
import { serve } from "./browser";

test("クラウド版：暗号化して保存し、同時更新をやり直し、改ざんと権限のない要求を拒む", async (t) => {
  process.env.VERCEL = "1";
  process.env.SHIORI_MASTER_KEY = randomBytes(32).toString("hex");
  process.env.BLOB_READ_WRITE_TOKEN = "test-only";
  process.env.CRON_SECRET = "test-cron";
  const { makeHandler } = await import("../server/cloud");
  let row: { bytes: Buffer; etag: string } | null = null,
    conflicts = 0,
    writes = 0;
  const storage = {
    async read() {
      return row && { ...row };
    },
    async write(bytes: Buffer, etag?: string) {
      if (conflicts > 0 || etag !== row?.etag) {
        conflicts--;
        throw new BlobPreconditionFailedError();
      }
      // Neither the database format nor a name may be readable in the stored file.
      assert.ok(!bytes.includes("SQLite format") && !bytes.includes("佐藤"));
      row = { bytes, etag: randomBytes(12).toString("hex") };
      writes++;
    },
  };
  const open = await serve(t, makeHandler(storage)),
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
  assert.equal(writes, 1);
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
  conflicts = 2;
  const saved = await desk.json("action", status("入院中"));
  assert.equal(saved.state.patients[0].status, "入院中");
  assert.match(await desk.refused(409, "action", status("終了")), /更新されました/);

  // If it cannot be saved, nothing prepared for the reply may leave, cookies included.
  conflicts = 5;
  const failed = await desk.send("auth/logout", {});
  assert.equal(failed.status, 409);
  assert.deepEqual(failed.headers.getSetCookie(), []);
  assert.equal((await desk.json("state")).patients[0].status, "入院中");

  // Two people saving at the same moment are both kept.
  const others = [open(), open(), open()];
  await Promise.all(others.map((x) => x.json("auth/demo", {})));
  const stations = await Promise.all(others.map(async (x) => ((await x.json("state")) as State).station));
  assert.equal(new Set([...stations, s.station]).size, 4);

  assert.deepEqual(await (await desk.send("cron", undefined, cron)).json(), { ok: true, removed: 0 });
  row!.bytes[32] ^= 1;
  assert.equal((await desk.send("state")).status, 503);
});
