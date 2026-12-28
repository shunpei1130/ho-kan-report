import type { CookieOptions, Express, Request, Response } from "express";
import { strToU8, zipSync } from "fflate";
import { OAuth2Client } from "google-auth-library";
import { z } from "zod";
import {
  activeOrders,
  dateAt,
  feedbackKinds,
  stages,
  isAdmin,
  livePatients,
  logInput,
  mayEdit,
  policy,
  readOnly,
  stamp,
  type Book,
  type Role,
  type Start,
} from "@shared/schema";
import { csvText, ordersCsv, patientsCsv, sampleCsv, templatesCsv } from "@shared/csv";
import { command } from "./actions";
import { openedOffer, operateBilling } from "./billing";
import { isPaid, isPending } from "@shared/billing";
import { newBook, openDemo } from "./demo";
import { openOriginal, preview, renderLetter, renderBill, sample, scanUploads, suffixOf } from "./files";
import { summarize } from "./language";
import { requireOcr } from "./plans";
import {
  book,
  cloud,
  Fail,
  lookup,
  profile,
  requireIt,
  securePassword,
  store,
  uid,
  verifyPassword,
  type Actor,
  type Person,
} from "./storage";

const googleId = process.env.SHIORI_GOOGLE_CLIENT_ID || "";
const googleClient = googleId ? new OAuth2Client(googleId) : null;
const emailSchema = z.string().trim().toLowerCase().email("メールアドレスを確認してください。").max(180);
const passwordSchema = z.string().min(8, "パスワードは8文字以上で入力してください。").max(128);
const nameSchema = z.string().trim().min(1, "氏名を入力してください。").max(70);
const idSchema = z.string().min(1).max(90);

const visits = new Map<string, { expiry: number; n: number }>();
function limited(key: string, n: number, window = 60000) {
  const now = Date.now();
  if (visits.size > 500) for (const [k, v] of visits) if (v.expiry < now) visits.delete(k);
  const prev = visits.get(key);
  if (!prev || prev.expiry < now) visits.set(key, { n: 1, expiry: now + window });
  else requireIt(++prev.n <= n, "操作が続いています。少し時間をおいてからお試しください。", 429);
}
// The hosting proxy sets this header itself, so a visitor cannot replace it.
const address = (req: Request) =>
  ((cloud ? req.get("x-real-ip") : req.socket.remoteAddress) || "不明").replace(/^::ffff:/, "").slice(0, 60);

// ---- Sessions ----
const sessionCookie = "shiori_session",
  demoCookie = "shiori_demo";
const hour = 3600000;
const cookie = (maxAge: number): CookieOptions => ({
  httpOnly: true,
  secure: cloud,
  sameSite: "lax",
  path: "/",
  maxAge,
});
function readCookie(req: Request, name: string) {
  for (const part of (req.get("cookie") || "").split(";")) {
    const [key, value = ""] = part.trim().split("=");
    if (key === name && /^[\da-f]{60}$/.test(value)) return value;
  }
  return "";
}
const sessionKey = (token: string) => lookup("session:" + token);
const actorOf = (req: Request) => {
  const token = readCookie(req, sessionCookie);
  return token ? store.session(sessionKey(token)) : undefined;
};
function current(req: Request) {
  const actor = actorOf(req);
  requireIt(actor, "ログインの有効期限が切れました。もう一度ログインしてください。", 401);
  return actor;
}
function admin(req: Request) {
  const actor = current(req);
  requireIt(isAdmin(actor.role), "この操作は事業所管理者のみ行えます。", 403);
  return actor;
}
// Every sign-in gets a new token. The one used before, if any, stops working.
function signIn(req: Request, res: Response, user: string, station: string) {
  const old = readCookie(req, sessionCookie),
    token = uid() + uid();
  if (old) store.logout(sessionKey(old));
  store.login(sessionKey(token), user, station);
  res.cookie(sessionCookie, token, cookie(12 * hour));
}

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
function newPerson(name: string, email: string, google = ""): Person {
  return {
    name,
    email,
    consent: stamp(),
    version: policy,
    method: google ? "Google" : "パスワード",
    google: google || undefined,
  };
}
const agreed = (input: any) => requireIt(input.agree === true, "利用規約とプライバシーポリシーに同意してください。");
function openInvite(token: unknown) {
  const [station, secret] = z.string().max(130).parse(token).split("-");
  const st = station && secret ? store.station(station) : undefined,
    b = st && book(st);
  requireIt(!st?.demoOwner, "デモで作成した招待リンクからは参加できません。");
  const invite = b?.invites.find((i) => i.key === lookup("invite:" + secret) && i.until >= dateAt());
  requireIt(
    st && b && !b.closed && invite,
    "この招待は利用できません。期限が切れたか、取り消された可能性があります。事業所管理者に確認してください。",
    404,
  );
  return { st, b, invite };
}
const notLocked = (b: Book) =>
  requireIt(!readOnly(b), "この事業所は現在、閲覧のみの期間です。事業所管理者にご確認ください。", 409);

