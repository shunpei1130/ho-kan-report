import Database from "better-sqlite3";
import { AsyncLocalStorage } from "node:async_hooks";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { and, desc, eq, inArray, like, lt, notInArray, sql as part } from "drizzle-orm";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomBytes, createCipheriv, createDecipheriv, createHmac, scryptSync, timingSafeEqual } from "node:crypto";
import { deflateSync, inflateSync } from "node:zlib";
import {
  audit,
  activeOrders,
  tiers,
  stages,
  type SalesRecord,
  type Customer,
  type BillingConfig,
  type BillingView,
  type Ledger,
  branches,
  consents,
  dateAt,
  dateValid,
  days,
  helpdesk,
  isAdmin,
  memberships,
  normalizeBook,
  notices,
  organizations,
  originals,
  policy,
  readOnly,
  sessions,
  stamp,
  stations,
  usage,
  users,
  type AuditItem,
  type Book,
  type ConsentItem,
  type LogItem,
  type LogPage,
  type LogQuery,
  type Member,
  type Notice,
  type Profile,
  type Role,
  type State,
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
  (!cloud || (!!process.env.BLOB_READ_WRITE_TOKEN && /^[a-f0-9]{64}$/i.test(process.env.SHIORI_MASTER_KEY || "")));
function connect(source: string | Buffer) {
  const sql = new Database(source);
  if (!cloud) sql.pragma("journal_mode = WAL");
  // Overwrites deleted records with zeros instead of leaving them in unused pages.
  sql.pragma("secure_delete = ON");
  sql.pragma("foreign_keys = ON");
  sql.pragma("busy_timeout = 4000");
  sql.exec(
    "CREATE TABLE IF NOT EXISTS stations(id TEXT PRIMARY KEY,version INTEGER NOT NULL,join_key TEXT UNIQUE NOT NULL,data BLOB NOT NULL,demo_owner TEXT UNIQUE);" +
      "CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,station TEXT NOT NULL REFERENCES stations(id),login TEXT UNIQUE NOT NULL,hash TEXT NOT NULL,role TEXT NOT NULL,profile BLOB NOT NULL,enabled INTEGER NOT NULL);" +
      "CREATE TABLE IF NOT EXISTS originals(id TEXT PRIMARY KEY, station TEXT NOT NULL REFERENCES stations(id),bytes BLOB NOT NULL);" +
      "CREATE TABLE IF NOT EXISTS sessions(visitor TEXT PRIMARY KEY,user TEXT NOT NULL REFERENCES users(id),expires INTEGER NOT NULL,proof TEXT NOT NULL);" +
      "CREATE TABLE IF NOT EXISTS helpdesk(id TEXT PRIMARY KEY,payload BLOB NOT NULL);" +
      "CREATE INDEX IF NOT EXISTS members ON users(station);CREATE INDEX IF NOT EXISTS stored_files ON originals(station);" +
      "CREATE TABLE IF NOT EXISTS memberships(user TEXT NOT NULL REFERENCES users(id),station TEXT NOT NULL REFERENCES stations(id),role TEXT NOT NULL,enabled INTEGER NOT NULL,joined TEXT NOT NULL,PRIMARY KEY(user,station));" +
      "CREATE TABLE IF NOT EXISTS organizations(id TEXT PRIMARY KEY,data BLOB NOT NULL);" +
      "CREATE TABLE IF NOT EXISTS branches(station TEXT PRIMARY KEY REFERENCES stations(id),org TEXT NOT NULL REFERENCES organizations(id));" +
      "CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY AUTOINCREMENT,station TEXT NOT NULL,data BLOB NOT NULL);" +
      "CREATE TABLE IF NOT EXISTS consents(id INTEGER PRIMARY KEY AUTOINCREMENT,station TEXT NOT NULL,data BLOB NOT NULL);" +
      "CREATE TABLE IF NOT EXISTS notices(id TEXT PRIMARY KEY,data BLOB NOT NULL);" +
      "CREATE TABLE IF NOT EXISTS sales(station TEXT PRIMARY KEY REFERENCES stations(id) ON DELETE CASCADE,data BLOB NOT NULL);" +
      // Accounting records must not be cascade-deleted with a closed practice's working data.
      "CREATE TABLE IF NOT EXISTS billing_config(slot INTEGER PRIMARY KEY,data BLOB NOT NULL);" +
      "CREATE TABLE IF NOT EXISTS billing_ledgers(station TEXT PRIMARY KEY,data BLOB NOT NULL);" +
      "CREATE INDEX IF NOT EXISTS station_members ON memberships(station);CREATE INDEX IF NOT EXISTS org_branches ON branches(org);" +
      "CREATE INDEX IF NOT EXISTS audit_station ON audit(station);CREATE INDEX IF NOT EXISTS consent_station ON consents(station);",
  );
  // Additive upgrades for a database created by the previous version. They are safe to repeat,
  // and in the cloud they are only written back together with the next real change.
  if (!(sql.pragma("table_info(sessions)") as { name: string }[]).some((c) => c.name === "station"))
    sql.exec("ALTER TABLE sessions ADD COLUMN station TEXT");
  sql.exec(
    "INSERT INTO memberships(user,station,role,enabled,joined) SELECT id,station," +
      "CASE role WHEN '管理者' THEN '事業所管理者' WHEN '職員' THEN '看護師' ELSE role END,enabled,'' " +
      "FROM users WHERE id NOT IN (SELECT user FROM memberships)",
  );
  return { sql, db: drizzle(sql), base: changes(sql) };
}
function changes(sql: Database.Database) {
  return Number(sql.prepare("SELECT total_changes()").pluck().get());
}
type Open = (id: string) => Promise<Buffer | null>;
// The hosted version keeps originals apart from the records: "added" holds the ones that still
// have to be stored, and "open" gets a stored one.
type Connection = ReturnType<typeof connect> & { added?: Map<string, Buffer>; open?: Open };
const disk: Connection | null = local ? connect(local.dbpath) : null;
const scope = new AsyncLocalStorage<Connection>();
function connection() {
  const c = disk ?? scope.getStore();
  if (!c) throw new Error("No active storage context");
  return c;
}
const database = () => connection().db;
// Sorts by the time a row was added. Without it, a list can follow the random identifiers.
const oldest = part`rowid`;
export async function withSnapshot<T>(
  bytes: Buffer | null,
  open: Open,
  run: () => Promise<T>,
  save: (data: Buffer, added: Map<string, Buffer>) => Promise<void>,
) {
  if (!cloud || !configured) throw new Error("Cloud storage is not configured");
  const aad = "shiori/snapshot/v1",
    added = new Map<string, Buffer>();
  const c = { ...connect(bytes ? unpack(unlock(aad, bytes)) : ":memory:"), added, open };
  try {
    const result = await scope.run(c, run);
    if (changes(c.sql) > c.base) {
      const data = c.sql.serialize();
      if (data.length > 64 * 1024 * 1024) throw new Fail("検証用の保存容量を超えました。", 507);
      await save(lock(aad, deflateSync(data)), added);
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
// Compressed data always starts with "x", and a database never does.
const unpack = (data: Buffer) => (data[0] === 0x78 ? inflateSync(data) : data);
// The hosted version encrypts all records as one file. Inside it they are only marked instead of
// being encrypted a second time, because encrypted data cannot be compressed.
const mark = Buffer.from("shiori/plain/v1\n");
const cover = (id: string, data: Buffer) => (cloud ? Buffer.concat([mark, data]) : lock(id, data));
const uncover = (id: string, kept: Buffer) =>
  kept.subarray(0, mark.length).equals(mark) ? kept.subarray(mark.length) : unlock(id, kept);
const seal = (id: string, value: any) => cover(id, Buffer.from(JSON.stringify(value)));
const read = <T>(id: string, buf: Buffer): T => JSON.parse(uncover(id, buf).toString("utf8"));
export const securePassword = (pw: string, salt = randomBytes(16).toString("hex")) =>
  salt + "." + scryptSync(pw, salt, 32, { N: 32768, maxmem: 64 * 1024 * 1024 }).toString("hex");
export const verifyPassword = (pw: string, encoded: string) => {
  if (!encoded || !encoded.includes(".")) return false;
  const check = securePassword(pw, encoded.split(".")[0]);
  return check.length === encoded.length && timingSafeEqual(Buffer.from(check), Buffer.from(encoded));
};
export type User = typeof users.$inferSelect;
export type Org = typeof stations.$inferSelect;
export type Person = Profile & { recoveryHash?: string };
// The person behind a request, together with the practice open in that browser.
export type Actor = { id: string; name: string; station: string; role: Role; key: string };
export const profile = (user: User) => read<Person>("u/" + user.id, user.profile);
export function book(station: Org) {
  const b = normalizeBook(read("s/" + station.id, station.data));
  // Old self-selected test tiers never represented money. Preserve the trial and all records,
  // but never treat a simulated plan as an open-ended paid entitlement.
  if (!station.demoOwner && b.settings.tier && !b.paidThrough) {
    b.settings.tier = 0;
    b.settings.cycle = "月払い";
    delete b.cancelOn;
    delete b.trialUntil;
  }
  return b;
}
const cHash = (c: string) => lookup("code:" + c.replace(/[-\s]/g, "").toUpperCase());
const loginKey = (email: string) => lookup("email:" + email.trim().toLowerCase());
// The previous release only knows these three names and reads them from the users table.
const oldRole = (role: Role) => (role === "事業所管理者" ? "管理者" : role === "閲覧のみ" ? role : "職員");
const pageSize = 20;

function fromHistory({ at, actor, event }: LogItem): AuditItem {
  const pick = (rules: [RegExp, string][]) => rules.find(([r]) => r.test(event))?.[1] || "その他";
  return {
    at,
    user: "",
    name: actor,
    action: pick([
      [/ログイン/, "ログイン"],
      [/一括/, "取り込み"],
      [/出力|ダウンロード/, "出力"],
      [/閲覧/, "閲覧"],
      [/復元/, "復元"],
      [/ごみ箱|削除/, "削除"],
      [/登録|作成|追加|参加|発行/, "登録"],
      [/更新|変更|編集|保存|終了/, "更新"],
    ]),
    target: pick([
      [/テンプレート/, "テンプレート"],
      [/依頼/, "依頼文"],
      [/指示書|原本/, "指示書"],
      [/患者|メモ/, "患者"],
      [/プラン/, "プラン"],
      [/職員|権限/, "スタッフ"],
      [/事業所|参加コード|通知/, "事業所"],
      [/ログイン|パスワード|表示名|復旧/, "アカウント"],
    ]),
    detail: event,
  };
}
function paged<T extends { at: string; user: string; name: string }>(
  all: T[],
  q: LogQuery,
  match: (row: T) => boolean,
  size = pageSize,
): LogPage<T> {
  const users = new Map(all.map((r) => [r.user || r.name, r.name]));
  const rows = all.filter(
    (r) =>
      match(r) &&
      (!q.user || (r.user || r.name) === q.user) &&
      (!q.from || r.at.slice(0, 10) >= q.from) &&
      (!q.to || r.at.slice(0, 10) <= q.to),
  );
  const pages = Math.max(1, Math.ceil(rows.length / size)),
    page = Math.min(q.page || 1, pages);
  return {
    rows: rows.slice((page - 1) * size, page * size),
    count: rows.length,
    pages,
    page,
    users: Array.from(users, ([id, name]) => ({ id, name })),
  };
}

export const store = {
  atomic<T>(fn: () => T) {
    return connection().sql.transaction(fn).immediate() as T;
  },
  // ---- Practices ----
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
  addStation(id: string, b: Book, owner?: string) {
    b.touched = dateAt();
    database()
      .insert(stations)
      .values({ id, version: 1, joinKey: cHash(b.code), data: seal("s/" + id, b), demoOwner: owner || null })
      .run();
  },
  saveStation(st: Org, b: Book, bump = true) {
    b.touched = dateAt();
    const res = database()
      .update(stations)
      .set({ data: seal("s/" + st.id, b), joinKey: cHash(b.code), version: st.version + (bump ? 1 : 0) })
      .where(and(eq(stations.id, st.id), eq(stations.version, st.version)))
      .run();
    requireIt(res.changes === 1, "他の職員が変更しました。最新の状態に更新してからやり直してください。", 409);
  },
  // ---- People ----
  user(id: string) {
    return database().select().from(users).where(eq(users.id, id)).get();
  },
  byEmail(email: string) {
    return database()
      .select()
      .from(users)
      .where(eq(users.login, loginKey(email)))
      .get();
  },
  membership(user: string, station: string) {
    return database()
      .select()
      .from(memberships)
      .where(and(eq(memberships.user, user), eq(memberships.station, station)))
      .get();
  },
  membershipsOf(user: string) {
    return database().select().from(memberships).where(eq(memberships.user, user)).orderBy(oldest).all();
  },
  openStations(user: string) {
    return this.membershipsOf(user)
      .filter((m) => m.enabled)
      .flatMap((m) => {
        const st = this.station(m.station);
        const b = st && book(st);
        return st && b && !b.closed ? [{ id: st.id, name: b.settings.name, role: m.role as Role }] : [];
      });
  },
  members(station: string): Member[] {
    const st = this.station(station);
    const since = st ? book(st).createdAt : "";
    return database()
      .select()
      .from(memberships)
      .where(eq(memberships.station, station))
      .orderBy(oldest)
      .all()
      .map((m) => {
        const p = profile(this.user(m.user)!);
        const day = p.consent.slice(0, 10);
        return {
          id: m.user,
          name: p.name,
          email: p.email,
          role: m.role as Role,
          enabled: m.enabled,
          joined: m.joined || (dateValid(day) ? day : since),
        };
      })
      .sort((a, b) => a.joined.localeCompare(b.joined));
  },
  addUser(station: string, p: Person, hash: string, role: Role) {
    const id = uid();
    database()
      .insert(users)
      .values({
        id,
        station,
        login: loginKey(p.email),
        hash,
        profile: seal("u/" + id, p),
        role: oldRole(role),
        enabled: true,
      })
      .run();
    database().insert(memberships).values({ user: id, station, role, enabled: true, joined: dateAt() }).run();
    return this.user(id)!;
  },
  join(user: string, station: string, role: Role) {
    database().insert(memberships).values({ user, station, role, enabled: true, joined: dateAt() }).run();
  },
  setMember(user: string, station: string, change: { role?: Role; enabled?: boolean }) {
    database()
      .update(memberships)
      .set(change)
      .where(and(eq(memberships.user, user), eq(memberships.station, station)))
      .run();
    const { role, ...rest } = change;
    database()
      .update(users)
      .set({ ...rest, ...(role ? { role: oldRole(role) } : {}) })
      .where(and(eq(users.id, user), eq(users.station, station)))
      .run();
  },
  // An account without any practice is removed so the address can be registered again.
  leave(user: string, station: string) {
    database()
      .delete(memberships)
      .where(and(eq(memberships.user, user), eq(memberships.station, station)))
      .run();
    database()
      .update(sessions)
      .set({ station: null })
      .where(and(eq(sessions.user, user), eq(sessions.station, station)))
      .run();
    const rest = this.membershipsOf(user);
    if (!rest.length) {
      database().delete(sessions).where(eq(sessions.user, user)).run();
      database().delete(users).where(eq(users.id, user)).run();
      return;
    }
    database()
      .update(users)
      .set({ station: rest[0].station, role: oldRole(rest[0].role as Role), enabled: rest[0].enabled })
      .where(and(eq(users.id, user), eq(users.station, station)))
      .run();
  },
  update(id: string, changes: { profile?: Person; hash?: string }) {
    const { profile: p, ...rest } = changes;
    database()
      .update(users)
      .set({ ...rest, ...(p ? { profile: seal("u/" + id, p) } : {}) })
      .where(eq(users.id, id))
      .run();
  },
  // ---- Sessions ----
  login(key: string, user: string, station: string, hours = 12) {
    const row = { visitor: key, user, station, expires: Date.now() + hours * 3600000, proof: uid() };
    database().delete(sessions).where(lt(sessions.expires, Date.now())).run();
    database().insert(sessions).values(row).onConflictDoUpdate({ target: sessions.visitor, set: row }).run();
  },
  session(key: string): Actor | undefined {
    const row = database().select().from(sessions).where(eq(sessions.visitor, key)).get();
    if (!row || row.expires < Date.now()) return;
    const open = this.openStations(row.user);
    const at = open.find((s) => s.id === row.station) || open[0];
    if (!at) return;
    return { id: row.user, name: profile(this.user(row.user)!).name, station: at.id, role: at.role, key };
  },
  enter(key: string, station: string) {
    database().update(sessions).set({ station }).where(eq(sessions.visitor, key)).run();
  },
  logout(key: string) {
    database().delete(sessions).where(eq(sessions.visitor, key)).run();
  },
  logoutUser(user: string) {
    database().delete(sessions).where(eq(sessions.user, user)).run();
  },
  // ---- Originals ----
  putFile(station: string, id: string, body: Buffer) {
    const { sql, db, added } = connection(),
      name = "f/" + station + "/" + id,
      demo = !!this.station(station)?.demoOwner;
    // The size of an original that is kept apart stands in place of its content.
    const used = (where: string, ...values: string[]) =>
      sql
        .prepare(
          "SELECT TOTAL(CASE WHEN LENGTH(bytes) < 12 THEN CAST(bytes AS INTEGER) ELSE LENGTH(bytes) END) " +
            "FROM originals " +
            where,
        )
        .pluck()
        .get(...values) as number;
    requireIt(
      used("WHERE station = ?", station) + body.length <= (demo ? 10e6 : 300e6),
      demo
        ? "デモに保存できる原本は合計10MBまでです。"
        : "保存できる原本は1事業所あたり合計300MBまでです。使わない原本を、指示書の編集画面で外してください。",
      507,
    );
    requireIt(used("") + body.length <= 5e9, "検証版の保存容量を超えたため、原本を追加できません。", 507);
    let bytes = Buffer.from(String(body.length));
    // Short texts, like the papers of a demo, are quicker to save together with the records.
    if (added && body.length > 4096) added.set(id, lock(name, body));
    else bytes = cover(name, body);
    db.insert(originals).values({ id, station, bytes }).run();
  },
  async getFile(station: string, id: string) {
    const f = database()
      .select()
      .from(originals)
      .where(and(eq(originals.id, id), eq(originals.station, station)))
      .get();
    const bytes = f && f.bytes.length < 12 ? await connection().open?.(id) : f?.bytes;
    requireIt(bytes, "この原本を開けません。", 404);
    return uncover("f/" + station + "/" + id, bytes);
  },
  fileIds(station?: string) {
    return new Set(
      database()
        .select({ id: originals.id })
        .from(originals)
        .where(station ? eq(originals.station, station) : undefined)
        .all()
        .map((f) => f.id),
    );
  },
  removeFile(station: string, id: string) {
    database()
      .delete(originals)
      .where(and(eq(originals.id, id), eq(originals.station, station)))
      .run();
  },
  clearDemo(station: string) {
    requireIt(this.station(station)?.demoOwner, "デモ事業所のみ操作できます。");
    database().delete(originals).where(eq(originals.station, station)).run();
    database().delete(audit).where(eq(audit.station, station)).run();
  },
  // Removes what nobody can open any more: a demo unused for a week, and a practice closed for
  // 30 days. Everyone who could sign in to a closed practice has already left it.
  prune(now = Date.now()) {
    const today = dateAt(now),
      gone: string[] = [];
    // The practices of one demo are kept or removed together.
    const demos = new Map<string, { ids: string[]; last: string }>();
    for (const st of database().select().from(stations).all()) {
      const raw = read<Book>("s/" + st.id, st.data);
      const last = raw.touched || raw.history?.[0]?.at?.slice(0, 10) || raw.createdAt || raw.planStart || today;
      if (!st.demoOwner) {
        if (raw.closed && dateValid(last) && days(last, today) < -30) gone.push(st.id);
        continue;
      }
      const owner = st.demoOwner.split("/")[0],
        prev = demos.get(owner);
      demos.set(owner, {
        ids: [...(prev?.ids || []), st.id],
        last: prev && prev.last > last ? prev.last : last,
      });
    }
    for (const { ids, last } of Array.from(demos.values()))
      if (dateValid(last) && days(last, today) < -7) gone.push(...ids);
    database().delete(sessions).where(lt(sessions.expires, now)).run();
    if (!gone.length) return 0;
    const people = database().select().from(memberships).where(inArray(memberships.station, gone)).all();
    for (const m of people) this.leave(m.user, m.station);
    for (const table of [originals, audit, consents, branches])
      database().delete(table).where(inArray(table.station, gone)).run();
    for (const id of gone) {
      connection().sql.prepare("DELETE FROM sales WHERE station=?").run(id);
      const ledger = this.ledger(id);
      if (ledger) {
        ledger.account = "";
        ledger.config = 0;
        // Keep cohort counts without keeping contact details from unpaid, abandoned orders.
        for (const v of ledger.invoices) if (!v.paid) v.name = v.email = v.buyer = "";
        this.putLedger(ledger);
      }
    }
    database().delete(stations).where(inArray(stations.id, gone)).run();
    const used = database().select({ org: branches.org }).from(branches);
    database().delete(organizations).where(notInArray(organizations.id, used)).run();
    return gone.length;
  },
  // Rewrites the file without the removed records. VACUUM alone does not count as a change, so mark one.
  compact(removed: boolean) {
    const { sql } = connection();
    if (!removed && Number(sql.pragma("freelist_count", { simple: true })) < 64) return;
    sql.exec("VACUUM");
    sql.exec("UPDATE stations SET version = version WHERE id = (SELECT id FROM stations LIMIT 1)");
  },
  // ---- Audit and consent ----
  log(station: string, who: Pick<Actor, "id" | "name">, action: string, target: string, detail: string) {
    const item: AuditItem = { at: stamp(), user: who.id, name: who.name, action, target, detail };
    database()
      .insert(audit)
      .values({ station, data: seal("a/" + station, item) })
      .run();
  },
  audit(station: string, q: LogQuery, size?: number) {
    const rows = database()
      .select()
      .from(audit)
      .where(eq(audit.station, station))
      .orderBy(desc(audit.id))
      .all()
      .map((r) => read<AuditItem>("a/" + station, r.data));
    const earlier = book(this.station(station)!).history.map(fromHistory);
    return paged(
      [...rows, ...earlier],
      q,
      (r) => (!q.action || r.action === q.action) && (!q.target || r.target === q.target),
      size,
    );
  },
  agree(station: string, who: Pick<Actor, "id" | "name">, ip: string) {
    for (const kind of ["利用規約", "プライバシーポリシー"]) {
      const item: ConsentItem = { at: stamp(), user: who.id, name: who.name, kind, version: policy, ip };
      database()
        .insert(consents)
        .values({ station, data: seal("g/" + station, item) })
        .run();
    }
  },
  consents(station: string, q: LogQuery, size?: number) {
    const rows = database()
      .select()
      .from(consents)
      .where(eq(consents.station, station))
      .orderBy(desc(consents.id))
      .all()
      .map((r) => read<ConsentItem>("g/" + station, r.data));
    // The previous version kept only the time and version in each profile, without an address.
    const earlier = this.members(station)
      .map((m) => ({ m, p: profile(this.user(m.id)!) }))
      .filter(
        ({ m, p }) => dateValid(p.consent.slice(0, 10)) && !rows.some((r) => r.user === m.id && r.at <= p.consent),
      )
      .map(({ m, p }) => ({
        at: p.consent,
        user: m.id,
        name: m.name,
        kind: "利用規約",
        version: p.version,
        ip: "",
      }));
    return paged(
      [...rows, ...earlier].sort((a, b) => b.at.localeCompare(a.at)),
      q,
      (r) => !q.action || r.kind === q.action,
      size,
    );
  },
  // ---- Messages to and from the operator ----
  billingConfig(): BillingConfig | undefined {
    const data = connection().sql.prepare("SELECT data FROM billing_config WHERE slot=1").pluck().get() as
      Buffer | undefined;
    return data && read<BillingConfig>("issuer", data);
  },
  putConfig(v: BillingConfig) {
    connection()
      .sql.prepare(
        "INSERT INTO billing_config(slot,data) VALUES(1,?) ON CONFLICT(slot) DO UPDATE SET data=excluded.data",
      )
      .run(seal("issuer", v));
  },
  ledger(id: string): Ledger | undefined {
    const data = connection().sql.prepare("SELECT data FROM billing_ledgers WHERE station=?").pluck().get(id) as
      Buffer | undefined;
    return data && read<Ledger>("billing/" + id, data);
  },
  ledgers(): Ledger[] {
    const rows = connection().sql.prepare("SELECT station,data FROM billing_ledgers").all() as {
      station: string;
      data: Buffer;
    }[];
    return rows.map((r) => read<Ledger>("billing/" + r.station, r.data));
  },
  putLedger(v: Ledger) {
    connection()
      .sql.prepare(
        "INSERT INTO billing_ledgers(station,data) VALUES(?,?) ON CONFLICT(station) DO UPDATE SET data=excluded.data",
      )
      .run(v.station, seal("billing/" + v.station, v));
  },
  billingView(actor: Actor, existing?: Ledger): BillingView | undefined {
    if (!isAdmin(actor.role)) return;
    const l = existing ?? this.ledger(actor.station);
    if (!l || l.station !== actor.station || l.account !== actor.id) return;
    const config = this.billingConfig();
    const offer =
      config && config.version === l.config
        ? { seller: config.seller, version: config.version, seen: !!l.seenAt }
        : undefined;
    return { offer, declined: l.declined, invoices: l.invoices };
  },
  sales(id: string): SalesRecord {
    const data = connection().sql.prepare("SELECT data FROM sales WHERE station=?").pluck().get(id) as
      Buffer | undefined;
    return data ? read<SalesRecord>("sales/" + id, data) : {};
  },
  putSales(id: string, value: SalesRecord) {
    connection()
      .sql.prepare("INSERT INTO sales(station,data) VALUES(?,?) ON CONFLICT(station) DO UPDATE SET data=excluded.data")
      .run(id, seal("sales/" + id, value));
  },
  editSales(id: string, version: number, stage: Customer["stage"], memo: string) {
    const st = this.station(id);
    requireIt(st && !st.demoOwner && !book(st).closed, "対象の事業所が見つかりません。", 404);
    const record = this.sales(id);
    requireIt((record.version ?? 0) === version, "別の更新があります。一覧を更新してからやり直してください。", 409);
    this.putSales(id, { ...record, stage, memo, version: version + 1 });
  },
  customers(): Customer[] {
    const result: Customer[] = [];
    for (const st of database().select().from(stations).all()) {
      if (st.demoOwner) continue;
      const b = book(st);
      if (b.closed) continue;
      const { interest, stage = stages[0], memo = "", version = 0, lastDay = "" } = this.sales(st.id);
      const admins = this.members(st.id)
        .filter((m) => m.enabled && isAdmin(m.role))
        .map(({ id, name, email }) => ({ id, name, email }));
      const admin = admins[0];
      let last = lastDay || b.createdAt,
        logins = 0;
      for (const row of database().select({ data: audit.data }).from(audit).where(eq(audit.station, st.id)).all()) {
        const item = read<AuditItem>("a/" + st.id, row.data);
        if (item.user === "operator") continue;
        if (item.action === "ログイン") logins++;
        if (item.at.slice(0, 10) > last) last = item.at.slice(0, 10);
      }
      const counts = usage(b);
      result.push({
        id: st.id,
        name: b.settings.name,
        contact: interest?.name ?? admin?.name ?? "",
        email: interest?.email ?? admin?.email ?? "",
        admins,
        batchDays: b.batchUse?.days ?? 0,
        workConfirmed: b.workConfirmed,
        created: b.createdAt,
        trial: b.trialEnd,
        plan:
          tiers[b.settings.tier].name +
          (readOnly(b) ? "（期間終了）" : b.paidThrough ? "（" + b.paidThrough + "まで）" : ""),
        logins,
        last,
        patients: counts.patients,
        orders: activeOrders(b).length,
        ocr: counts.ocr,
        interest,
        stage,
        memo,
        version,
      });
    }
    return result.sort(
      (a, b) => (b.interest?.at ?? "").localeCompare(a.interest?.at ?? "") || b.last.localeCompare(a.last),
    );
  },
  contact(input: object) {
    const id = uid();
    database()
      .insert(helpdesk)
      .values({ id, payload: seal("c/" + id, { ...input, at: stamp() }) })
      .run();
    return id.slice(0, 9).toUpperCase();
  },
  contacts() {
    return database()
      .select()
      .from(helpdesk)
      .all()
      .map((r) => ({ ...read<Record<string, string>>("c/" + r.id, r.payload), id: r.id.slice(0, 9).toUpperCase() }))
      .sort((a: any, b: any) => String(b.at).localeCompare(String(a.at)));
  },
  removeContact(number: string) {
    database()
      .delete(helpdesk)
      .where(like(helpdesk.id, number.toLowerCase() + "%"))
      .run();
  },
  notices(): Notice[] {
    return database()
      .select()
      .from(notices)
      .all()
      .map((r) => read<Notice>("n/" + r.id, r.data))
      .sort((a, b) => b.at.localeCompare(a.at));
  },
  addNotice(title: string, body: string) {
    const id = uid();
    database()
      .insert(notices)
      .values({ id, data: seal("n/" + id, { id, at: stamp(), title, body }) })
      .run();
  },
  removeNotice(id: string) {
    database().delete(notices).where(eq(notices.id, id)).run();
  },
  // ---- Organization ----
  // Practices created before this feature form an organization of their own until one is saved.
  org(station: string) {
    const link = database().select().from(branches).where(eq(branches.station, station)).get();
    const row = link && database().select().from(organizations).where(eq(organizations.id, link.org)).get();
    const own = book(this.station(station)!);
    if (!row) return { id: station, name: own.settings.name, createdAt: own.createdAt, saved: false };
    return { id: row.id, saved: true, ...read<{ name: string; createdAt: string }>("o/" + row.id, row.data) };
  },
  saveOrg(station: string, name?: string) {
    const org = this.org(station);
    const data = seal("o/" + org.id, { name: name || org.name, createdAt: org.createdAt });
    if (org.saved) database().update(organizations).set({ data }).where(eq(organizations.id, org.id)).run();
    else {
      database().insert(organizations).values({ id: org.id, data }).run();
      database().insert(branches).values({ station, org: org.id }).run();
    }
    return org.id;
  },
  addBranch(org: string, station: string) {
    database().insert(branches).values({ org, station }).run();
  },
  branches(station: string) {
    const org = this.org(station);
    if (!org.saved) return [station];
    return database()
      .select({ station: branches.station })
      .from(branches)
      .where(eq(branches.org, org.id))
      .orderBy(oldest)
      .all()
      .map((r) => r.station);
  },
  state(actor: Actor): State {
    const st = this.station(actor.station);
    const row = this.user(actor.id);
    requireIt(st && row, "ログインし直してください。", 401);
    const b = book(st),
      p = profile(row),
      admin = isAdmin(actor.role),
      today = dateAt();
    const members = this.members(st.id);
    const mine = this.openStations(actor.id);
    const { saved: _saved, ...org } = this.org(st.id);
    const sales = st.demoOwner ? {} : this.sales(st.id);
    const ledger = admin && !st.demoOwner ? this.ledger(st.id) : undefined;
    if (!st.demoOwner && sales.lastDay !== today) this.putSales(st.id, { ...sales, lastDay: today });
    return {
      interest: admin ? sales.interest : undefined,
      billing: ledger ? this.billingView(actor, ledger) : undefined,
      managedBilling: !!ledger,
      paidThrough: b.paidThrough,
      batches: b.batches ?? [],
      workConfirmed: admin ? b.workConfirmed : undefined,
      settings: b.settings,
      code: admin ? b.code : "",
      createdAt: b.createdAt,
      patients: b.patients,
      orders: b.orders,
      kinds: b.kinds,
      templates: b.templates,
      requests: b.requests,
      invites: admin ? b.invites.filter((i) => i.until >= today).map(({ key: _key, ...i }) => i) : [],
      backups: admin ? b.backups : [],
      trialEnd: b.trialEnd,
      planStart: b.planStart,
      cancelOn: b.cancelOn,
      trialUntil: b.trialUntil,
      trialRedeemed: b.trialRedeemed,
      revision: st.version,
      station: st.id,
      me: { ...members.find((m) => m.id === actor.id)!, method: p.method, version: p.version },
      members: members.map((m) => (admin || m.id === actor.id ? m : { ...m, email: "" })),
      mine,
      org: admin
        ? {
            ...org,
            stations: this.branches(st.id).flatMap((id) => {
              const other = this.station(id);
              const data = other && book(other);
              if (!data || data.closed) return [];
              const manages = isAdmin(mine.find((s) => s.id === id)?.role || "");
              return [
                {
                  id,
                  name: data.settings.name,
                  address: data.settings.address,
                  code: manages ? data.code : "",
                  people: manages ? this.members(id) : [],
                },
              ];
            }),
          }
        : null,
      notices: this.notices(),
      usage: usage(b, today),
      locked: readOnly(b, today),
      demo: !!st.demoOwner,
      today,
    };
  },
};
