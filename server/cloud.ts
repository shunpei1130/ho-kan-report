import { get, head, put, BlobPreconditionFailedError, BlobNotFoundError } from "@vercel/blob";
import type { IncomingMessage, ServerResponse } from "node:http";
import { app, errors } from "./app";
import { cloud, configured, Fail, withSnapshot } from "./storage";
import { registerRoutes } from "./routes";
import { scheduled } from "./mail";

const path = "shiori/" + (process.env.VERCEL_ENV === "production" ? "production" : "preview") + "/v1.bin";
const ready = registerRoutes(null, app).then(() => app.use(errors));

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

export function makeHandler(storage = blobStorage) {
  return async (req: IncomingMessage, res: ServerResponse) => {
    const end = res.end.bind(res);
    const fail = (status: number, message: string) => {
      for (const key of ["Content-Length", "Content-Disposition", "Content-Encoding", "ETag"])
        res.removeHeader(key);
      res.statusCode = status;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      end(JSON.stringify({ message }));
    };
    res.setHeader("Cache-Control", "private, no-store");
    const url = new URL(req.url || "/", "https://localhost");
    if (url.pathname === "/api/index" && url.searchParams.has("shioriRoute")) {
      const route = url.searchParams.get("shioriRoute")!;
      if (!/^[a-zA-Z0-9/-]+$/.test(route)) return fail(400, "操作を確認してください。");
      req.url = url.pathname = "/api/" + route;
    }
    if (url.pathname === "/api/health") {
      res.setHeader("Content-Type", "application/json");
      res.statusCode = cloud && configured ? 200 : 503;
      end(JSON.stringify({ configured: cloud && configured }));
      return;
    }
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
      await ready;
      const before = await storage.read();
      // All API routes are non-streaming. Only acknowledge after a conditional write.
      const response = await withSnapshot(
        before?.bytes ?? null,
        async () => {
          if (cron) {
            await scheduled();
            return Buffer.from('{"ok":true}');
          }
          return await new Promise<Buffer>((resolve, reject) => {
            res.end = ((chunk?: any) => {
              const bytes = Buffer.from(chunk ?? "");
              if (bytes.length > 4400000)
                reject(new Fail("出力が大きすぎます。件数を減らしてください。", 413));
              else resolve(bytes);
              return res;
            }) as ServerResponse["end"];
            app(req, res);
          });
        },
        async (data) => {
          if (res.statusCode < 400) await storage.write(data, before?.etag);
        },
      );
      res.end = end;
      if (cron) res.setHeader("Content-Type", "application/json");
      end(response);
    } catch (e) {
      res.end = end;
      if (e instanceof BlobPreconditionFailedError)
        return fail(409, "別の更新がありました。再読み込みしてください。");
      if (e instanceof Fail) return fail(e.status, e.message);
      return fail(503, "保存先に接続できません。時間をおいてもう一度お試しください。");
    }
  };
}
export default makeHandler();