const auth: Record<string, (req: Request, res: Response, input: any) => Promise<unknown> | unknown> = {
  logout(req, res) {
    const actor = actorOf(req);
    if (actor) {
      store.log(actor.station, actor, "ログアウト", "アカウント", "ログアウト");
      store.logout(actor.key);
    }
    res.clearCookie(sessionCookie, { path: "/" });
  },
  // Each browser has its own demo and can come back to it until it is tidied up.
  async demo(req, res) {
    const token = readCookie(req, demoCookie) || uid() + uid(),
      owner = lookup("demo:" + token);
    store.atomic(() => {
      if (!store.demo(owner)) openDemo(owner);
      const st = store.demo(owner)!;
      const user = store.members(st.id).find((m) => m.email.startsWith("demo-"));
      requireIt(user, "デモを準備できませんでした。", 422);
      store.log(st.id, user, "ログイン", "アカウント", "デモを開始");
      signIn(req, res, user.id, st.id);
    });
    res.cookie(demoCookie, token, cookie(30 * 24 * hour));
  },
  async login(req, res, input) {
    const info = await identity(input);
    limited("login:" + lookup(info.email), 12, 10 * 60000);
    const found = store.byEmail(info.email),
      p = found && profile(found);
    const ok =
      p &&
      (info.google
        ? p.method === "Google" && p.google === info.google
        : p.method === "パスワード" && verifyPassword(info.password, found.hash));
    requireIt(ok && found, "ログインできません。メールアドレスとパスワードをご確認ください。", 401);
    const open = store.openStations(found.id);
    requireIt(open.length, "利用できる事業所がありません。事業所管理者にご確認ください。", 403);
    const at = open.find((s) => s.id === found.station) || open[0];
    store.atomic(() => {
      store.log(at.id, { id: found.id, name: p.name }, "ログイン", "アカウント", "ログイン");
      signIn(req, res, found.id, at.id);
    });
  },
  async register(req, res, input) {
    agreed(input);
    const info = await identity(input);
    requireIt(!store.byEmail(info.email), "そのメールアドレスは登録済みです。ログインしてください。", 409);
    const p = newPerson(nameSchema.parse(input.name || info.name), info.email, info.google),
      hash = info.google ? "" : securePassword(info.password);
    store.atomic(() => {
      let station: string,
        role: Role = "事業所管理者";
      if (input.join === true) {
        // The practice ID also works as an invitation code. An administrator can raise the role later.
        const st = store.byCode(z.string().trim().max(40).parse(input.code)),
          b = st && book(st);
        requireIt(st && b && !st.demoOwner && !b.closed, "事業所IDを確認してください。");
        notLocked(b);
        station = st.id;
        role = "事務職員";
      } else {
        station = uid();
        const name = z.string().trim().min(1, "事業所名を入力してください。").max(100).parse(input.station);
        store.addStation(station, newBook(name, p.name, p.email));
      }
      const user = store.addUser(station, p, hash, role),
        who = { id: user.id, name: p.name };
      if (input.join === true) {
        // Members are part of the screen, so other browsers need to reload the practice.
        const st = store.station(station)!;
        store.saveStation(st, book(st));
        store.log(station, who, "登録", "スタッフ", p.name + "が事業所IDで参加");
      } else store.log(station, who, "登録", "事業所", "事業所を登録");
      store.agree(station, who, address(req));
      signIn(req, res, user.id, station);
    });
  },
  invite(_req, _res, input) {
    const { b, invite } = openInvite(input.token);
    return {
      station: b.settings.name,
      email: invite.email,
      name: invite.name,
      role: invite.role,
      known: !!store.byEmail(invite.email),
    };
  },
  join(req, res, input) {
    agreed(input);
    const password = passwordSchema.parse(input.password);
    const { st, b, invite } = openInvite(input.token);
    notLocked(b);
    limited("join:" + lookup(invite.email), 12, 10 * 60000);
    const found = store.byEmail(invite.email);
    requireIt(
      !found || (profile(found).method === "パスワード" && verifyPassword(password, found.hash)),
      "登録済みのアカウントのパスワードを確認してください。",
      401,
    );
    const p = found ? profile(found) : newPerson(nameSchema.parse(input.name), invite.email),
      hash = found ? "" : securePassword(password);
    store.atomic(() => {
      const user = found || store.addUser(st.id, p, hash, invite.role);
      if (found) {
        const member = store.membership(found.id, st.id);
        if (member) store.setMember(found.id, st.id, { role: invite.role, enabled: true });
        else store.join(found.id, st.id, invite.role);
      }
      b.invites = b.invites.filter((i) => i.id !== invite.id);
      store.saveStation(st, b);
      const who = { id: user.id, name: p.name };
      store.log(st.id, who, "登録", "スタッフ", p.name + "が招待から参加（" + invite.role + "）");
      store.agree(st.id, who, address(req));
      signIn(req, res, user.id, st.id);
    });
  },
  recover(_req, _res, input) {
    const { email, password, recovery } = z
      .object({ email: emailSchema, password: passwordSchema, recovery: z.string().trim().max(90) })
      .parse(input);
    limited("recover:" + lookup(email), 6, 10 * 60000);
    const user = store.byEmail(email),
      p = user && profile(user);
    requireIt(
      p?.method === "パスワード" && p.recoveryHash && lookup("recovery:" + recovery.toUpperCase()) === p.recoveryHash,
      "メールアドレスと復旧コードの組み合わせを確認してください。",
    );
    p.recoveryHash = undefined;
    store.atomic(() => {
      store.update(user!.id, { profile: p, hash: securePassword(password) });
      store.logoutUser(user!.id);
      store.log(user!.station, { id: user!.id, name: p.name }, "更新", "アカウント", "復旧コードでパスワードを再設定");
    });
  },
};
const started = (req: Request, res: Response, whole = true): Start => {
  // A cookie issued in this response is not part of the request yet.
  const issued = String(res.getHeader("set-cookie") || "").match(/shiori_session=([\da-f]{60})/)?.[1];
  const token = issued || (res.getHeader("set-cookie") ? "" : readCookie(req, sessionCookie)),
    actor = token ? store.session(sessionKey(token)) : undefined;
  return {
    googleId,
    authenticated: !!actor,
    demo: !!actor && !!store.station(actor.station)?.demoOwner,
    ...(actor && whole ? { state: store.state(actor) } : {}),
  };
};

