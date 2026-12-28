import type { Express, Request, Response } from "express";
import { z } from "zod";
import type { Server } from "node:http";
import { OAuth2Client } from "google-auth-library";
import {
  activeOrders,
  blankPatient,
  clean,
  dateAt,
  policy,
  stamp,
  type Book,
  type PatientInput,
  type Role,
  type Start,
} from "@shared/schema";
import {
  store,
  cloud,
  securePassword,
  verifyPassword,
  lookup,
  uid,
  profile,
  book,
  log,
  Fail,
  requireIt,
  type Account,
  type Person,
} from "./storage";
import { newBook, seed, demoProfile, demoColleagues } from "./demo";
import { renderLetter, sample, scanUploads, preview } from "./files";
import { summarize } from "./language";
import { mailReady, startScheduler } from "./mail";
import { command } from "./actions";
import { selectPlan } from "./plans";
import { historyOnly } from "@shared/schema";

const googleId = process.env.SHIORI_GOOGLE_CLIENT_ID || "";
const googleClient = googleId ? new OAuth2Client(googleId) : null;
const emailSchema = z.string().trim().toLowerCase().email().max(180);
const passwordSchema = z.string().min(8).max(128);
const idSchema = z.string().min(1).max(90);
const visits = new Map<string, { expiry: number; n: number }>();
function visitor(req: Request) {
  const proxy = !cloud && req.get("x-visitor-id")?.trim();
  if (proxy) return lookup("visitor:" + proxy);
  const local = req.get("x-shiori-tab") || "";
  requireIt(/^[\da-f]{40}$/.test(local), "ブラウザを再読み込みしてください。", 401);
  return lookup("tab:" + local);
}
function limited(k: string, n: number, window = 60000) {
  const t = Date.now();
  if (cloud && visits.size > 500) for (const [key, v] of visits) if (v.expiry < t) visits.delete(key);
  const prev = visits.get(k);
  if (!prev || prev.expiry < t) visits.set(k, { n: 1, expiry: t + window });
  else requireIt(++prev.n <= n, "操作が続いています。少し時間をおいてからお試しください。", 429);
}
function current(req: Request) {
  const ses = store.session(visitor(req), req.get("x-shiori-proof") || "");
  requireIt(ses, "ログインの有効期限が切れました。もう一度ログインしてください。", 401);
  return ses.a;
}
const publicSession = (v: string): Start => {
  const session = store.session(v);
  return {
    googleId,
    authenticated: !!session,
    proof: session?.proof,
    demo: session ? !!store.station(session.a.station)?.demoOwner : false,
  };
};
async function identity(input: any) {
  if (input.google) {
    requireIt(googleClient, "Googleログインは設定されていません。メールアドレスで登録できます。", 422);
    const ticket = await googleClient
      .verifyIdToken({ idToken: z.string().max(6000).parse(input.google), audience: googleId })
      .catch(() => {
        throw new Fail("Googleの認証を確認できません。", 401);
      });
    const p = ticket.getPayload();
    requireIt(p?.email && p.email_verified && p.sub, "確認済みのGoogleアカウントを選択してください。", 401);
    return { email: emailSchema.parse(p.email), google: p.sub, name: p.name || "", password: "" };
  }
  return {
    email: emailSchema.parse(input.email),
    google: "",
    name: "",
    password: passwordSchema.parse(input.password),
  };
}
async function handleAuth(action: string, input: any, v: string) {
  if (action === "logout") {
    store.logout(v);
    return publicSession(v);
  }
  limited("auth:" + v, 25);
  if (action === "demo") {
    if (!store.demo(v)) {
      const { b, files } = await seed();
      store.atomic(() => {
        if (store.demo(v)) return;
        const id = uid();
        store.addOrg(id, b, v);
        store.addUser(
          id,
          demoProfile("demo-" + id.slice(0, 8) + "@example.com", b.settings.manager),
          "",
          "管理者",
        );
        demoColleagues(id);
        for (const f of files) store.putFile(id, f.meta.id, f.body);
      });
    }
    const st = store.demo(v)!;
    const actor = store.members(st.id).find((a) => a.enabled && a.role === "管理者");
    requireIt(actor, "デモを準備できませんでした。", 422);
    store.login(v, actor);
    return publicSession(v);
  }
  if (action === "recover") {
    const { email, password, recovery } = z
      .object({ email: emailSchema, password: passwordSchema, recovery: z.string().trim().max(90) })
      .parse(input);
    limited("recover:" + lookup(email), 6, 600000);
    const a = store.byEmail(email),
      p = a ? profile(a) : null;
    requireIt(
      a?.enabled &&
        p?.method === "パスワード" &&
        p.recoveryHash &&
        lookup("recovery:" + recovery.toUpperCase()) === p.recoveryHash,
      "アドレスと復旧コードの組み合わせを確認してください。",
      400,
    );
    p.recoveryHash = undefined;
    store.atomic(() => {
      store.update(a.id, { profile: p, hash: securePassword(password) });
      store.logoutUser(a.id);
      const st = store.station(a.station)!,
        b = book(st);
      log(b, p.name, "復旧コードでパスワードを再設定");
      store.saveOrg(st, b, false);
    });
    return { ok: true };
  }
  const info = await identity(input);
  const found = store.byEmail(info.email);
  if (action === "login") {
    const u = found ? profile(found) : null;
    const ok =
      found &&
      found.enabled &&
      u?.method !== "デモ" &&
      (info.google
        ? u?.method === "Google" && u.google === info.google
        : u?.method === "パスワード" && verifyPassword(info.password, found.hash));
    requireIt(
      ok && found && u,
      "ログインできません。メールアドレス、パスワード、利用権限をご確認ください。",
      401,
    );
    store.atomic(() => {
      store.login(v, found);
      const st = store.station(found.station)!;
      const b = book(st);
      log(b, u.name, "ログイン");
      store.saveOrg(st, b, false);
    });
    return publicSession(v);
  }
  requireIt(action === "register", "この操作は利用できません。", 404);
  requireIt(input.agree === true, "利用規約に同意してください。");
  requireIt(!found, "そのメールアドレスは登録済みです。ログインしてください。", 409);
  const name = z
    .string()
    .trim()
    .min(1)
    .max(70)
    .parse(input.name || info.name);
  const hash = info.google ? "" : securePassword(info.password);
  const p: Person = {
    name,
    email: info.email,
    consent: stamp(),
    version: policy,
    method: info.google ? "Google" : "パスワード",
    google: info.google || undefined,
  };
  store.atomic(() => {
    let org: string, role: Role;
    if (input.join === true) {
      const st = store.byCode(z.string().trim().min(5).max(40).parse(input.code));
      requireIt(st && !st.demoOwner, "事業所の参加コードを確認してください。");
      const b = book(st);
      requireIt(!historyOnly(b), "この事業所は閲覧専用期間中です。管理者にご確認ください。");
      org = st.id;
      role = "職員";
      log(b, p.name, "職員として参加・規約同意（" + policy + "）");
      store.saveOrg(st, b);
    } else {
      org = uid();
      role = "管理者";
      const data = z
        .object({
          station: z.string().trim().min(1).max(100),
          tier: z.number().int().min(0).max(3).default(0),
          cycle: z.enum(["月払い", "年払い"]).default("月払い"),
        })
        .parse(input);
      const b = newBook(data.station, name, info.email, data.tier, data.cycle);
      selectPlan(b, data, input.promo);
      log(b, p.name, "事業所を作成・規約同意（" + policy + "）");
      store.addOrg(org, b);
    }
    const a = store.addUser(org, p, hash, role);
    store.login(v, a);
  });
  return publicSession(v);
}
const csvQuote = (x: string) => {
  const t = String(x ?? "");
  return '"' + (/^\s*[=+@\-\t\r]/.test(t) ? "'" : "") + t.replaceAll('"', '""') + '"';
};
const csvBytes = (rows: string[][]) =>
  Buffer.from("\ufeff" + rows.map((r) => r.map(csvQuote).join(",")).join("\r\n") + "\r\n", "utf8");
