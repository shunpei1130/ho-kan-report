import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import express from "express";
import type { Start, State } from "../shared/schema";

test("実際の出力経路で連絡書、FAX、原本、CSV、控えの拡張子と内容が一致する", async (t) => {
  const temp = mkdtempSync(join(tmpdir(), "shiori-downloads-"));
  process.env.SHIORI_DATA_DIR = temp;
  process.env.SHIORI_ENABLE_MAIL = "0";
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const { registerRoutes } = await import("../server/routes");
  const app = express();
  app.use(express.json());
  const http = createServer(app);
  await registerRoutes(http, app);
  await new Promise<void>((ok, fail) => {
    http.once("error", fail);
    http.listen(0, "127.0.0.1", () => ok());
  });
  t.after(() => new Promise<void>((ok) => http.close(() => ok())));
  const address = http.address();
  assert.ok(address && typeof address !== "string");
  const host = "http://127.0.0.1:" + address.port;
  const headers: Record<string, string> = {
    "X-Shiori-App": "desk",
    "X-Visitor-Id": "synthetic-preview",
    "Content-Type": "application/json",
  };
  const call = async (path: string, body?: object) => {
    const r = await fetch(host + "/api/" + path, {
      headers,
      method: body ? "POST" : "GET",
      body: body ? JSON.stringify(body) : undefined,
    });
    assert.equal(r.status, 200, path);
    return r.json();
  };
  const session = (await call("auth/demo", {})) as Start;
  assert.ok(session.proof);
  headers["X-Shiori-Proof"] = session.proof;
  const s = (await call("state")) as State;
  const original = s.orders.flatMap((o) => o.files)[0];
  const exportFile = async (payload: object, naming: RegExp, mime: string) => {
    const { path, filename } = await call("ticket", payload);
    assert.match(filename, naming);
    assert.match(path, /^\/api\/file\/[0-9a-f]+$/);
    const res = await fetch(host + path, { headers: { "X-Visitor-Id": headers["X-Visitor-Id"] } });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("Content-Disposition"), 'attachment; filename="' + filename + '"');
    assert.equal(res.headers.get("Content-Type")?.split(";")[0], mime);
    const bytes = Buffer.from(await res.arrayBuffer());
    assert.ok(bytes.length);
    assert.equal(Number(res.headers.get("Content-Length")), bytes.length);
    return bytes;
  };
  for (const style of ["連絡書", "FAX送付状"]) {
    const record = s.letters.find((x) => x.style === style)!;
    const bytes = await exportFile(
      { type: "pdf", id: record.id },
      style === "連絡書"
        ? /^shiori-letter-\d{4}-\d\d-\d\d-[a-f0-9]{8}\.pdf$/
        : /^shiori-fax-\d{4}-\d\d-\d\d-[a-f0-9]{8}\.pdf$/,
      "application/pdf",
    );
    assert.equal(bytes.toString("ascii", 0, 5), "%PDF-");
  }
  const source = await exportFile(
    { type: "original", id: original.id },
    /^shiori-original-[a-f0-9]{8}\.pdf$/,
    "application/pdf",
  );
  assert.equal(source.length, original.size);
  assert.equal(source.toString("ascii", 0, 5), "%PDF-");
  const people = await exportFile(
    { type: "patients", ids: [s.patients[0].id] },
    /^shiori-patients-\d{4}-\d\d-\d\d\.csv$/,
    "text/csv",
  );
  assert.ok(people.toString().includes(s.patients[0].name));
  assert.ok(!people.toString().includes(s.patients[1].name));
  const sample = await exportFile({ type: "sampleCSV" }, /^shiori-patients-sample\.csv$/, "text/csv");
  assert.ok(sample.toString().includes("若葉"));
  await exportFile({ type: "logs" }, /^shiori-activity-\d{4}-\d\d-\d\d\.csv$/, "text/csv");
  const records = await exportFile(
    { type: "backup" },
    /^shiori-records-\d{4}-\d\d-\d\d\.json$/,
    "application/json",
  );
  assert.equal(JSON.parse(records.toString()).letters.length, s.letters.length);
});
