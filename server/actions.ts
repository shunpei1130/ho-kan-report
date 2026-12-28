import { z } from "zod";
import {
  assignableRoles,
  batchInput,
  cautions,
  dateAt,
  inviteInput,
  isAdmin,
  joinName,
  kindInput,
  kindOf,
  longDate,
  mayDelete,
  mayEdit,
  memoKinds,
  orderInput,
  patientInput,
  keptPatient,
  patientStates,
  policy,
  readOnly,
  requestInput,
  requestStates,
  shift,
  stamp,
  stationInput,
  templateInput,
  tiers,
  type Book,
  type Invite,
  type Order,
  type Original,
  type Patient,
  type PatientInput,
  type Request,
  type State,
  type Template,
} from "@shared/schema";
import {
  book,
  Fail,
  lookup,
  makeCode,
  profile,
  requireIt,
  securePassword,
  store,
  uid,
  verifyPassword,
  type Actor,
  type Org,
} from "./storage";
import { addColleagues, newBook, seed } from "./demo";
import { inspect, type Binary } from "./files";
import { applyPromo, changeCancellation, requireOrders, requirePatients, selectPlan } from "./plans";
import { decline, issue, withdrawInvoice } from "./billing";
import { isPending, workload } from "@shared/billing";

const idText = z.string().min(1).max(80);
const idList = z.array(idText).min(1, "対象を選択してください。").max(500);
const yes = z.boolean();
const roleChoice = z.enum(assignableRoles, "役割を選択してください。");

type Result = {
  id?: string;
  ids?: string[];
  code?: string;
  link?: string;
  info?: string;
  signedOut?: boolean;
};
type Context = {
  b: Book;
  st: Org;
  actor: Actor;
  data: any;
  files: Binary[];
  out: Result;
  note: (action: string, target: string, detail: string) => void;
};
type Handler = {
  who: "any" | "edit" | "delete" | "admin";
  // Still available after the free period has ended.
  always?: boolean;
  // Does not depend on the version of the record book the browser has loaded.
  loose?: boolean;
  run: (c: Context) => void;
};

export function findPatient(b: Book, key: string, deleted = false) {
  const p = b.patients.find((x) => x.id === key && (deleted || !x.deleted));
  requireIt(p, "患者が見つかりません。", 404);
  return p;
}
export function findOrder(b: Book, key: string, deleted = false) {
  const o = b.orders.find((x) => x.id === key && (deleted || !x.deleted));
  requireIt(o, "指示書が見つかりません。", 404);
  findPatient(b, o.patient, deleted);
  return o;
}
const names = (list: { name: string }[]) =>
  list
    .slice(0, 5)
    .map((x) => x.name)
    .join("、") + (list.length > 5 ? " ほか" + (list.length - 5) + "件" : "");
const orderTitle = (b: Book, o: Order) =>
  (b.patients.find((p) => p.id === o.patient)?.name || "") + "／" + kindOf(b.kinds, o.kind).name;

function savePatient(b: Book, value: PatientInput) {
  requireIt(value.birth <= dateAt(), "生年月日が未来の日付になっています。");
  const name = joinName(value.last, value.first),
    kana = joinName(value.lastKana, value.firstKana);
  if (value.id) return Object.assign(findPatient(b, value.id), value, { name, kana });
  const p: Patient = { ...value, id: uid(), name, kana, deleted: false, memos: [], createdAt: stamp() };
  b.patients.push(p);
  return p;
}
function saveOrder(b: Book, value: z.infer<typeof orderInput>, by: string) {
  requireIt(!value.end || value.start <= value.end, "指示終了日は開始日以降にしてください。");
  findPatient(b, value.patient);
  const kind = b.kinds.find((k) => k.id === value.kind);
  requireIt(kind, "指示書種類を選択してください。");
  value.issued ||= value.start;
  if (value.id) {
    const o = findOrder(b, value.id);
    requireIt(!kind.deleted || o.kind === kind.id, "指示書種類を選択し直してください。");
    return Object.assign(o, value);
  }
  requireIt(!kind.deleted, "指示書種類を選択し直してください。");
  const o: Order = {
    ...value,
    id: uid(),
    closed: false,
    deleted: false,
    files: [],
    createdAt: stamp(),
    createdBy: by,
  };
  b.orders.unshift(o);
  return o;
}
function storeFiles(station: string, o: Order, files: Binary[]) {
  requireIt(o.files.length + files.length <= 40, "1件の指示書に保存できる原本は40ファイルまでです。");
  for (const f of files) store.putFile(station, f.meta.id, f.body);
  return files.map((f) => f.meta);
}
// "new:0" points at the first uploaded file, and any other entry at one saved before.
// A saved file missing from the list was removed on screen.
function arrange(station: string, o: Order, added: Original[], order: unknown) {
  if (order === undefined) {
    o.files.push(...added);
    return;
  }
  const next = z
    .array(z.string().max(80))
    .max(40)
    .parse(order)
    .map((key) => (key.startsWith("new:") ? added[Number(key.slice(4))] : o.files.find((f) => f.id === key)));
  requireIt(
    next.every(Boolean) && new Set(next).size === next.length && added.every((f) => next.includes(f)),
    "原本の並び順を確認してください。",
  );
  for (const f of o.files) if (!next.includes(f)) store.removeFile(station, f.id);
  o.files = next as Original[];
}
function invite(c: Context, email: string, role: Invite["role"], name: string, previous?: string) {
  const { b, st, actor, out } = c;
  requireIt(
    !store.members(st.id).some((m) => m.email.toLowerCase() === email),
    "このメールアドレスのスタッフは登録済みです。",
    409,
  );
  const secret = uid() + uid();
  b.invites = b.invites.filter((i) => i.id !== previous && i.email !== email && i.until >= dateAt());
  requireIt(b.invites.length < 50, "招待中のスタッフが多すぎます。不要な招待を取り消してください。");
  b.invites.push({
    id: uid(),
    name,
    email,
    role,
    at: stamp(),
    until: shift(dateAt(), 7),
    by: actor.name,
    key: lookup("invite:" + secret),
  });
  out.link = "/invite/" + st.id + "-" + secret;
}

