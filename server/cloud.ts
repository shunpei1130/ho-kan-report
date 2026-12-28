import { get, head, put, BlobPreconditionFailedError, BlobNotFoundError } from "@vercel/blob";
import type { IncomingMessage, ServerResponse } from "node:http";
import { app, errors } from "./app";
import { reuse } from "./files";
import { cloud, configured, Fail, store, withSnapshot } from "./storage";
import { registerRoutes } from "./routes";

const path = "shiori/" + (process.env.VERCEL_ENV === "production" ? "production" : "preview") + "/v1.bin";
registerRoutes(app);
app.use(errors);

export const blobStorage = {
  async read() {
    // Use the storage API's opaque ETag for writes, not the HTTP representation
    // returned by the download endpoint. Bracket the uncached read for consistency.
    const before = await head(path).catch((error) => {
      if (error instanceof BlobNotFoundError) return null;
      throw error;
    });
    if (!before) return null;
    const result = await get(path, { access: "private", useCache: false });
    if (!result) throw new BlobPreconditionFailedError();
    if (result.statusCode !== 200 || !result.blob.etag) throw new Error("Snapshot unavailable");
    const bytes = Buffer.from(await new Response(result.stream).arrayBuffer());
    if (!before.etag || (await head(path)).etag !== before.etag) throw new BlobPreconditionFailedError();
    return { bytes, etag: before.etag };
  },
  async write(bytes: Buffer, etag?: string) {
    await put(path, bytes, {
      access: "private",
      contentType: "application/octet-stream",
      addRandomSuffix: false,
      ...(etag ? { allowOverwrite: true, ifMatch: etag } : { allowOverwrite: false }),
    });
  },
};

// Tidy up unused demos once a day, and return their space to the storage limit.
function tidy() {
  const removed = store.prune();
  store.compact();
  return Buffer.from(JSON.stringify({ ok: true, removed }));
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

export function makeHandler(storage = blobStorage) {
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
      await reuse.run(new Map(), async () => {
        for (let attempt = 1; ; attempt++) {
          clear();
          try {
            const before = await storage.read();
            const response = await withSnapshot(
              before?.bytes ?? null,
              async () => (cron ? tidy() : await perform(req, res, url.pathname, body)),
              async (data) => {
                if (res.statusCode < 400) await storage.write(data, before?.etag);
              },
            );
            res.end = end;
            if (cron) res.setHeader("Content-Type", "application/json");
            end(response);
            return;
          } catch (error) {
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