function patientCsv(list: PatientInput[]) {
  return csvBytes([
    [
      "患者番号",
      "患者氏名",
      "フリガナ",
      "生年月日",
      "性別",
      "状態",
      "電話番号",
      "連絡先",
      "住所",
      "医療機関",
      "担当医",
      "医療機関FAX",
      "主な疾患",
    ],
    ...list.map((p) => [
      p.number,
      p.name,
      p.kana,
      p.birth,
      p.sex,
      p.status,
      p.phone,
      p.contact,
      p.address,
      p.clinic,
      p.doctor,
      p.fax,
      p.disease,
    ]),
  ]);
}
type Bundle = { bytes: Buffer; mime: string; name: string };
type Ticket = Bundle & { visitor: string; proof: string; expires: number; user: string; role: string };
const tickets = new Map<string, Ticket>();
function findOriginal(b: Book, id: string) {
  const meta = activeOrders(b)
    .flatMap((o) => o.files)
    .find((f) => f.id === id);
  requireIt(meta, "この原本は閲覧できません。", 404);
  return meta;
}
function recordAccess(a: Account, event: string) {
  store.atomic(() => {
    const st = store.station(a.station)!;
    const b = book(st);
    log(b, profile(a).name, event);
    store.saveOrg(st, b, false);
  });
}
async function buildFile(a: Account, input: any): Promise<Bundle> {
  const st = store.station(a.station)!,
    b = book(st),
    now = dateAt();
  const type = z.enum(["pdf", "original", "patients", "sampleCSV", "logs", "backup"]).parse(input.type);
  const mime = "text/csv; charset=utf-8";
  // Keep the Japanese title in the UI and the file, not the download name.
  // Some embedded browsers discard non-ASCII names including the extension.
  // Never repeat a patient's name or the filename of an upload on disk.
  if (type === "pdf") {
    const id = idSchema.parse(input.id);
    const l = b.letters.find((x) => x.id === id);
    requireIt(l && activeOrders(b).some((o) => o.id === l.order), "依頼書は見つかりません。", 404);
    const pdf = await renderLetter(l);
    recordAccess(a, "依頼書PDFを出力");
    return {
      bytes: Buffer.from(pdf.data, "base64"),
      name:
        "shiori-" +
        (l.style === "FAX送付状" ? "fax" : "letter") +
        "-" +
        l.date +
        "-" +
        l.id.slice(0, 8) +
        ".pdf",
      mime: "application/pdf",
    };
  }
  if (type === "original") {
    const target = findOriginal(b, idSchema.parse(input.id));
    const suffix = new Map([
      ["application/pdf", "pdf"],
      ["image/jpeg", "jpg"],
      ["image/png", "png"],
      ["image/webp", "webp"],
    ]).get(target.type);
    requireIt(suffix, "この形式の原本を出力できません。", 422);
    recordAccess(a, "原本をダウンロード");
    return {
      bytes: store.getFile(a.station, target.id),
      name: "shiori-original-" + target.id.slice(0, 8) + "." + suffix,
      mime: target.type,
    };
  }
  requireIt(a.role !== "閲覧のみ", "データ出力には編集権限が必要です。", 403);
  if (type === "sampleCSV") {
    return {
      bytes: patientCsv([
        {
          ...blankPatient(),
          number: "D-001",
          name: "若葉 つばさ",
          kana: "ワカバ ツバサ",
          birth: "1952-09-12",
          sex: "女性",
          clinic: "若葉サンプル医院",
          doctor: "青空 まこと",
        },
        {
          ...blankPatient(),
          number: "D-002",
          name: "白野 そら",
          kana: "シラノ ソラ",
          birth: "1949-10-22",
          sex: "男性",
          clinic: "あおば医院",
        },
      ]),
      name: "shiori-patients-sample.csv",
      mime,
    };
  }
  if (type === "patients") {
    const ids = new Set(z.array(idSchema).parse(input.ids));
    recordAccess(a, "患者台帳CSVを出力");
    return {
      bytes: patientCsv(b.patients.filter((p) => !p.deleted && ids.has(p.id))),
      name: "shiori-patients-" + now + ".csv",
      mime,
    };
  }
  requireIt(a.role === "管理者", "管理者のみ出力できます。", 403);
  if (type === "logs") {
    recordAccess(a, "操作履歴を出力");
    return {
      bytes: csvBytes([["記録日時", "操作担当", "内容"], ...b.history.map((x) => [x.at, x.actor, x.event])]),
      name: "shiori-activity-" + now + ".csv",
      mime,
    };
  }
  recordAccess(a, "台帳と依頼履歴の控えを出力");
  return {
    bytes: Buffer.from(
      JSON.stringify(
        {
          exported: stamp(),
          station: b.settings.name,
          patients: b.patients,
          orders: b.orders,
          letters: b.letters,
          templates: b.templates,
        },
        null,
        2,
      ),
      "utf8",
    ),
    name: "shiori-records-" + now + ".json",
    mime: "application/json",
  };
}
function deliverTicket(req: Request, res: Response) {
  const key = String(req.params.key),
    t = tickets.get(key);
  requireIt(
    t && t.expires > Date.now(),
    "出力の有効期限が切れました。画面からもう一度作成してください。",
    404,
  );
  if (req.get("x-visitor-id"))
    requireIt(visitor(req) === t.visitor, "もう一度ファイルを作成してください。", 403);
  const a = store.session(t.visitor, t.proof)?.a;
  requireIt(a && a.id === t.user && a.role === t.role, "ファイルを開けません。", 403);
  if (req.method !== "HEAD") tickets.delete(key);
  requireIt(/^shiori-[a-z0-9-]+\.(?:pdf|csv|json|jpg|png|webp)$/.test(t.name), "出力名を確認してください。");
  res.set({
    "Content-Type": t.mime,
    "Content-Disposition": 'attachment; filename="' + t.name + '"',
    "Content-Length": String(t.bytes.length),
    "Referrer-Policy": "no-referrer",
  });
  res.end(t.bytes);
}
export async function registerRoutes(_server: Server | null, app: Express) {
  app.use("/api", (req, res, next) => {
    res.set({
      "Cache-Control": "private, no-store, max-age=0",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      Vary: "Origin, X-Visitor-Id, X-Shiori-Tab",
    });
    // Legacy embeds have an opaque origin. Origin never establishes identity.
    if (!cloud && req.get("origin") === "null")
      res.set({
        "Access-Control-Allow-Origin": "null",
        "Access-Control-Allow-Headers": "Content-Type, X-Shiori-Tab, X-Shiori-Proof, X-Shiori-App",
        "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
      });
    if (req.method === "OPTIONS") {
      res.sendStatus(204);
      return;
    }
    if (!req.path.startsWith("/file/"))
      requireIt(req.get("x-shiori-app") === "desk", "アプリ内から操作してください。", 403);
    next();
  });
  if (!cloud) app.get("/api/file/:key", deliverTicket);
  app.post("/api/bootstrap", (req, res) => {
    res.json(publicSession(visitor(req)));
  });
  app.post("/api/auth/:action", async (req, res) => {
    res.json(await handleAuth(String(req.params.action), req.body || {}, visitor(req)));
  });
  app.post("/api/contact", (req, res) => {
    limited("contact:" + visitor(req), 5, 600000);
    const d = z
      .object({
        name: z.string().trim().min(1).max(100),
        email: emailSchema,
        body: z.string().trim().min(1).max(2000),
      })
      .parse(req.body);
    res.json({ number: store.contact(d) });
  });
  app.get("/api/state", (req, res) => {
    res.json(store.state(current(req).id, mailReady));
  });
  app.post("/api/action", async (req, res) => {
    const a = current(req);
    if (req.body?.action === "settings" && req.body?.data?.test) limited("mail:" + a.station, 6, 300000);
    if (req.body?.action === "account") limited("account:" + a.id, 16);
    res.json(await command(a, req.body));
  });
  app.post("/api/sample", async (req, res) => {
    const a = current(req);
    limited("sample:" + a.id, 24);
    res.json(await sample(z.enum(["patient", "order"]).parse(req.body?.mode)));
  });
  app.post("/api/scan", async (req, res) => {
    const a = current(req);
    requireIt(
      a.role !== "閲覧のみ" && !historyOnly(book(store.station(a.station)!)),
      "読み取りには編集権限が必要です。",
      403,
    );
    limited("scan:" + a.id, 15);
    const mode = z.enum(["patient", "order"]).parse(req.body?.mode);
    const result = await scanUploads(req.body.files, mode);
    current(req);
    res.json(result);
  });
  app.post("/api/summary", (req, res) => {
    current(req);
    const text = z.string().trim().min(1).max(8000).parse(req.body?.text);
    res.json({ summary: summarize(text) });
  });
  app.post("/api/preview", async (req, res) => {
    const a = current(req);
    limited("preview:" + a.id, 160);
    const page = z.number().int().min(1).max(24).parse(req.body?.page),
      thumb = req.body?.thumb === true;
    let data: string;
    if (req.body?.id) {
      const id = idSchema.parse(req.body.id),
        b = book(store.station(a.station)!);
      const orig = findOriginal(b, id);
      data = store.getFile(a.station, orig.id).toString("base64");
      if (!thumb && page === 1) recordAccess(a, "指示書原本を閲覧");
    } else {
      requireIt(a.role !== "閲覧のみ", "添付には編集権限が必要です。", 403);
      data = z
        .string()
        .min(20)
        .max(9100000)
        .regex(/^[A-Za-z0-9+/]+=*$/)
        .parse(req.body?.upload?.data);
    }
    const result = await preview(data, page, thumb);
    current(req);
    res.json(result);
  });
  app.post("/api/ticket", async (req, res) => {
    const a = current(req);
    limited("dl:" + a.id, 50);
    const f = await buildFile(a, req.body || {});
    const sid = visitor(req),
      proof = req.get("x-shiori-proof")!;
    requireIt(current(req).role === a.role, "権限が変更されました。もう一度お試しください。", 403);
    if (cloud) {
      requireIt(
        /^shiori-[a-z0-9-]+\.(?:pdf|csv|json|jpg|png|webp)$/.test(f.name),
        "出力名を確認してください。",
      );
      res.set({ "Content-Type": f.mime, "Content-Disposition": 'attachment; filename="' + f.name + '"' });
      res.end(f.bytes);
      return;
    }
    const key = uid() + uid();
    tickets.set(key, { ...f, visitor: sid, user: a.id, role: a.role, proof, expires: Date.now() + 90000 });
    res.json({ path: "/api/file/" + key, filename: f.name });
  });
  app.use("/api", (_req, res) => {
    res.status(404).json({ message: "この操作は見つかりません。" });
  });
  if (cloud) return;
  setInterval(() => {
    const now = Date.now();
    for (const [k, t] of tickets) if (t.expires < now) tickets.delete(k);
    for (const [k, t] of visits) if (t.expiry < now) visits.delete(k);
  }, 60000).unref();
  startScheduler();
}