const backupInput = z.object({
  app: z.literal("訪看しおり", "訪看しおりのバックアップファイルを選択してください。"),
  patients: z.array(z.record(z.string(), z.any())).max(5000),
  orders: z.array(z.record(z.string(), z.any())).max(20000),
  requests: z.array(z.record(z.string(), z.any())).max(20000).default([]),
  templates: z.array(z.record(z.string(), z.any())).max(500).default([]),
  kinds: z.array(z.record(z.string(), z.any())).max(200).default([]),
});
function restore({ b, st, data, note, out }: Context) {
  const input = backupInput.parse(data.backup);
  const text = z.string().max(3000).catch("");
  const at = z.string().max(20).catch(stamp());
  const tally = { added: 0, updated: 0 };
  // Existing entries with the same ID are overwritten and all others stay untouched.
  function merge<T extends { id: string | number }>(list: T[], next: T) {
    const i = list.findIndex((x) => x.id === next.id);
    if (i >= 0) list[i] = next;
    else list.push(next);
    tally[i >= 0 ? "updated" : "added"]++;
  }
  function each(label: string, rows: Record<string, any>[], run: (row: Record<string, any>) => void) {
    rows.forEach((row, i) => {
      try {
        run(row);
      } catch (e) {
        const reason = e instanceof z.ZodError ? e.issues[0].message : e instanceof Fail ? e.message : "";
        throw new Fail(`${label}の${i + 1}件目を読み込めません。${/[ぁ-ん]/.test(reason) ? reason : ""}`);
      }
    });
  }
  each("指示書種類", input.kinds, (row) => {
    const k = kindInput.parse(row);
    requireIt(k.id >= 0, "番号を確認してください。");
    merge(b.kinds, { ...k, ...(row.deleted === true ? { deleted: true } : {}) });
  });
  requireIt(
    b.kinds.some((k) => !k.deleted),
    "指示書種類がすべて削除済みのため、読み込めません。",
  );
  each("テンプレート", input.templates, (row) => {
    const t = templateInput.parse(row);
    idText.parse(t.id);
    merge<Template>(b.templates, { ...t, ...(row.standard === true ? { standard: true } : {}) });
  });
  // A backup from another station can bring a second default template.
  const main = b.templates.find((t) => t.standard);
  for (const t of b.templates) if (t !== main) delete t.standard;
  each("患者", input.patients, (row) => {
    const p = keptPatient.parse(row);
    idText.parse(p.id);
    requireIt(p.last || p.first, "氏名がありません。");
    merge<Patient>(b.patients, {
      ...p,
      name: joinName(p.last, p.first),
      kana: joinName(p.lastKana, p.firstKana),
      deleted: row.deleted === true,
      createdAt: at.parse(row.createdAt),
      memos: z
        .array(
          z.object({
            id: idText,
            body: z.string().max(3000),
            category: z.enum(memoKinds),
            at: z.string().max(20),
            author: z.string().max(100),
          }),
        )
        .catch([])
        .parse(row.memos),
    });
  });
  const stored = store.fileIds(st.id),
    known = new Map(b.orders.flatMap((o) => o.files.map((f) => [f.id, f] as const)));
  each("指示書", input.orders, (row) => {
    const o = orderInput.parse(row);
    idText.parse(o.id);
    findPatient(b, o.patient, true);
    requireIt(
      b.kinds.some((k) => k.id === o.kind),
      "指示書種類がありません。",
    );
    // Originals are not part of the file, so only ones still kept here can be linked.
    const files = z
      .array(z.object({ id: z.string() }))
      .catch([])
      .parse(row.files)
      .flatMap((f) => (stored.has(f.id) && known.has(f.id) ? [known.get(f.id)!] : []));
    const current = b.orders.find((x) => x.id === o.id);
    merge<Order>(b.orders, {
      ...o,
      files: current?.files.length ? current.files : files,
      closed: row.closed === true,
      deleted: row.deleted === true,
      createdAt: at.parse(row.createdAt),
      createdBy: text.parse(row.createdBy),
    });
  });
  each("依頼文", input.requests, (row) => {
    const r = requestInput.extend({ template: z.string().max(80) }).parse(row);
    idText.parse(r.id);
    const p = findPatient(b, r.patient, true);
    merge<Request>(b.requests, {
      ...r,
      status: z.enum(requestStates).catch("作成済み").parse(row.status),
      createdAt: at.parse(row.createdAt),
      createdBy: text.parse(row.createdBy),
      patientName: text.parse(row.patientName) || p.name,
      birth: text.parse(row.birth) || p.birth,
      note: text.parse(row.note),
      station: z
        .object({
          name: z.string().max(200),
          address: z.string().max(500),
          phone: z.string().max(200),
          fax: z.string().max(200),
          email: z.string().max(200),
        })
        .catch(snapshot(b))
        .parse(row.station),
    });
  });
  requirePatients(b, 0);
  const detail = `追加${tally.added}件・更新${tally.updated}件`;
  b.backups.unshift({
    id: uid(),
    at: stamp(),
    kind: "JSONインポート",
    file: z.string().max(200).catch("").parse(data.file),
    by: out.info || "",
    detail,
  });
  b.backups = b.backups.slice(0, 100);
  out.info = "データを復元しました（" + detail + "）。";
  note("取り込み", "データ", "JSONバックアップから復元（" + detail + "）");
}
const snapshot = ({ settings: s }: Book) => ({
  name: s.name,
  address: s.address,
  phone: s.phone,
  fax: s.fax,
  email: s.email || "",
});

