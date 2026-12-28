import express, { type Request, type Response, type NextFunction } from "express";
import { z } from "zod";
import { Fail } from "./storage";

export const app = express();
app.disable("x-powered-by");
app.set("etag", false);
const parse = express.json({ limit: "9.7mb", strict: true });
// The hosted version reads the body beforehand so that a request can be repeated safely.
app.use((req, res, next) => (req.body === undefined ? parse(req, res, next) : next()));
const fields: Record<string, string> = {
  email: "メールアドレス",
  name: "氏名・名称",
  password: "パスワード",
  birth: "生年月日",
  code: "事業所ID",
  body: "内容",
  subject: "件名",
  station: "事業所名",
  title: "件名",
};
export const errors = (err: any, _req: Request, res: Response, next: NextFunction) => {
  if (res.headersSent) return next(err);
  if (err instanceof Fail) return res.status(err.status).json({ message: err.message });
  if (err instanceof z.ZodError) {
    const issue = err.issues[0];
    // Messages written for the screen are Japanese. Anything else is a library default.
    const name = issue.path
      .map((k) => fields[String(k)])
      .filter(Boolean)
      .at(-1);
    const message = /[ぁ-ん]/.test(issue.message) ? issue.message : (name || "入力内容") + "を確認してください。";
    return res.status(400).json({ message });
  }
  if (err?.type === "entity.too.large")
    return res.status(413).json({ message: "ファイルの合計容量が大きすぎます。分けて追加してください。" });
  if (err?.type === "entity.parse.failed")
    return res.status(400).json({ message: "入力内容の形式が正しくありません。" });
  console.warn("Request did not complete:", err?.name || "error", err?.code || "");
  res.status(422).json({ message: "処理を完了できませんでした。入力内容を確認して、もう一度お試しください。" });
};
