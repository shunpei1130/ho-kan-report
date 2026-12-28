import "dotenv/config";
import express, { type Request, type Response, type NextFunction } from "express";
import { createServer } from "node:http";
import { z } from "zod";
import { registerRoutes } from "./routes";
import { serveStatic } from "./static";
import { Fail } from "./storage";

const app = express();
app.disable("x-powered-by");
app.set("etag", false);
const http = createServer(app);
app.use(express.json({ limit: "9.7mb", strict: true }));
(async () => {
  await registerRoutes(http, app);
  app.use((err: any, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(err);
    if (err instanceof Fail) return res.status(err.status).json({ message: err.message });
    if (err instanceof z.ZodError) {
      const issue = err.issues[0];
      const fields: Record<string, string> = {
        email: "メールアドレス",
        name: "氏名・名称",
        password: "パスワード（8〜128文字）",
        date: "日付",
        doctor: "医師名",
        birth: "生年月日",
        code: "参加コード",
        lead: "通知日数（0〜90日の整数）",
        body: "本文",
        station: "事業所名",
        emails: "通知先（10件まで）",
        title: "件名",
        owner: "担当者",
        from: "送付元",
      };
      const name = issue.path
        .map((k) => fields[String(k)])
        .filter(Boolean)
        .at(-1);
      return res.status(400).json({ message: (name || "入力内容") + "を確認してください。" });
    }
    if (err?.type === "entity.too.large")
      return res.status(413).json({ message: "ファイルの合計容量が大きすぎます。分けて追加してください。" });
    if (err?.type === "entity.parse.failed")
      return res.status(400).json({ message: "入力内容の形式が正しくありません。" });
    console.warn("Request did not complete:", err?.name || "error", err?.code || "");
    res
      .status(422)
      .json({ message: "処理を完了できませんでした。入力内容を確認して、もう一度お試しください。" });
  });
  if (process.env.NODE_ENV === "production") serveStatic(app);
  else {
    const { setupVite } = await import("./vite");
    await setupVite(http, app);
  }
  const port = Number(process.env.PORT || 5000);
  http.listen({ host: "0.0.0.0", port }, () => console.log("Practice preview ready on " + port));
})();