const handlers: Record<string, Handler> = {
  // ---- Patients ----
  "patient.save": {
    who: "edit",
    run({ b, data, out, note }) {
      const v = patientInput.parse(data.value);
      if (!v.id) requirePatients(b, 1);
      const p = savePatient(b, v);
      out.id = p.id;
      note(v.id ? "更新" : "登録", "患者", p.name);
    },
  },
  "patient.import": {
    who: "edit",
    run({ b, data, out, note }) {
      const rows = z.array(patientInput).min(1).max(500).parse(data.rows);
      requirePatients(b, rows.length);
      out.ids = rows.map((v) => savePatient(b, { ...v, id: "" }).id);
      note("取り込み", "患者", "CSVから" + rows.length + "名を登録");
    },
  },
  "patient.delete": {
    who: "delete",
    run({ b, data, note }) {
      const list = idList.parse(data.ids).map((id) => findPatient(b, id));
      for (const p of list) p.deleted = true;
      note("削除", "患者", names(list));
    },
  },
  "patient.restore": {
    who: "delete",
    run({ b, data, note }) {
      const list = idList.parse(data.ids).map((id) => findPatient(b, id, true));
      requireIt(!list.some((p) => p.mergedInto), "統合した患者は復元できません。");
      requirePatients(b, list.filter((p) => p.deleted).length);
      for (const p of list) p.deleted = false;
      note("復元", "患者", names(list));
    },
  },
  "patient.status": {
    who: "edit",
    run({ b, data, note }) {
      const p = findPatient(b, idText.parse(data.id));
      p.status = z.enum(patientStates).parse(data.status);
      note("更新", "患者", p.name + "の状態を「" + p.status + "」に変更");
    },
  },
  memo: {
    who: "edit",
    run({ b, data, actor, out, note }) {
      const p = findPatient(b, idText.parse(data.patient));
      const at = p.memos.findIndex((m) => m.id === data.id);
      requireIt(!data.id || at >= 0, "メモが見つかりません。", 404);
      if (data.remove === true) {
        requireIt(mayDelete(actor.role), "メモを削除する権限がありません。", 403);
        requireIt(at >= 0, "削除するメモを選択してください。");
        p.memos.splice(at, 1);
        note("削除", "患者", p.name + "のメモ");
        return;
      }
      const memo = {
        id: at >= 0 ? String(data.id) : uid(),
        body: z.string().trim().min(1, "メモを入力してください。").max(3000).parse(data.body),
        category: z.enum(memoKinds).parse(data.category),
        at: stamp(),
        author: actor.name,
      };
      if (at >= 0) p.memos.splice(at, 1);
      p.memos.unshift(memo);
      out.id = memo.id;
      note(at >= 0 ? "更新" : "登録", "患者", p.name + "のメモ");
    },
  },
  "patient.merge": {
    who: "admin",
    run({ b, data, note, out }) {
      const from = findPatient(b, idText.parse(data.from)),
        to = findPatient(b, idText.parse(data.to));
      requireIt(from.id !== to.id, "統合元と統合先には、別の患者を選択してください。");
      for (const o of b.orders) if (o.patient === from.id) o.patient = to.id;
      for (const r of b.requests) if (r.patient === from.id) r.patient = to.id;
      to.memos = [...to.memos, ...from.memos].sort((x, y) => y.at.localeCompare(x.at));
      from.memos = [];
      // Blank items are filled from the merged record. The parts of a name only move together.
      const target = to as Record<string, any>,
        kept = ["id", "mergedInto", "last", "first", "lastKana", "firstKana"];
      if (!to.kana) Object.assign(to, { lastKana: from.lastKana, firstKana: from.firstKana });
      for (const [key, value] of Object.entries(from))
        if (typeof value === "string" && value && target[key] === "" && !kept.includes(key)) target[key] = value;
      if (to.sex === "未回答") to.sex = from.sex;
      from.deleted = true;
      from.mergedInto = to.id;
      out.id = to.id;
      note("統合", "患者", from.name + "（統合元）を" + to.name + "（統合先）に統合");
    },
  },
  // ---- Instructions ----
  "order.save": {
    who: "edit",
    run({ b, st, data, files, actor, out, note }) {
      const v = orderInput.parse(data.value);
      requireIt(v.end || v.id, "指示終了日を入力してください。");
      if (!v.id) requireOrders(b, 1);
      const o = saveOrder(b, v, actor.name);
      arrange(st.id, o, storeFiles(st.id, o, files), data.arrange);
      out.id = o.id;
      const over = cautions(o, b).length ? "（期間または件数の注意あり）" : "";
      note(v.id ? "更新" : "登録", "指示書", orderTitle(b, o) + over);
    },
  },
  "order.attach": {
    who: "edit",
    run({ b, st, data, files, out, note }) {
      const o = findOrder(b, idText.parse(data.id));
      requireIt(files.length, "追加する原本を選択してください。");
      arrange(st.id, o, storeFiles(st.id, o, files), data.arrange);
      out.id = o.id;
      note("更新", "指示書", orderTitle(b, o) + "に原本を" + files.length + "件追加");
    },
  },
  "order.import": {
    who: "edit",
    run({ b, data, actor, out, note }) {
      const rows = z.array(orderInput).min(1).max(500).parse(data.rows);
      requireOrders(b, rows.length);
      out.ids = rows.map((v) => saveOrder(b, { ...v, id: "" }, actor.name).id);
      note("取り込み", "指示書", "CSVから" + rows.length + "件を登録");
    },
  },
  "order.delete": {
    who: "delete",
    run({ b, data, note }) {
      const o = findOrder(b, idText.parse(data.id));
      o.deleted = true;
      note("削除", "指示書", orderTitle(b, o));
    },
  },
  "order.restore": {
    who: "delete",
    run({ b, data, note }) {
      const o = findOrder(b, idText.parse(data.id), true);
      findPatient(b, o.patient);
      o.deleted = false;
      note("復元", "指示書", orderTitle(b, o));
    },
  },
  "order.close": {
    who: "edit",
    run({ b, data, note }) {
      const o = findOrder(b, idText.parse(data.id));
      o.closed = yes.parse(data.closed);
      note("更新", "指示書", orderTitle(b, o) + (o.closed ? "を終了" : "の終了を取り消し"));
    },
  },
  // ---- Requests and templates ----
  "request.save": {
    who: "edit",
    run({ b, data, actor, out, note }) {
      const v = requestInput.parse(data.value),
        p = findPatient(b, v.patient),
        old = v.id ? b.requests.find((r) => r.id === v.id) : undefined;
      requireIt(!v.id || old, "依頼文が見つかりません。", 404);
      const next: Request = {
        ...v,
        id: old?.id || uid(),
        status: old?.status || "作成済み",
        createdAt: old?.createdAt || stamp(),
        createdBy: old?.createdBy || actor.name,
        patientName: p.name,
        birth: p.birth,
        station: snapshot(b),
        note: old?.note || "",
      };
      if (old) Object.assign(old, next);
      else b.requests.unshift(next);
      out.id = next.id;
      note(old ? "更新" : "登録", "依頼文", p.name + "／" + v.method);
    },
  },
  "request.status": {
    who: "edit",
    run({ b, data, note }) {
      const r = b.requests.find((x) => x.id === data.id);
      requireIt(r, "依頼文が見つかりません。", 404);
      r.status = z.enum(requestStates).parse(data.status);
      note("更新", "依頼文", r.patientName + "の状況を「" + r.status + "」に変更");
    },
  },
  "request.delete": {
    who: "delete",
    run({ b, data, note }) {
      const r = b.requests.find((x) => x.id === data.id);
      requireIt(r, "依頼文が見つかりません。", 404);
      b.requests = b.requests.filter((x) => x !== r);
      note("削除", "依頼文", r.patientName);
    },
  },
  "template.save": {
    who: "edit",
    run({ b, data, out, note }) {
      const v = templateInput.parse(data.value);
      const old = v.id ? b.templates.find((t) => t.id === v.id) : undefined;
      requireIt(!v.id || old, "テンプレートが見つかりません。", 404);
      if (old) Object.assign(old, v);
      else b.templates.push({ ...v, id: uid() });
      out.id = old?.id || b.templates.at(-1)!.id;
      note(old ? "更新" : "登録", "テンプレート", v.name);
    },
  },
  "template.import": {
    who: "edit",
    run({ b, data, note }) {
      const rows = z.array(templateInput).min(1).max(100).parse(data.rows);
      for (const v of rows) b.templates.push({ ...v, id: uid() });
      note("取り込み", "テンプレート", "CSVから" + rows.length + "件を登録");
    },
  },
  "template.delete": {
    who: "delete",
    run({ b, data, note }) {
      const t = b.templates.find((x) => x.id === data.id);
      requireIt(t, "テンプレートが見つかりません。", 404);
      requireIt(b.templates.length > 1, "テンプレートは1件以上必要です。編集して使ってください。", 409);
      b.templates = b.templates.filter((x) => x !== t);
      if (t.standard) b.templates[0].standard = true;
      note("削除", "テンプレート", t.name);
    },
  },
  "kind.save": {
    who: "edit",
    run({ b, data, out, note }) {
      const v = kindInput.parse(data.value);
      requireIt(
        !b.kinds.some((k) => !k.deleted && k.id !== v.id && k.name === v.name),
        "同じ名前の指示書種類があります。",
        409,
      );
      const old = b.kinds.find((k) => k.id === v.id && !k.deleted);
      requireIt(v.id < 0 || old, "指示書種類が見つかりません。", 404);
      if (old) Object.assign(old, v);
      else b.kinds.push({ ...v, id: Math.max(...b.kinds.map((k) => k.id)) + 1 });
      out.id = String(old?.id ?? b.kinds.at(-1)!.id);
      note(old ? "更新" : "登録", "指示書種類", v.name + "（" + v.days + "日）");
    },
  },
  "kind.delete": {
    who: "delete",
    run({ b, data, note }) {
      const k = b.kinds.find((x) => x.id === data.id && !x.deleted);
      requireIt(k, "指示書種類が見つかりません。", 404);
      requireIt(b.kinds.filter((x) => !x.deleted).length > 1, "指示書種類は1件以上必要です。", 409);
      k.deleted = true;
      note("削除", "指示書種類", k.name);
    },
  },
  // ---- Practice, staff and plan ----
  "station.save": {
    who: "edit",
    run({ b, data, note }) {
      Object.assign(b.settings, stationInput.parse(data.value));
      note("更新", "事業所", "事業所情報");
    },
  },
  "station.code": {
    who: "admin",
    run({ b, note }) {
      b.code = makeCode();
      note("更新", "事業所", "事業所IDを再発行");
    },
  },
  "station.leave": {
    who: "any",
    always: true,
    run({ b, st, actor, out }) {
      requireIt(!st.demoOwner, "デモでは退会できません。");
      const billing = store.ledger(st.id);
      requireIt(
        billing?.account !== actor.id || !billing.invoices.some((i) => isPending(i, dateAt())),
        "入金待ちの請求書があります。振込前なら申込を取り消し、振込済みなら入金確認をお待ちください。",
        409,
      );
      const others = store.members(st.id).filter((m) => m.id !== actor.id && m.enabled);
      requireIt(
        !others.length || !isAdmin(actor.role) || others.some((m) => isAdmin(m.role)),
        "ほかのスタッフが利用中です。先に別のスタッフを事業所管理者に変更してください。",
        409,
      );
      if (!others.length) {
        b.closed = true;
        b.invites = [];
      }
      store.log(st.id, actor, "その他", "事業所", others.length ? "事業所から退会" : "退会により事業所を閉鎖");
      store.leave(actor.id, st.id);
      out.signedOut = !store.openStations(actor.id).length;
    },
  },
  "invite.create": {
    who: "admin",
    run(c) {
      const { email, role, name } = inviteInput.parse(c.data);
      requireIt(!c.data.named || name, "氏名を入力してください。");
      invite(c, email, role, name);
      c.note("登録", "スタッフ", (name || email) + "を" + role + "として招待");
    },
  },
  "invite.renew": {
    who: "admin",
    run(c) {
      const i = c.b.invites.find((x) => x.id === c.data.id);
      requireIt(i, "招待が見つかりません。", 404);
      invite(c, i.email, i.role, i.name, i.id);
      c.note("更新", "スタッフ", (i.name || i.email) + "の招待リンクを再発行");
    },
  },
  "invite.cancel": {
    who: "admin",
    run({ b, data, note }) {
      const i = b.invites.find((x) => x.id === data.id);
      requireIt(i, "招待が見つかりません。", 404);
      b.invites = b.invites.filter((x) => x !== i);
      note("削除", "スタッフ", (i.name || i.email) + "の招待を取り消し");
    },
  },
  "member.save": {
    who: "admin",
    run({ st, data, actor, note }) {
      const m = store.members(st.id).find((x) => x.id === data.id);
      requireIt(m && m.id !== actor.id, "ほかのスタッフを選択してください。");
      const role = data.role === undefined ? undefined : roleChoice.parse(data.role);
      const enabled = data.enabled === undefined ? undefined : yes.parse(data.enabled);
      store.setMember(m.id, st.id, {
        ...(role ? { role } : {}),
        ...(enabled === undefined ? {} : { enabled }),
      });
      note("更新", "スタッフ", m.name + (role ? "の役割を「" + role + "」に変更" : "の利用を再開"));
    },
  },
  "member.remove": {
    who: "admin",
    run({ st, data, actor, note }) {
      const m = store.members(st.id).find((x) => x.id === data.id);
      requireIt(m && m.id !== actor.id, "ほかのスタッフを選択してください。");
      store.leave(m.id, st.id);
      note("削除", "スタッフ", m.name);
    },
  },
  "org.save": {
    who: "admin",
    run({ st, data, note }) {
      const name = z.string().trim().min(1, "組織名を入力してください。").max(100).parse(data.name);
      store.saveOrg(st.id, name);
      note("更新", "事業所", "組織名を「" + name + "」に変更");
    },
  },
  "org.add": {
    who: "admin",
    run({ st, data, actor, note, out }) {
      const v = z
        .object({
          name: z.string().trim().min(1, "事業所名を入力してください。").max(100),
          address: z.string().trim().max(180).default(""),
          phone: z.string().trim().max(180).default(""),
        })
        .parse(data);
      const list = store.branches(st.id);
      requireIt(list.length < 20, "1つの組織に登録できる事業所は20か所までです。", 409);
      const id = uid(),
        org = store.saveOrg(st.id),
        next = newBook(v.name);
      Object.assign(next.settings, { address: v.address, phone: v.phone });
      store.addStation(id, next, st.demoOwner ? st.demoOwner.split("/")[0] + "/" + id : undefined);
      store.addBranch(org, id);
      store.join(actor.id, id, "事業所管理者");
      store.log(id, actor, "登録", "事業所", v.name);
      out.id = id;
      note("登録", "事業所", v.name + "を組織に追加");
    },
  },
  "org.rename": {
    who: "admin",
    run({ b, st, data, actor, note }) {
      const name = z.string().trim().min(1, "事業所名を入力してください。").max(100).parse(data.name);
      const id = idText.parse(data.id);
      if (id === st.id) b.settings.name = name;
      else {
        const other = store.station(id);
        requireIt(
          other && store.branches(st.id).includes(id) && isAdmin(store.membership(actor.id, id)?.role || ""),
          "この事業所名は変更できません。",
          403,
        );
        const next = book(other);
        next.settings.name = name;
        store.saveStation(other, next);
        store.log(id, actor, "更新", "事業所", "事業所名を「" + name + "」に変更");
      }
      note("更新", "事業所", "事業所名を「" + name + "」に変更");
    },
  },
  "batch.save": {
    who: "edit",
    run({ b, data, st, note, actor }) {
      requireIt(
        st.demoOwner || profile(store.user(actor.id)!).version === policy,
        "アカウント画面で最新の利用規約とプライバシーポリシーに同意してください。",
        409,
      );
      const { mode, version, rows } = z
        .strictObject({
          mode: z.enum(["add", "edit", "csv"]),
          version: z.number().int(),
          rows: z.array(batchInput).min(1).max(400),
        })
        .parse(data);
      requireIt(version === st.version, "別の操作がありました。一度閉じ、最新の集計からやり直してください。", 409);
      requireIt(
        (mode === "csv" || rows.length === 1) && new Set(rows.map((r) => r.due)).size === rows.length,
        "作業期限は1日につき1行にまとめてください。",
      );
      const previous = b.batches ?? [];
      const current = new Map(previous.map((r) => [r.due, r]));
      if (mode === "add")
        requireIt(!current.has(rows[0].due), "この期限は登録済みです。一覧から修正してください。", 409);
      if (mode === "edit") requireIt(current.has(rows[0].due), "作業期限が見つかりません。", 404);
      for (const row of rows) current.set(row.due, row);
      const next = Array.from(current.values()).sort((a, b) => a.due.localeCompare(b.due));
      requireIt(next.length <= 2000, "作業期限は2,000行までです。CSVを保存してから完了分を整理してください。", 409);
      const limit = tiers[b.settings.tier].patients;
      requireIt(
        workload(next) <= Math.max(limit, workload(previous)),
        "対応中の上限は" + limit + "名です。未依頼と返送待ちの合計かプランをご確認ください。",
        409,
      );
      b.batches = next;
      const today = dateAt(),
        use = b.batchUse;
      if (!use || use.last !== today)
        b.batchUse = { first: use?.first ?? today, last: today, days: (use?.days ?? 0) + 1 };
      if (!use && !st.demoOwner) {
        const ledger = store.ledger(st.id);
        if (ledger) {
          ledger.firstUse = today;
          store.putLedger(ledger);
        }
      }
      note(
        mode === "add" ? "登録" : mode === "csv" ? "取り込み" : "更新",
        "その他",
        "更新チェック表を保存（" + rows.length + "行）",
      );
    },
  },
  "batch.remove": {
    who: "delete",
    run({ b, data, st, note }) {
      const { due, version } = z.strictObject({ due: z.string().length(10), version: z.number().int() }).parse(data);
      requireIt(st.version === version, "内容が変わりました。最新の集計をご確認ください。", 409);
      requireIt(
        b.batches?.some((r) => r.due === due),
        "作業期限が見つかりません。",
        404,
      );
      b.batches = b.batches!.filter((r) => r.due !== due);
      note("削除", "その他", "更新チェック表の集計を削除（" + due + "）");
    },
  },
  "batch.confirm": {
    who: "admin",
    always: true,
    run({ b, st, actor, data, note }) {
      const { used, station } = z.strictObject({ used: z.boolean(), station: idText }).parse(data);
      requireIt(!st.demoOwner && b.batchUse && station === st.id, "保存済みの事業所でのみ回答できます。", 409);
      requireIt(
        profile(store.user(actor.id)!).version === policy,
        "アカウント画面で最新の利用規約に同意してください。",
        409,
      );
      b.workConfirmed = used;
      const ledger = store.ledger(st.id);
      if (ledger) {
        ledger.workConfirmed = used;
        store.putLedger(ledger);
      }
      note("更新", "その他", used ? "更新チェック表の実務利用を回答" : "更新チェック表の実務利用の回答を取り消し");
    },
  },
  "plan.order": {
    who: "admin",
    always: true,
    run({ st, b, actor, data, note, out }) {
      requireIt(!st.demoOwner, "デモでは有料利用を申し込めません。", 403);
      const invoice = issue(actor, b, data);
      out.id = invoice.id;
      note("登録", "プラン", "有料申込・請求書発行：" + invoice.id + " ／ " + invoice.price + "円 ／ " + invoice.terms);
    },
  },
  "plan.withdraw": {
    who: "admin",
    always: true,
    run({ actor, data, note }) {
      const id = withdrawInvoice(actor, data);
      note("更新", "プラン", "未入金の申込を取り消し：" + id);
    },
  },
  "plan.decline": {
    who: "admin",
    always: true,
    run({ actor, b, data, note }) {
      decline(actor, b, data);
      note("更新", "プラン", "見送りの回答を更新");
    },
  },
  "plan.interest": {
    who: "admin",
    always: true,
    run({ st, actor, b, data, note }) {
      requireIt(!st.demoOwner, "デモでは事前申込できません。", 403);
      const record = store.sales(st.id);
      if (data.withdraw === true) {
        requireIt(record.interest, "受付中の申込はありません。", 409);
        delete record.interest;
        note("更新", "プラン", "有料利用の事前申込を取り消し");
      } else {
        requireIt(
          !store.ledger(st.id) && !b.paidThrough,
          "有料申込は指定された担当者のプラン管理でご確認ください。",
          409,
        );
        const { tier, cycle } = z
          .object({
            tier: z.union([z.literal(1), z.literal(2)]),
            cycle: z.enum(["月払い", "年払い"]),
            agree: z.literal(true),
          })
          .parse(data);
        requireIt(!record.interest, "すでに事前申込を受け付けています。", 409);
        requireIt(
          Math.max(b.patients.filter((p) => !p.deleted).length, workload(b.batches ?? [])) <= tiers[tier].patients,
          "登録患者数に合ったプランを選択してください。",
          409,
        );
        const { name, email } = profile(store.user(actor.id)!);
        const price = cycle === "年払い" ? tiers[tier].annual : tiers[tier].monthly;
        record.interest = { tier, cycle, price, at: stamp(), name, email };
        note("登録", "プラン", "有料利用の事前申込：" + tiers[tier].name + "・" + cycle);
      }
      store.putSales(st.id, { ...record, stage: "未対応", version: (record.version ?? 0) + 1 });
    },
  },
  "plan.select": {
    who: "admin",
    always: true,
    run({ b, st, data, note }) {
      requireIt(st.demoOwner, "通常の事業所では、運営者の入金確認後にプランが切り替わります。", 403);
      const v = z
        .object({
          tier: z
            .number()
            .int()
            .min(0)
            .max(tiers.length - 1),
          cycle: z.enum(["月払い", "年払い"]),
        })
        .parse(data);
      selectPlan(b, v);
      note("更新", "プラン", tiers[v.tier].name + (v.tier ? "（" + v.cycle + "）" : "") + "に変更");
    },
  },
  "plan.promo": {
    who: "admin",
    always: true,
    run({ b, st, data, note }) {
      requireIt(st.demoOwner, "プロモコードはデモ専用です。", 403);
      applyPromo(b, z.string().max(40).parse(data.code));
      note("更新", "プラン", "プロモコードを適用（無料期間は" + longDate(b.trialEnd) + "まで）");
    },
  },
  "plan.cancel": {
    who: "admin",
    always: true,
    run({ b, st, data, note }) {
      requireIt(st.demoOwner, "自動更新はありません。振込前の申込は請求履歴から取り消せます。", 403);
      const cancel = yes.parse(data.cancel);
      changeCancellation(b, cancel);
      note("更新", "プラン", cancel ? "期間末での解約を予約" : "解約の予約を取り消し");
    },
  },
  "backup.import": {
    who: "admin",
    run(c) {
      c.out.info = c.actor.name;
      restore(c);
    },
  },
  // ---- The signed-in person ----
  "account.name": {
    who: "any",
    always: true,
    loose: true,
    run({ data, actor, note }) {
      const p = profile(store.user(actor.id)!);
      p.name = z.string().trim().min(1, "氏名を入力してください。").max(70).parse(data.name);
      store.update(actor.id, { profile: p });
      note("更新", "アカウント", "表示名を変更");
    },
  },
  "account.consent": {
    who: "any",
    always: true,
    loose: true,
    run({ st, data, actor }) {
      const p = profile(store.user(actor.id)!);
      Object.assign(p, { consent: stamp(), version: policy });
      store.update(actor.id, { profile: p });
      store.agree(st.id, actor, String(data.ip || ""));
    },
  },
  "account.password": {
    who: "any",
    always: true,
    loose: true,
    run({ data, actor, note }) {
      const u = store.user(actor.id)!,
        p = profile(u);
      requireIt(
        p.method === "パスワード" && verifyPassword(z.string().max(128).parse(data.current), u.hash),
        "現在のパスワードを確認してください。",
      );
      const password = z
        .string()
        .min(8, "新しいパスワードは8文字以上で入力してください。")
        .max(128)
        .parse(data.password);
      p.recoveryHash = undefined;
      store.update(actor.id, { hash: securePassword(password), profile: p });
      note("更新", "アカウント", "パスワードを変更");
    },
  },
  "account.recovery": {
    who: "any",
    always: true,
    loose: true,
    run({ data, actor, out, note }) {
      const u = store.user(actor.id)!,
        p = profile(u);
      requireIt(
        p.method === "パスワード" && verifyPassword(z.string().max(128).parse(data.current), u.hash),
        "現在のパスワードを確認してください。",
      );
      out.code = uid()
        .match(/.{1,5}/g)!
        .join("-")
        .toUpperCase();
      p.recoveryHash = lookup("recovery:" + out.code);
      store.update(actor.id, { profile: p });
      note("登録", "アカウント", "復旧コードを発行");
    },
  },
  "demo.reset": {
    who: "admin",
    always: true,
    run({ b, st, note }) {
      requireIt(st.demoOwner, "初期化できるのはデモだけです。", 403);
      store.clearDemo(st.id);
      const demo = seed(),
        code = b.code;
      Object.assign(b, demo.b, { code });
      for (const f of demo.files) store.putFile(st.id, f.meta.id, f.body);
      addColleagues(st.id);
      note("その他", "データ", "デモを初期化");
    },
  },
};

