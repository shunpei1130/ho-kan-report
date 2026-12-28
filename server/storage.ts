import Database from "better-sqlite3";
import { AsyncLocalStorage } from "node:async_hooks";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { eq, and, lt } from "drizzle-orm";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  randomBytes,
  createCipheriv,
  createDecipheriv,
  createHmac,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import {
  users,
  sessions,
  stations,
  originals,
  helpdesk,
  stamp,
  dateAt,
  type Profile,
  type Book,
  type Role,
  type State,
  type Member,
} from "@shared/schema";

export class Fail extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}
export function requireIt(value: unknown, message: string, status = 400): asserts value {
  if (!value) throw new Fail(message, status);
}
export const cloud = process.env.VERCEL === "1";
function localKey() {
  const dir = process.env.SHIORI_DATA_DIR || join(process.cwd(), ".private");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const keyPath = join(dir, ".book-key");
  const dbpath = join(dir, "practice.db");
  if (!existsSync(keyPath)) {
    if (existsSync(dbpath))
      throw new Error("The private data key is unavailable. Restore it before reopening the book.");
    writeFileSync(keyPath, randomBytes(32), { mode: 0o600, flag: "wx" });
  }
  return { master: readFileSync(keyPath), dbpath };
}
const local = cloud ? null : localKey();
const master = local?.master ?? Buffer.from(process.env.SHIORI_MASTER_KEY || "", "hex");
export const configured =
  master.length === 32 &&
  (!cloud ||
    (!!process.env.BLOB_READ_WRITE_TOKEN && /^[a-f0-9]{64}$/i.test(process.env.SHIORI_MASTER_KEY || "")));
function connect(source: string | Buffer) {
  const sql = new Database(source);
  if (!cloud) sql.pragma("journal_mode = WAL");
  sql.pragma("foreign_keys = ON");
  sql.pragma("busy_timeout = 4000");
  sql.exec(
    "CREATE TABLE IF NOT EXISTS stations(id TEXT PRIMARY KEY,version INTEGER NOT NULL,join_key TEXT UNIQUE NOT NULL,data BLOB NOT NULL,demo_owner TEXT UNIQUE);" +
      "CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,station TEXT NOT NULL REFERENCES stations(id),login TEXT UNIQUE NOT NULL,hash TEXT NOT NULL,role TEXT NOT NULL,profile BLOB NOT NULL,enabled INTEGER NOT NULL);" +
      "CREATE TABLE IF NOT EXISTS originals(id TEXT PRIMARY KEY, station TEXT NOT NULL REFERENCES stations(id),bytes BLOB NOT NULL);" +
      "CREATE TABLE IF NOT EXISTS sessions(visitor TEXT PRIMARY KEY,user TEXT NOT NULL REFERENCES users(id),expires INTEGER NOT NULL,proof TEXT NOT NULL);" +
      "CREATE TABLE IF NOT EXISTS helpdesk(id TEXT PRIMARY KEY,payload BLOB NOT NULL);" +
      "CREATE INDEX IF NOT EXISTS members ON users(station);CREATE INDEX IF NOT EXISTS stored_files ON originals(station);",
  );
  return { sql, db: drizzle(sql) };
}
const disk = local ? connect(local.dbpath) : null;
const scope = new AsyncLocalStorage<ReturnType<typeof connect>>();
function connection() {
  const c = disk ?? scope.getStore();
  if (!c) throw new Error("No active storage context");
  return c;
}
const database = () => connection().db;
export async function withSnapshot<T>(
  bytes: Buffer | null,
  run: () => Promise<T>,
  save: (data: Buffer) => Promise<void>,
) {
  if (!cloud || !configured) throw new Error("Cloud storage is not configured");
  const aad = "shiori/snapshot/v1";
  const c = connect(bytes ? unlock(aad, bytes) : ":memory:");
  try {
    const result = await scope.run(c, run);
    if (Number(c.sql.prepare("SELECT total_changes()").pluck().get()) > 0) {
      const data = c.sql.serialize();
      if (data.length > 64 * 1024 * 1024) throw new Fail("検証用の保存容量を超えました。", 507);
      await save(lock(aad, data));
    }
    return result;
  } finally {
    c.sql.close();
  }
}
export const uid = () => randomBytes(15).toString("hex");
export const makeCode = () =>
  randomBytes(7)
    .toString("hex")
    .toUpperCase()
    .match(/.{1,5}/g)!
    .join("-");