// ---- Files ----
type Bundle = { bytes: Buffer; name: string; mime: string };
const csvMime = "text/csv; charset=utf-8";
const textFile = (name: string, text: string, mime = csvMime): Bundle => ({
  bytes: Buffer.from(text, "utf8"),
  name,
  mime,
});
function findOriginal(b: Book, id: string) {
  const meta = activeOrders(b)
    .flatMap((o) => o.files)
    .find((f) => f.id === id);
  requireIt(meta, "この原本は閲覧できません。", 404);
  return meta;
}
function keepBackup(actor: Actor, kind: string, file: string, detail: string) {
  store.atomic(() => {
    const st = store.station(actor.station)!,
      b = book(st);
    b.backups = [{ id: uid(), at: stamp(), kind, file, by: actor.name, detail }, ...b.backups].slice(0, 100);
    store.saveStation(st, b, false);
  });
}
async function buildFile(actor: Actor, input: any): Promise<Bundle> {
  const b = book(store.station(actor.station)!),
    now = dateAt();
  const note = (action: string, target: string, detail: string) =>
    store.log(actor.station, actor, action, target, detail);
  const type = z
    .enum([
      "letter",
      "original",
      "patients",
      "orders",
      "templates",
      "sample",
      "audit",
      "consent",
      "csv",
      "backup",
      "invoice",
      "receipt",
    ])
    .parse(input.type);
  // Download names never contain a patient's name or the name of an uploaded file.
  if (type === "invoice" || type === "receipt") {
    const id = idSchema.parse(input.id);
    const v = store.billingView(actor)?.invoices.find((item) => item.id === id);
    requireIt(v && (isPaid(v) || (type === "invoice" && isPending(v, now))), "有効な書類が見つかりません。", 404);
    const file = await renderBill(v, type === "receipt");
    note("出力", "プラン", (type === "receipt" ? "領収書" : "請求書") + "PDFを出力：" + v.id);
    return {
      bytes: Buffer.from(file.data, "base64"),
      name: "shiori-" + type + "-" + v.id.toLowerCase() + ".pdf",
      mime: "application/pdf",
    };
  }
  if (type === "letter") {
    const r = b.requests.find((x) => x.id === idSchema.parse(input.id) && !x.deleted);
    requireIt(r, "依頼文は見つかりません。", 404);
    const pdf = await renderLetter(r);
    note("出力", "依頼文", r.patientName + "の依頼文PDFを出力");
    return {
      bytes: Buffer.from(pdf.data, "base64"),
      name: `shiori-letter-${r.createdAt.slice(0, 10)}-${r.id.slice(0, 8)}.pdf`,
      mime: "application/pdf",
    };
  }
  if (type === "original") {
    const target = findOriginal(b, idSchema.parse(input.id)),
      suffix = suffixOf(target.type);
    requireIt(suffix, "この形式の原本を出力できません。", 422);
    note("出力", "指示書", "指示書の原本をダウンロード");
    return {
      bytes: await openOriginal(actor.station, target.id),
      name: `shiori-original-${target.id.slice(0, 8)}.${suffix}`,
      mime: target.type,
    };
  }
  if (type === "sample") {
    const kind = z.enum(["patients", "orders", "templates"]).parse(input.kind);
    return textFile(`shiori-${kind}-sample.csv`, sampleCsv(kind));
  }
  requireIt(mayEdit(actor.role), "閲覧権限ではデータを出力できません。", 403);
  const chosen = input.ids === undefined ? null : new Set(z.array(idSchema).max(5000).parse(input.ids));
  const patients = livePatients(b).filter((p) => !chosen || chosen.has(p.id)),
    orders = activeOrders(b).filter((o) => !chosen || chosen.has(o.id));
  if (type === "patients") {
    note("出力", "患者", "患者CSVを出力（" + patients.length + "名）");
    return textFile(`shiori-patients-${now}.csv`, patientsCsv(patients));
  }
  if (type === "orders") {
    note("出力", "指示書", "指示書CSVを出力（" + orders.length + "件）");
    return textFile(`shiori-instructions-${now}.csv`, ordersCsv(orders, b.patients, b.kinds));
  }
  if (type === "templates") {
    note("出力", "テンプレート", "テンプレートCSVを出力（" + b.templates.length + "件）");
    return textFile(`shiori-templates-${now}.csv`, templatesCsv(b.templates));
  }
  requireIt(isAdmin(actor.role), "この操作は事業所管理者のみ行えます。", 403);
  if (type === "audit" || type === "consent") {
    const q = logInput.parse({ ...input.query, type, page: 1 });
    const all = 1e9;
    const text =
      type === "audit"
        ? csvText([
            ["日時", "ユーザー", "操作", "対象", "詳細"],
            ...store.audit(actor.station, q, all).rows.map((r) => [r.at, r.name, r.action, r.target, r.detail]),
          ])
        : csvText([
            ["日時", "ユーザー", "同意種別", "バージョン", "IPアドレス"],
            ...store.consents(actor.station, q, all).rows.map((r) => [r.at, r.name, r.kind, r.version, r.ip]),
          ]);
    note("出力", "データ", (type === "audit" ? "監査ログ" : "同意ログ") + "CSVを出力");
    return textFile(`shiori-${type}-log-${now}.csv`, text);
  }
  const detail = `患者${patients.length}名・指示書${orders.length}件`;
  if (type === "csv") {
    const name = `shiori-csv-${now}.zip`;
    const bytes = zipSync({
      [`shiori-patients-${now}.csv`]: strToU8(patientsCsv(patients)),
      [`shiori-instructions-${now}.csv`]: strToU8(ordersCsv(orders, b.patients, b.kinds)),
    });
    keepBackup(actor, "CSVエクスポート", name, detail);
    note("出力", "データ", "患者と指示書のCSVを出力（" + detail + "）");
    return { bytes: Buffer.from(bytes), name, mime: "application/zip" };
  }
  const name = `shiori-backup-${now}.json`;
  const { name: station, address: place, phone, fax, email } = b.settings;
  const text = JSON.stringify(
    {
      app: "訪看しおり",
      format: b.format,
      exportedAt: stamp(),
      station: { name: station, address: place, phone, fax, email },
      patients: b.patients,
      orders: b.orders,
      requests: b.requests,
      templates: b.templates,
      kinds: b.kinds,
    },
    null,
    2,
  );
  keepBackup(actor, "JSONバックアップ", name, detail);
  note("出力", "データ", "JSONバックアップを出力（" + detail + "）");
  return textFile(name, text, "application/json; charset=utf-8");
}