function allow(actor: Actor, handler: Handler) {
  requireIt(
    handler.who === "any" ||
      (handler.who === "admin" && isAdmin(actor.role)) ||
      (handler.who === "delete" && mayDelete(actor.role)) ||
      (handler.who === "edit" && mayEdit(actor.role)),
    handler.who === "admin"
      ? "この操作は事業所管理者のみ行えます。"
      : handler.who === "delete"
        ? "削除の権限がありません。事業所管理者または看護師に依頼してください。"
        : "閲覧権限では変更できません。",
    403,
  );
}
export async function command(who: Actor, input: unknown): Promise<Result & { state?: State }> {
  const { action, data, revision } = z
    .object({
      action: z.string().min(1).max(30),
      data: z.record(z.string(), z.any()),
      revision: z.number().int().positive(),
    })
    .parse(input);
  const handler = Object.hasOwn(handlers, action) ? handlers[action] : undefined;
  requireIt(handler, "操作を確認してください。", 404);
  allow(who, handler);
  // Decode attachments before the synchronous transaction; re-check account status,
  // ownership and revision afterwards. A failed validation leaves no orphan records.
  const files = action === "order.attach" || action === "order.save" ? await inspect(data.files ?? []) : [];
  const out: Result = {};
  store.atomic(() => {
    const actor = store.session(who.key);
    requireIt(actor?.id === who.id && actor.station === who.station, "ログインし直してください。", 401);
    allow(actor, handler);
    const st = store.station(actor.station)!,
      b = book(st);
    requireIt(
      handler.always || !readOnly(b),
      "無料期間または契約期間が終了したため、閲覧のみ可能です。プラン管理をご確認ください。",
      403,
    );
    requireIt(
      handler.loose || st.version === revision,
      "ほかの操作でデータが更新されました。最新の情報に更新したので、もう一度お試しください。",
      409,
    );
    const notes: [string, string, string][] = [];
    handler.run({ b, st, actor, data, files, out, note: (...args) => notes.push(args) });
    for (const args of notes) store.log(st.id, actor, ...args);
    store.saveStation(st, b, !handler.loose);
  });
  const after = store.session(who.key);
  return { ...out, ...(after ? { state: store.state(after) } : {}) };
}
