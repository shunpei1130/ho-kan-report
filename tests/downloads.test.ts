import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { unzipSync, strFromU8 } from "fflate";
import type { State } from "../shared/schema";
import { serve } from "./browser";

test("依頼文、原本、CSV、バックアップ、ログを、内容に合う名前と形式で出力する", async (t) => {
  const temp = mkdtempSync(join(tmpdir(), "shiori-downloads-"));
  process.env.SHIORI_DATA_DIR = temp;
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const { app, errors } = await import("../server/app");
  const { registerRoutes } = await import("../server/routes");
  registerRoutes(app);
  app.use(errors);
  const open = await serve(t, app),
    desk = open();
  await desk.json("auth/demo", {});
  const s = (await desk.json("state")) as State;
  async function save(payload: object, naming: RegExp, mime: string) {
    const r = await desk.send("ticket", payload);
    assert.equal(r.status, 200, JSON.stringify(payload));
    const [, name] = r.headers.get("Content-Disposition")!.match(/^attachment; filename="(.+)"$/)!;
    assert.match(name, naming);
    assert.equal(r.headers.get("Content-Type")!.split(";")[0], mime);
    assert.match(r.headers.get("Cache-Control")!, /no-store/);
    const bytes = Buffer.from(await r.arrayBuffer());
    assert.ok(bytes.length);
    return bytes;
  }
  const day = "\\d{4}-\\d\\d-\\d\\d";
  const csv = async (payload: object, name: string) =>
    (await save(payload, RegExp(`^shiori-${name}\\.csv$`), "text/csv")).toString();

  for (const r of s.requests.slice(0, 2)) {
    const pdf = await save(
      { type: "letter", id: r.id },
      RegExp(`^shiori-letter-${day}-[a-f0-9]{8}\\.pdf$`),
      "application/pdf",
    );
    assert.equal(pdf.toString("ascii", 0, 5), "%PDF-");
  }
  const paper = async (id: string) =>
    save({ type: "original", id }, /^shiori-original-[a-f0-9]{8}\.pdf$/, "application/pdf");
  const drawn = await paper(s.orders.flatMap((o) => o.files)[0].id);
  assert.equal(drawn.toString("ascii", 0, 5), "%PDF-");
  // An uploaded original comes back exactly as it was.
  const { id } = s.orders[5],
    files = [{ name: "a.pdf", data: drawn.toString("base64") }];
  const { state } = await desk.json("action", { action: "order.attach", data: { id, files }, revision: s.revision });
  const original = (state as State).orders.find((o) => o.id === id)!.files[0];
  assert.ok((await paper(original.id)).equals(drawn));
  assert.equal(original.size, drawn.length);

  const [first, second] = s.patients;
  const chosen = await csv({ type: "patients", ids: [first.id] }, "patients-" + day);
  assert.ok(chosen.startsWith("\ufeff"));
  assert.ok(chosen.includes(first.last) && !chosen.includes(second.last));
  assert.equal((await csv({ type: "orders" }, "instructions-" + day)).trim().split("\r\n").length, s.orders.length + 1);
  assert.match(await csv({ type: "templates" }, "templates-" + day), /標準テンプレート/);
  for (const kind of ["patients", "orders", "templates"])
    assert.match(await csv({ type: "sample", kind }, kind + "-sample"), /若葉|サンプル/);

  const zip = unzipSync(await save({ type: "csv" }, RegExp(`^shiori-csv-${day}\\.zip$`), "application/zip"));
  assert.deepEqual(
    Object.keys(zip).map((name) => name.replace(/-\d{4}.*/, "")),
    ["shiori-patients", "shiori-instructions"],
  );
  assert.ok(strFromU8(Object.values(zip)[0]).includes(second.last));
  const backup = JSON.parse(
    (await save({ type: "backup" }, RegExp(`^shiori-backup-${day}\\.json$`), "application/json")).toString(),
  );
  assert.equal(backup.requests.length, s.requests.length);
  assert.ok(!JSON.stringify(backup).includes(s.code));

  // Every download of the practice's own data is recorded: two letters, two originals, three CSV files, and
  // the two backups, which also appear in their own history. The blank samples are not.
  const after = (await desk.json("state")) as State;
  assert.deepEqual(
    after.backups.map((b) => b.kind),
    ["JSONバックアップ", "CSVエクスポート"],
  );
  const log = await csv({ type: "audit", query: { action: "出力" } }, "audit-log-" + day);
  assert.equal(log.trim().split("\r\n").length, 1 + 9);
  assert.match(await csv({ type: "consent" }, "consent-log-" + day), /バージョン/);

  // Another browser cannot reach these files.
  const other = open();
  await other.refused(401, "ticket", { type: "backup" });
  await other.json("auth/demo", {});
  await other.refused(404, "ticket", { type: "original", id: original.id });
  await other.refused(404, "ticket", { type: "letter", id: s.requests[0].id });
});
