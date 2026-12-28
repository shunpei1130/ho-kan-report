import { del, get, head, list, put, BlobPreconditionFailedError } from "@vercel/blob";
import type { IncomingMessage, ServerResponse } from "node:http";
import { app, errors } from "./app";
import { reuse } from "./files";
import { cloud, configured, Fail, store, withSnapshot } from "./storage";
import { registerRoutes } from "./routes";

const folder = "shiori/" + (process.env.VERCEL_ENV === "production" ? "production" : "preview") + "/",
  path = folder + "v1.bin",
  originals = folder + "originals/";
const binary = { access: "private", contentType: "application/octet-stream", addRandomSuffix: false } as const;
registerRoutes(app);
app.use(errors);

type Snapshot = { bytes: Buffer; web: string; etag?: string };

// All records are stored as one encrypted file. Uncached reads always return its newest version,
// so a request needs one read, and one conditional write if it changed something.
export function openStorage(api = { del, get, head, list, put }) {
  // The version this instance saw last. Each one is encrypted with a new random value,
  // so equal bytes always mean the same version.
  let kept: Snapshot | null = null;
  const storage = {
    async read(): Promise<Snapshot | null> {
      const last = kept;
      // An unchanged file is confirmed without downloading it again.
      const r = await api.get(path, { access: "private", useCache: false, ifNoneMatch: last?.web || undefined });
      if (!r) return (kept = null);
      if (r.statusCode === 304) {
        if (!last) throw new Error("Snapshot unavailable");
        return last;
      }
      const bytes = Buffer.from(await new Response(r.stream).arrayBuffer());
      return (kept = { bytes, web: r.blob.etag, etag: kept?.bytes.equals(bytes) ? kept.etag : undefined });
    },
    // The storage API uses the version label of the download address without its "weak" mark.
    // If a write was refused, "careful" asks the API for its label instead of relying on that.
    async write(bytes: Buffer, base: Snapshot | null, careful = false) {
      let etag = base?.etag || (careful ? "" : base?.web.replace(/^W\//, ""));
      if (base && !etag) {
        // Make sure that the version it describes is still the one that was read.
        etag = (await api.head(path)).etag;
        if (!etag || !(await storage.read())?.bytes.equals(base.bytes)) throw new BlobPreconditionFailedError();
      }
      const saved = await api.put(path, bytes, {
        ...binary,
        ...(etag ? { allowOverwrite: true, ifMatch: etag } : { allowOverwrite: false }),
      });
      kept = { bytes, web: "", etag: saved.etag };
    },
    // After any failure the next read starts from a complete copy.
    forget() {
      kept = null;
    },
    // Originals never change, so each one is an encrypted file of its own.
    async open(id: string) {
      const r = await api.get(originals + id, { access: "private", useCache: false });
      return r?.stream ? Buffer.from(await new Response(r.stream).arrayBuffer()) : null;
    },
    async keep(id: string, bytes: Buffer) {
      await api.put(originals + id, bytes, { ...binary, allowOverwrite: true });
    },
    // Deletes the originals that the records no longer mention. A new one may have been stored
    // before its record, so it is left alone for an hour.
    async sweep(known: Set<string>, now = Date.now()) {
      for (let cursor: string | undefined, more = true; more;) {
        const page = await api.list({ prefix: originals, cursor });
        const unused = page.blobs.filter(
          (b) => !known.has(b.pathname.slice(originals.length)) && now - b.uploadedAt.getTime() > 3600000,
        );
        if (unused.length) await api.del(unused.map((b) => b.url));
        ({ cursor, hasMore: more } = page);
      }
    },
  };
  return storage;
}

// Runs once a day. Removes unused demos and closed practices, and returns their space.
function tidy() {
  const removed = store.prune();
  store.renew();
  store.compact(removed > 0);
  return { removed, used: store.fileIds() };
}
async function readBody(req: IncomingMessage) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 9.7e6) throw new Fail("ファイルの合計容量が大きすぎます。分けて追加してください。", 413);
    chunks.push(Buffer.from(chunk));
  }
  const text = Buffer.concat(chunks).toString("utf8") || "{}";
  try {
    const value = JSON.parse(text);
    if (value && typeof value === "object") return text;
  } catch {
    // Reported below together with bodies that are not an object.
  }
  throw new Fail("入力内容の形式が正しくありません。");
}
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