export const lookup = (v: string) => createHmac("sha256", master).update(v, "utf8").digest("hex");
function lock(aad: string, plain: Buffer) {
  const iv = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", master, iv);
  cipher.setAAD(Buffer.from(aad));
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]);
}
function unlock(aad: string, coded: Buffer) {
  const dec = createDecipheriv("aes-256-gcm", master, coded.subarray(0, 12));
  dec.setAAD(Buffer.from(aad));
  dec.setAuthTag(coded.subarray(12, 28));
  return Buffer.concat([dec.update(coded.subarray(28)), dec.final()]);
}
const seal = (id: string, value: any) => lock(id, Buffer.from(JSON.stringify(value)));
const read = <T>(id: string, buf: Buffer): T => JSON.parse(unlock(id, buf).toString("utf8"));
export const securePassword = (pw: string, salt = randomBytes(16).toString("hex")) =>
  salt + "." + scryptSync(pw, salt, 32, { N: 32768, maxmem: 64 * 1024 * 1024 }).toString("hex");
export const verifyPassword = (pw: string, encoded: string) => {
  if (!encoded || !encoded.includes(".")) return false;
  const check = securePassword(pw, encoded.split(".")[0]);
  return check.length === encoded.length && timingSafeEqual(Buffer.from(check), Buffer.from(encoded));
};
export type Account = typeof users.$inferSelect;
export type Org = typeof stations.$inferSelect;
export type Person = Profile & { recoveryHash?: string };
export const profile = (account: Account) => read<Person>("u/" + account.id, account.profile);
export const book = (station: Org) => read<Book>("s/" + station.id, station.data);
export const log = (b: Book, actor: string, event: string) => {
  b.history.unshift({ actor, event, at: stamp() });
  b.history = b.history.slice(0, 500);
};
const cHash = (c: string) => lookup("code:" + c.replace(/[-\s]/g, "").toUpperCase());
const loginKey = (email: string) => lookup("email:" + email.trim().toLowerCase());
const decodeMember = (a: Account): Member => {
  const p = profile(a);
  return {
    id: a.id,
    name: p.name,
    email: p.email,
    consent: p.consent,
    version: p.version,
    method: p.method,
    enabled: a.enabled,
    role: a.role as Role,
  };
};
export const store = {
  atomic<T>(fn: () => T) {
    return connection().sql.transaction(fn).immediate() as T;
  },
  station(id: string) {
    return database().select().from(stations).where(eq(stations.id, id)).get();
  },
  byCode(code: string) {
    return database()
      .select()
      .from(stations)
      .where(eq(stations.joinKey, cHash(code)))
      .get();
  },
  demo(owner: string) {
    return database().select().from(stations).where(eq(stations.demoOwner, owner)).get();
  },
  allOrgIds() {
    return database().select({ id: stations.id }).from(stations).all();
  },
  addOrg(id: string, b: Book, owner?: string) {
    database()
      .insert(stations)
      .values({ id, version: 1, joinKey: cHash(b.code), data: seal("s/" + id, b), demoOwner: owner || null })
      .run();
  },
  saveOrg(st: Org, b: Book, bump = true) {
    const res = database()
      .update(stations)
      .set({ data: seal("s/" + st.id, b), joinKey: cHash(b.code), version: st.version + (bump ? 1 : 0) })
      .where(and(eq(stations.id, st.id), eq(stations.version, st.version)))
      .run();
    requireIt(res.changes === 1, "他の職員が変更しました。最新の状態に更新してからやり直してください。", 409);
  },
  member(id: string) {
    return database().select().from(users).where(eq(users.id, id)).get();
  },
  byEmail(email: string) {
    return database()
      .select()
      .from(users)
      .where(eq(users.login, loginKey(email)))
      .get();
  },
  members(station: string) {
    return database().select().from(users).where(eq(users.station, station)).all();
  },
  addUser(station: string, p: Person, hash: string, role: Role, enabled = true) {
    const id = uid();
    database()
      .insert(users)
      .values({ id, station, login: loginKey(p.email), hash, profile: seal("u/" + id, p), role, enabled })
      .run();
    return this.member(id)!;
  },
  update(id: string, changes: { profile?: Person; hash?: string; enabled?: boolean; role?: Role }) {
    const { profile: p, ...rest } = changes;
    database()
      .update(users)
      .set({ ...rest, ...(p ? { profile: seal("u/" + id, p) } : {}) })
      .where(eq(users.id, id))
      .run();
  },
  login(visitor: string, account: Account) {
    const exp = Date.now() + 12 * 3600 * 1000,
      proof = lookup("proof:" + uid());
    const row = { visitor, user: account.id, expires: exp, proof };
    database().delete(sessions).where(lt(sessions.expires, Date.now())).run();
    database().insert(sessions).values(row).onConflictDoUpdate({ target: sessions.visitor, set: row }).run();
    return proof;
  },
  session(visitor: string, proof?: string) {
    const row = database().select().from(sessions).where(eq(sessions.visitor, visitor)).get();
    if (!row || row.expires < Date.now() || (proof !== undefined && proof !== row.proof)) return;
    const a = this.member(row.user);
    if (!a?.enabled) return;
    return { a, proof: row.proof };
  },
  logout(visitor: string) {
    database().delete(sessions).where(eq(sessions.visitor, visitor)).run();
  },
  logoutUser(user: string) {
    database().delete(sessions).where(eq(sessions.user, user)).run();
  },
  putFile(station: string, id: string, body: Buffer) {
    database()
      .insert(originals)
      .values({ id, station, bytes: lock("f/" + station + "/" + id, body) })
      .run();
  },
  getFile(station: string, id: string) {
    const f = database()
      .select()
      .from(originals)
      .where(and(eq(originals.id, id), eq(originals.station, station)))
      .get();
    requireIt(f, "この原本を開けません。", 404);
    return unlock("f/" + station + "/" + id, f.bytes);
  },
  removeFile(station: string, id: string) {
    database()
      .delete(originals)
      .where(and(eq(originals.id, id), eq(originals.station, station)))
      .run();
  },
  clearDemoFiles(station: string) {
    requireIt(this.station(station)?.demoOwner, "デモ事業所のみ操作できます。");
    database().delete(originals).where(eq(originals.station, station)).run();
  },
  contact(input: object) {
    const id = uid();
    database()
      .insert(helpdesk)
      .values({ id, payload: seal("c/" + id, { ...input, at: stamp() }) })
      .run();
    return id.slice(0, 9).toUpperCase();
  },
  state(id: string, mailReady: boolean): State {
    const a = this.member(id);
    requireIt(a && a.enabled, "ログインし直してください。", 401);
    const st = this.station(a.station)!;
    const b = book(st);
    const me = decodeMember(a);
    const admin = a.role === "管理者";
    const members = this.members(st.id).map((m) => {
      const p = decodeMember(m);
      if (!admin && m.id !== id) return { ...p, email: "", consent: "", version: "" };
      return p;
    });
    if (!admin) {
      b.code = "";
      b.history = [];
      b.outbox = [];
      b.settings.emails = [];
    }
    return {
      ...b,
      me,
      org: st.id,
      revision: st.version,
      seen: profile(a).seen || [],
      members,
      mailReady: !st.demoOwner && mailReady,
      demo: !!st.demoOwner,
      today: dateAt(),
    };
  },
};
