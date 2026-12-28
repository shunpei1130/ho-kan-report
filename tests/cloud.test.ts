import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { test } from "node:test";
import { BlobPreconditionFailedError } from "@vercel/blob";

test("クラウド版：暗号化保存、再読込、同時更新、原本・PDF出力と日本語OCR", async (t) => {
  process.env.VERCEL = "1";
  process.env.SHIORI_MASTER_KEY = randomBytes(32).toString("hex");
  process.env.BLOB_READ_WRITE_TOKEN = "test-only";
  const { makeHandler } = await import("../server/cloud");
  let row: { bytes: Buffer; etag: string } | null = null;
  let conflict = false;
  const storage = {
    async read() {
      return row;
    },
    async write(bytes: Buffer, etag?: string) {
      if (conflict || etag !== row?.etag) throw new BlobPreconditionFailedError();
      assert.ok(!bytes.includes("SQLite format"));
      row = { bytes, etag: randomBytes(12).toString("hex") };
    },
  };
  const server = createServer(makeHandler(storage));
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  t.after(() => server.close());
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-Shiori-App": "desk",
    "X-Shiori-Tab": randomBytes(20).toString("hex"),
  };
  const send = (path: string, body?: object) =>
    fetch("http://127.0.0.1:" + addr.port + "/api/" + path, {
      method: body ? "POST" : "GET",
      headers,
      body: JSON.stringify(body),
    });
  async function json(path: string, body?: object) {
    const r = await send(path, body);
    const data = await r.json();
    assert.equal(r.status, 200, path + ": " + (data.message || ""));
    return data;
  }
  assert.equal((await send("cron")).status, 403);
  const session = await json("index?shioriRoute=auth%2Fdemo", {});
  headers["X-Shiori-Proof"] = session.proof;
  const state = await json("state");
  assert.equal(state.patients.length, 8);
  const original = state.orders.flatMap((x: any) => x.files)[0];
  for (const payload of [
    { type: "original", id: original.id },
    ...state.letters.slice(0, 2).map((x: any) => ({ type: "pdf", id: x.id })),
  ]) {
    const r = await send("ticket", payload);
    assert.equal(r.status, 200);
    assert.match(r.headers.get("content-disposition")!, /shiori-.*\.pdf/);
    assert.equal(
      Buffer.from(await r.arrayBuffer())
        .subarray(0, 5)
        .toString(),
      "%PDF-",
    );
  }
  const sample = await json("sample", { mode: "order" });
  const read = await json("scan", { mode: "order", files: [sample] });
  assert.match(read.transcript, /若葉/);
  const image = await json("preview", { upload: sample, page: 1 });
  const ocr = await json("scan", {
    mode: "order",
    files: [{ name: "scan.jpg", data: image.src.split(",")[1] }],
  });
  assert.equal(ocr.method, "日本語AI-OCR");
  assert.match(ocr.transcript, /患者|指示|氏名/);
  conflict = true;
  assert.equal((await send("auth/logout", {})).status, 409);
  assert.equal((await json("state")).patients.length, 8);
  const saved = await storage.read();
  assert.ok(saved);
  saved.bytes[32] ^= 1;
  assert.equal((await send("state")).status, 503);
});
