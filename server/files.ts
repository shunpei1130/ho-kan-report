import { spawn } from "node:child_process";
import { mkdirSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { extname, join } from "node:path";
import { z } from "zod";
import {
  dateAt,
  fileInput,
  jp,
  kinds,
  maxEnd,
  shift,
  type Letter,
  type Order,
  type Original,
  type Patient,
  type PatientInput,
  type Attachment,
} from "@shared/schema";
import { cloud, Fail, requireIt, uid } from "./storage";
import { parsePages } from "./language";

const ocr = join(process.cwd(), ".private/ocr");
if (!cloud) mkdirSync(ocr, { recursive: true, mode: 0o700 });
if (!cloud && !existsSync(join(ocr, "jpn.traineddata"))) {
  const data = gunzipSync(
    readFileSync(
      join(process.cwd(), "node_modules/@tesseract.js-data/jpn/4.0.0_best_int/jpn.traineddata.gz"),
    ),
  );
  writeFileSync(join(ocr, "jpn.traineddata"), data, { mode: 0o600 });
}
let workers = 0;
const queue: Array<() => void> = [];
async function task<T = any>(msg: any): Promise<T> {
  if (workers >= 3)
    await new Promise<void>((ready, reject) => {
      if (queue.length > 15)
        reject(new Fail("ファイルの処理が混み合っています。しばらくしてからもう一度お試しください。", 429));
      else queue.push(ready);
    });
  workers++;
  try {
    if (cloud) return (await (await import("./documents")).processDocument(msg)) as T;
    return await new Promise((resolve, reject) => {
      const p = spawn("python", ["server/papers.py"], {
        env: {
          PATH: process.env.PATH,
          LANG: "C.UTF-8",
          PYTHONDONTWRITEBYTECODE: "1",
          OMP_THREAD_LIMIT: "1",
          OPENBLAS_NUM_THREADS: "1",
          HOME: process.env.HOME,
          TZ: "Asia/Tokyo",
        },
        stdio: ["pipe", "pipe", "pipe"],
        timeout: msg.op === "scan" ? 145000 : 40000,
      });
      const chunks: Buffer[] = [];
      let size = 0;
      p.stdout.on("data", (buf: Buffer) => {
        size += buf.length;
        if (size > 11e6) p.kill();
        else chunks.push(buf);
      });
      p.stderr.resume();
      p.stdin.on("error", () => {});
      p.on("error", () => reject(new Fail("文書処理を開始できませんでした。", 422)));
      p.on("close", () => {
        try {
          const r = JSON.parse(Buffer.concat(chunks).toString());
          if (r.error) reject(new Fail(r.error, 422));
          else resolve(r);
        } catch {
          reject(new Fail("書類を処理できませんでした。枚数やファイル形式を確認してください。", 422));
        }
      });
      p.stdin.end(JSON.stringify(msg));
    });
  } finally {
    workers--;
    queue.shift()?.();
  }
}
export type Binary = { meta: Original; body: Buffer };
const validatedFiles = (data: unknown) => {
  const files = z.array(fileInput).max(8).parse(data);
  if (cloud)
    requireIt(files.reduce((n, f) => n + f.data.length, 0) <= 4194304, "ファイルは合計3MBまでです。");
  requireIt(files.reduce((n, f) => n + f.data.length, 0) <= 9.1e6, "ファイルは合計6.5MBまでです。");
  for (const f of files)
    requireIt(f.data.length >= 20 && /^[A-Za-z0-9+/]+=*$/.test(f.data), "ファイルの形式が正しくありません。");
  return files;
};
export async function inspect(data: unknown): Promise<Binary[]> {
  const files = validatedFiles(data);
  if (!files.length) return [];
  const r = await task({ op: "check", data: files.map((f) => f.data) });
  return files.map((f, i) => {
    const body = Buffer.from(f.data, "base64");
    const { type, pages } = r.checks[i];
    const suffix = type === "application/pdf" ? "pdf" : type === "image/jpeg" ? "jpg" : type.slice(6);
    const name =
      (f.name
        .replace(/[\\/:*?"<>|\x00-\x1f]/g, "")
        .replace(/\.[A-Za-z0-9]{1,8}$/, "")
        .trim()
        .slice(0, 90) || "原本") +
      "." +
      suffix;
    return { meta: { name, id: uid(), size: body.length, pages, type }, body };
  });
}
export async function scanUploads(data: unknown, mode: string) {
  const files = validatedFiles(data);
  requireIt(files.length, "書類を選んでください。");
  const result = await task({ op: "scan", data: files.map((f) => f.data) });
  return parsePages(result.pages, mode);
}
export async function preview(data: string, page: number, thumb: boolean) {
  return task({ op: "preview", data, page, thumb });
}
export function renderLetter(l: Letter): Promise<{ data: string }> {
  return task({
    op: "render",
    body: {
      ...l,
      kind: "letter",
      label: kinds[l.kind],
      dateJP: jp(l.date),
      birthJP: jp(l.birth),
      startJP: jp(l.start),
      endJP: jp(l.end),
    },
  });
}
export function orderSheet(p: PatientInput, o: Order, kind = "sample"): Promise<{ data: string }> {
  return task({
    op: "render",
    body: {
      kind,
      name: p.name,
      kana: p.kana,
      sex: p.sex,
      birth: jp(p.birth),
      address: p.address,
      disease: p.disease,
      doctor: o.doctor,
      clinic: o.clinic,
      issued: jp(o.issued),
      start: jp(o.start),
      end: jp(o.end),
      label: kinds[o.kind],
      form: o.form,
      raw: o.raw,
    },
  });
}
export async function sample(mode: string) {
  const patient = {
    name: "若葉 つばさ",
    kana: "ワカバ ツバサ",
    birth: "1952-09-12",
    address: "みどり県若葉市一丁目1番",
    sex: "女性",
    disease: "高血圧症",
  } as PatientInput;
  const start = dateAt();
  const order = {
    kind: 0,
    form: "別紙様式16",
    clinic: "若葉サンプル医院",
    doctor: "青空 まこと",
    issued: start,
    start,
    end: maxEnd(0, start),
    raw: "訪問時に体調と日々の記録を確認する。\n服薬状況を記録する。\n体調の変化がある場合には主治医へ連絡する。",
  } as Order;
  const r = await orderSheet(patient, order, mode === "patient" ? "patient" : "sample");
  return { name: mode === "patient" ? "架空の医療証.pdf" : "架空の訪問看護指示書.pdf", data: r.data };
}