export function registerRoutes(app: Express) {
  app.use("/api", (req, res, next) => {
    res.set({
      "Cache-Control": "private, no-store, max-age=0",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      Vary: "Cookie",
    });
    // The session is a cookie, so only accept requests this app itself can make.
    const site = req.get("sec-fetch-site");
    requireIt(
      req.get("x-shiori-app") === "desk" && (!site || site === "same-origin"),
      "アプリ内から操作してください。",
      403,
    );
    next();
  });
  app.post("/api/bootstrap", (req, res) => {
    res.json(started(req, res, req.body?.state === true));
  });
  app.post("/api/auth/:action", async (req, res) => {
    const action = String(req.params.action);
    requireIt(Object.hasOwn(auth, action), "この操作は利用できません。", 404);
    if (action !== "logout") limited("auth:" + address(req), 40);
    const result = await auth[action](req, res, req.body || {});
    res.json(result || started(req, res));
  });
  app.post("/api/contact", (req, res) => {
    limited("contact:" + address(req), 5, 10 * 60000);
    const d = z
      .object({
        name: nameSchema,
        email: emailSchema,
        body: z.string().trim().min(1, "お問い合わせ内容を入力してください。").max(2000),
      })
      .parse(req.body);
    res.json({ number: store.contact({ kind: "お問い合わせ", ...d }) });
  });
  app.post("/api/feedback", (req, res) => {
    const actor = current(req);
    limited("feedback:" + actor.id, 10, 10 * 60000);
    const d = z
      .object({
        kind: z.enum(feedbackKinds, "カテゴリを選択してください。"),
        subject: z.string().trim().min(1, "件名を入力してください。").max(150),
        body: z.string().trim().min(1, "内容を入力してください。").max(4000),
      })
      .parse(req.body);
    const me = store.members(actor.station).find((m) => m.id === actor.id)!;
    const number = store.contact({
      ...d,
      name: actor.name,
      email: me.email,
      station: book(store.station(actor.station)!).settings.name,
    });
    store.log(actor.station, actor, "登録", "その他", "フィードバックを送信（受付番号 " + number + "）");
    res.json({ number });
  });
  app.get("/api/state", (req, res) => {
    res.json(store.state(current(req)));
  });
  app.post("/api/offer-view", (req, res) => {
    const actor = admin(req);
    limited("offer-view:" + actor.id, 24);
    store.atomic(() => openedOffer(actor, req.body));
    res.json({ ok: true });
  });
  app.post("/api/enter", (req, res) => {
    const actor = current(req),
      station = idSchema.parse(req.body?.station);
    requireIt(
      store.openStations(actor.id).some((s) => s.id === station),
      "この事業所は開けません。",
      403,
    );
    store.enter(actor.key, station);
    res.json(store.state(current(req)));
  });
  app.post("/api/action", async (req, res) => {
    const actor = current(req),
      body = req.body || {};
    limited("action:" + actor.id, 150);
    if (/^account\./.test(body.action)) limited("account:" + actor.id, 16);
    if (body.action === "plan.order") limited("order:" + actor.id, 10);
    if (body.action === "account.consent") body.data = { ip: address(req) };
    res.json(await command(actor, body));
  });
  app.post("/api/log", (req, res) => {
    const actor = admin(req),
      q = logInput.parse(req.body);
    res.json(q.type === "audit" ? store.audit(actor.station, q) : store.consents(actor.station, q));
  });
  app.post("/api/sample", async (req, res) => {
    const actor = current(req);
    limited("sample:" + actor.id, 24);
    res.json(await sample(z.enum(["patient", "order"]).parse(req.body?.mode)));
  });
  app.post("/api/scan", async (req, res) => {
    const actor = current(req),
      b = book(store.station(actor.station)!);
    requireIt(mayEdit(actor.role), "閲覧権限では読み取りを利用できません。", 403);
    requireIt(!readOnly(b), "閲覧のみの期間は読み取りを利用できません。", 403);
    requireOcr(b);
    limited("scan:" + actor.id, 15);
    const mode = z.enum(["patient", "order"]).parse(req.body?.mode);
    const result = await scanUploads(req.body.files, mode);
    // Reading takes time, so check again and count only successful readings.
    store.atomic(() => {
      const who = current(req);
      requireIt(who.station === actor.station && mayEdit(who.role), "利用中の事業所と権限を確認してください。", 403);
      const st = store.station(actor.station)!,
        fresh = book(st),
        month = dateAt().slice(0, 7);
      requireIt(!readOnly(fresh), "閲覧のみの期間は読み取りを利用できません。", 403);
      requireOcr(fresh);
      fresh.ocr = { month, count: (fresh.ocr?.month === month ? fresh.ocr.count : 0) + 1 };
      store.saveStation(st, fresh, false);
    });
    res.json(result);
  });
  app.post("/api/summary", (req, res) => {
    const actor = current(req);
    limited("summary:" + actor.id, 60);
    const text = z.string().trim().min(1, "原文を入力してください。").max(8000).parse(req.body?.text);
    res.json({ summary: summarize(text) });
  });
  app.post("/api/preview", async (req, res) => {
    const actor = current(req);
    limited("preview:" + actor.id, 200);
    const page = z.number().int().min(1).max(24).parse(req.body?.page),
      thumb = req.body?.thumb === true;
    let data: string;
    if (req.body?.id) {
      const b = book(store.station(actor.station)!),
        original = findOriginal(b, idSchema.parse(req.body.id));
      data = (await openOriginal(actor.station, original.id)).toString("base64");
      if (!thumb && page === 1) {
        const o = b.orders.find((x) => x.files.includes(original))!;
        const name = b.patients.find((p) => p.id === o.patient)?.name || "";
        store.log(actor.station, actor, "閲覧", "指示書", name + "の指示書原本を閲覧");
      }
    } else {
      requireIt(mayEdit(actor.role), "閲覧権限では原本を追加できません。", 403);
      data = z
        .string()
        .min(20)
        .max(9100000)
        .regex(/^[A-Za-z0-9+/]+=*$/)
        .parse(req.body?.upload?.data);
    }
    res.json(await preview(data, page, thumb));
  });
  app.post("/api/ticket", async (req, res) => {
    const actor = current(req);
    limited("download:" + actor.id, 50);
    const f = await buildFile(actor, req.body || {});
    requireIt(/^shiori-[a-z0-9-]+\.(?:pdf|csv|json|zip|jpg|png|webp)$/.test(f.name), "出力名を確認してください。");
    res.set({ "Content-Type": f.mime, "Content-Disposition": `attachment; filename="${f.name}"` });
    res.end(f.bytes);
  });
  // Feedback and announcements are handled by whoever operates the service.
  app.post("/api/operator", (req, res) => {
    limited("operator:" + address(req), 30);
    const secret = process.env.SHIORI_OPERATOR_KEY || "";
    requireIt(secret.length >= 16, "運営者ページは設定されていません。", 503);
    const input = z
      .object({
        key: z.string().max(200),
        action: z.enum(["open", "notice", "remove", "erase", "sales", "issuer", "offer", "receive", "refund"]),
        title: z.string().trim().max(150).default(""),
        body: z.string().trim().max(4000).default(""),
        id: z.string().max(80).default(""),
      })
      .parse(req.body);
    requireIt(lookup("operator:" + input.key) === lookup("operator:" + secret), "運営者キーを確認してください。", 401);
    if (
      input.action === "issuer" ||
      input.action === "offer" ||
      input.action === "receive" ||
      input.action === "refund"
    )
      operateBilling(input.action, req.body);
    if (input.action === "sales") {
      const v = z
        .object({
          id: idSchema,
          version: z.number().int().nonnegative(),
          stage: z.enum(stages),
          memo: z.string().trim().max(2000),
        })
        .parse(req.body);
      store.editSales(v.id, v.version, v.stage, v.memo);
    }
    if (input.action === "notice") {
      requireIt(input.title && input.body, "件名と内容を入力してください。");
      store.addNotice(input.title, input.body);
    }
    if (input.action === "remove") store.removeNotice(input.id);
    if (input.action === "erase")
      store.removeContact(
        z
          .string()
          .regex(/^[\dA-F]{9}$/, "受付番号を確認してください。")
          .parse(input.id),
      );
    res.json({
      customers: store.customers(),
      contacts: store.contacts(),
      notices: store.notices(),
      config: store.billingConfig(),
      ledgers: store.ledgers(),
    });
  });
  app.use("/api", (_req, res) => {
    res.status(404).json({ message: "この操作は見つかりません。" });
  });
}