export function makeHandler(storage = openStorage()) {
  return async (req: IncomingMessage, res: ServerResponse) => {
    const end = res.end.bind(res);
    // Nothing prepared by an attempt that was not saved may reach the browser, cookies included.
    const clear = (status = 200) => {
      res.end = end;
      for (const name of res.getHeaderNames()) res.removeHeader(name);
      res.statusCode = status;
      res.setHeader("Cache-Control", "private, no-store");
    };
    const reply = (status: number, value: object) => {
      clear(status);
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      end(JSON.stringify(value));
    };
    const fail = (status: number, message: string) => reply(status, { message });
    const url = new URL(req.url || "/", "https://localhost");
    if (url.pathname === "/api/index" && url.searchParams.has("shioriRoute")) {
      const route = url.searchParams.get("shioriRoute")!;
      if (!/^[a-zA-Z0-9/-]+$/.test(route)) return fail(400, "操作を確認してください。");
      url.pathname = "/api/" + route;
    }
    if (url.pathname === "/api/health")
      return reply(cloud && configured ? 200 : 503, { configured: cloud && configured });
    if (!cloud || !configured) return fail(503, "保存先の設定が完了していません。");
    const cron = url.pathname === "/api/cron";
    if (cron) {
      if (
        req.method !== "GET" ||
        !process.env.CRON_SECRET ||
        req.headers.authorization !== "Bearer " + process.env.CRON_SECRET
      )
        return fail(403, "認証が必要です。");
    } else if (req.headers["x-shiori-app"] !== "desk") return fail(403, "アプリ内から操作してください。");
    try {
      const body = cron ? "{}" : await readBody(req);
      // Two requests can start from the same snapshot. The later one is not saved, so run it again
      // from the newest data. The record book's own revision still stops conflicting edits.
      const sent = new Set<string>();
      await reuse.run(new Map(), async () => {
        for (let attempt = 1; ; attempt++) {
          clear();
          try {
            const before = await storage.read();
            let used: Set<string> | undefined;
            const response = await withSnapshot(
              before?.bytes ?? null,
              storage.open,
              async () => {
                if (!cron) return perform(req, res, url.pathname, body);
                const done = tidy();
                used = done.used;
                return Buffer.from(JSON.stringify({ ok: true, removed: done.removed }));
              },
              async (data, added) => {
                if (res.statusCode >= 400) return;
                // Originals come first, so that no record ever points to a missing one.
                const waiting = Array.from(added).filter(([id]) => !sent.has(id));
                await Promise.all(waiting.map(([id, bytes]) => storage.keep(id, bytes)));
                for (const [id] of waiting) sent.add(id);
                await storage.write(data, before, attempt > 1);
              },
            );
            if (before && used) await storage.sweep(used);
            res.end = end;
            if (cron) res.setHeader("Content-Type", "application/json");
            end(response);
            return;
          } catch (error) {
            storage.forget();
            if (!(error instanceof BlobPreconditionFailedError) || attempt === 5) throw error;
            await pause(60 * attempt + Math.random() * 120);
          }
        }
      });
    } catch (e) {
      if (e instanceof BlobPreconditionFailedError)
        return fail(409, "アクセスが集中しています。少し時間をおいてもう一度お試しください。");
      if (e instanceof Fail) return fail(e.status, e.message);
      console.error("Storage request failed:", (e as Error)?.name || "error");
      return fail(503, "保存先に接続できません。時間をおいてもう一度お試しください。");
    }
  };
}
// All API routes are non-streaming. Hold the response until the change has been stored.
function perform(req: IncomingMessage, res: ServerResponse, path: string, body: string) {
  return new Promise<Buffer>((resolve, reject) => {
    Object.assign(req, { url: path, originalUrl: path, baseUrl: "", params: undefined, body: JSON.parse(body) });
    res.end = ((chunk?: any) => {
      const bytes = Buffer.from(chunk ?? "");
      if (bytes.length > 4400000) reject(new Fail("出力が大きすぎます。件数を減らしてください。", 413));
      else resolve(bytes);
      return res;
    }) as ServerResponse["end"];
    app(req, res);
  });
}
export default makeHandler();
