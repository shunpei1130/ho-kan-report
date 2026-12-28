import { z } from "zod";
import {
  activeOrders,
  categories,
  cautions,
  dateAt,
  due,
  letterInput,
  limitInfo,
  noticeId,
  orderInput,
  patientInput,
  roles,
  settingsInput,
  shift,
  stamp,
  templateInput,
  tiers,
  clean,
  type Book,
  type Order,
  type Patient,
  type Outbox,
  type PatientInput,
  type Role,
  type Letter,
} from "@shared/schema";
import {
  store,
  uid,
  book,
  profile,
  log,
  requireIt,
  Fail,
  makeCode,
  securePassword,
  verifyPassword,
  lookup,
  type Account,
} from "./storage";
import { seed, demoColleagues } from "./demo";
import { inspect, type Binary } from "./files";
import { createMessage, deliver, mailReady } from "./mail";
import { historyOnly } from "@shared/schema";
import { changeCancellation, selectPlan } from "./plans";
const id = z.string().min(1).max(80);
const yes = z.boolean();
function capacity(b: Book, n: number, limit?: number) {
  const { used, max } = limitInfo(b);
  requireIt(
    used + n <= (limit ?? max),
    "登録患者数の上限を超えています。設定からプランを見直してください。",
    409,
  );
}
function getPatient(b: Book, key: string, deleted = false) {
  const p = b.patients.find((x) => x.id === key && (deleted || !x.deleted));
  requireIt(p, "患者が見つかりません。", 404);
  return p;
}
function getOrder(b: Book, key: string, deleted = false) {
  const o = b.orders.find((x) => x.id === key && (deleted || !x.deleted));
  requireIt(o, "指示書が見つかりません。", 404);
  getPatient(b, o.patient);
  return o;
}
function savePatient(b: Book, value: PatientInput, createOnly = false) {
  requireIt(!value.birth || value.birth <= dateAt(), "生年月日が未来の日付になっています。");
  requireIt(!createOnly || !value.id, "新規患者を確認してください。");
  if (value.number)
    requireIt(
      !b.patients.some(
        (p) => !p.deleted && p.id !== value.id && p.number && clean(p.number) === clean(value.number),
      ),
      "同じ患者番号が登録されています。番号を確認してください。",
    );
  if (value.id) {
    const p = getPatient(b, value.id);
    Object.assign(p, value);
    return p;
  }
  capacity(b, 1);
  const p = { ...value, id: uid(), deleted: false, memos: [] };
  b.patients.push(p);
  return p;
}
function bind(station: string, o: Order, files: Binary[]) {
  requireIt(o.files.length + files.length <= 40, "1件の指示書に保存できる原本は40ファイルまでです。");
  for (const f of files) {
    store.putFile(station, f.meta.id, f.body);
    o.files.push(f.meta);
  }
}
function permission(a: Account, action: string) {
  if (["settings", "member", "code"].includes(action))
    requireIt(a.role === "管理者", "管理者のみ操作できます。", 403);
  else if (!["account", "read"].includes(action))
    requireIt(a.role !== "閲覧のみ", "閲覧権限では変更できません。", 403);
}
export async function command(who: Account, input: any) {
  const { action, data, revision } = z
    .object({
      action: z.string().min(1).max(30),
      data: z.record(z.string(), z.any()),
      revision: z.number().int().positive(),
    })
    .parse(input);
  permission(who, action);
  // Decode attachments before the synchronous transaction; re-check account status,
  // ownership and revision afterwards. A failed validation leaves no orphan records.
  const files = action === "attach" || action === "order" ? await inspect(data.files ?? []) : [];
  const reset = action === "account" && data.method === "reset";
  if (reset) requireIt(profile(who).method === "デモ", "初期化はデモのみ可能です。", 403);
  const fresh = reset ? await seed() : undefined;
  const result: { id?: string; code?: string; info?: string; mail?: Outbox } = {};
  store.atomic(() => {
    const actor = store.member(who.id);
    requireIt(actor && actor.enabled && actor.station === who.station, "ログインし直してください。", 401);
    permission(actor, action);
    const st = store.station(actor.station)!;
    let b = book(st);
    const u = profile(actor);
    if (historyOnly(b)) {
      const allowed =
        action === "account" ||
        action === "read" ||
        action === "member" ||
        (action === "settings" && data.section === "plan");
      requireIt(
        allowed,
        "利用期間が終了したため、履歴の閲覧のみ可能です。管理者は「プラン」から利用を再開できます。",
        403,
      );
    }
    requireIt(
      st.version === revision || action === "read",
      "ほかの操作で台帳が更新されました。閉じて最新の情報に更新してから、もう一度お試しください。",
      409,
    );
    let activity = "";
    switch (action) {
      case "patient": {
        const p = patientInput.parse(data.value);
        result.id = savePatient(b, p).id;
        activity = p.id ? "患者情報を編集" : "患者を登録";
        break;
      }
      case "import": {
        const values = z.array(patientInput).min(1).max(500).parse(data.rows);
        capacity(b, values.length);
        const existing = new Set(b.patients.filter((p) => !p.deleted).map((p) => clean(p.name) + p.birth));
        for (const v of values) {
          const sig = clean(v.name) + v.birth;
          requireIt(!existing.has(sig), "同じ氏名と生年月日の行が含まれています。");
          existing.add(sig);
          savePatient(b, v, true);
        }
        activity = "患者を一括登録（" + values.length + "名）";
        break;
      }
      case "patientTrash": {
        const p = getPatient(b, id.parse(data.id), true),
          del = yes.parse(data.deleted);
        if (!del && p.deleted) {
          capacity(b, 1);
          if (p.number)
            requireIt(
              !b.patients.some((v) => !v.deleted && clean(v.number) === clean(p.number)),
              "使用中の患者番号です。先に重複を解消してください。",
            );
        }
        p.deleted = del;
        activity = del ? "患者をごみ箱に移動" : "患者を復元";
        break;
      }
      case "memo": {
        const p = getPatient(b, id.parse(data.patient));
        const existing = p.memos.findIndex((m) => m.id === data.id);
        if (data.id) requireIt(existing >= 0, "メモが見つかりません。", 404);
        if (data.remove === true) {
          requireIt(existing >= 0, "削除するメモを選択してください。");
          p.memos.splice(existing, 1);
          activity = "メモを削除";
          break;
        }
        const body = z.string().trim().min(1).max(3000).parse(data.body),
          category = z.enum(categories).parse(data.category);
        const memo = { id: existing >= 0 ? data.id : uid(), body, category, at: stamp(), author: u.name };
        if (existing >= 0) p.memos.splice(existing, 1);
        p.memos.unshift(memo);
        activity = "患者メモを保存";
        result.id = memo.id;
        break;
      }
      case "order": {
        const v = orderInput.parse(data.value);
        requireIt(v.start <= v.end, "終了日は開始日以降にしてください。");
        if (data.newPatient) {
          requireIt(!v.id, "既存指示書の患者は変更できません。");
          const p = savePatient(b, patientInput.parse(data.newPatient), true);
          v.patient = p.id;
        }
        const p = getPatient(b, v.patient);
        if (!v.doctor) v.doctor = p.doctor;
        if (!v.clinic) v.clinic = p.clinic;
        if (!v.assignee) v.assignee = u.name;
        if (data.previous) {
          const prev = getOrder(b, id.parse(data.previous));
          requireIt(prev.patient === v.patient && !v.id, "次回分の対象患者が異なります。");
        }
        const notes = cautions(v, b);
        requireIt(
          !notes.length || data.confirmed === true,
          "期間と件数を照合してください。" + notes.join(" "),
          409,
        );
        let o: Order;
        if (v.id) {
          o = getOrder(b, v.id);
          requireIt(o.patient === v.patient, "患者は変更できません。");
          Object.assign(o, v);
        } else {
          o = { ...v, id: uid(), closed: false, deleted: false, files: [] };
          b.orders.unshift(o);
        }
        bind(st.id, o, files);
        result.id = o.id;
        activity =
          (data.newPatient
            ? "患者と指示書を同時登録"
            : data.previous
              ? "次回の指示書を作成"
              : v.id
                ? "指示書を更新"
                : "指示書を登録") + (notes.length ? "（警告を確認済み）" : "");
        break;
      }
      case "closeOrder": {
        const o = getOrder(b, id.parse(data.id));
        o.closed = yes.parse(data.closed);
        activity = o.closed ? "指示書を終了" : "指示書の終了を取消";
        break;
      }
      case "orderTrash": {
        const o = getOrder(b, id.parse(data.id), true);
        o.deleted = yes.parse(data.deleted);
        activity = o.deleted ? "指示書をごみ箱に移動" : "指示書を復元";
        break;
      }
      case "attach": {
        const o = getOrder(b, id.parse(data.id));
        requireIt(files.length, "添付する原本を選択してください。");
        bind(st.id, o, files);
        activity = "原本を追加（" + files.length + "件）";
        break;
      }
      case "removeFile": {
        const o = getOrder(b, id.parse(data.id)),
          file = id.parse(data.file);
        requireIt(
          o.files.some((f) => f.id === file),
          "原本が見つかりません。",
          404,
        );
        o.files = o.files.filter((f) => f.id !== file);
        store.removeFile(st.id, file);
        activity = "原本を削除";
        break;
      }
      case "letter": {
        const v = letterInput.parse(data.value),
          o = getOrder(b, v.order),
          p = getPatient(b, o.patient);
        requireIt(v.start <= v.end, "希望する指示期間を確認してください。");
        const old = b.letters.find((l) => l.id === v.id);
        if (v.id) requireIt(old && old.order === o.id, "依頼書が見つかりません。", 404);
        const history = old?.history || [],
          at = stamp();
        if (
          !old ||
          old.stage !== v.stage ||
          old.note !== v.note ||
          old.owner !== v.owner ||
          old.date !== v.date
        )
          history.unshift({ stage: v.stage, note: v.note, author: u.name, at });
        const entry: Letter = {
          ...v,
          id: v.id || uid(),
          patientName: old?.patientName || p.name,
          birth: old?.birth ?? p.birth,
          kind: old?.kind ?? o.kind,
          history,
          updated: at,
        };
        b.letters = b.letters.filter((l) => l.id !== entry.id);
        b.letters.unshift(entry);
        result.id = entry.id;
        activity = (old ? "更新依頼を変更" : "更新依頼を作成") + "（" + v.stage + "）";
        break;
      }
      case "template": {
        if (data.remove === true) {
          const target = id.parse(data.value?.id);
          requireIt(
            b.templates.some((t) => t.id === target),
            "該当するテンプレートがありません。",
          );
          b.templates = b.templates.filter((t) => t.id !== target);
          activity = "依頼文テンプレートを削除";
          break;
        }
        const t = templateInput.parse(data.value);
        if (t.id) {
          const old = b.templates.find((x) => x.id === t.id);
          requireIt(old, "テンプレートがありません。", 404);
          Object.assign(old, t);
        } else {
          t.id = uid();
          b.templates.push(t);
        }
        result.id = t.id;
        activity = "依頼文テンプレートを保存";
        break;
      }
      case "settings": {
        const value = settingsInput.parse(data.value);
        const sec = z.enum(["org", "plan", "notify"]).parse(data.section);
        if (sec === "org") {
          const { name, phone, fax, manager, address } = value;
          Object.assign(b.settings, { name, phone, fax, manager, address });
          activity = "事業所情報を更新";
        } else if (sec === "plan") {
          if (data.cancel !== undefined) {
            const cancel = yes.parse(data.cancel);
            changeCancellation(b, cancel);
            activity = cancel ? "検証用プランを期間末で解約予約" : "検証用プランの解約予約を取り消し";
          } else {
            selectPlan(b, value, data.promo);
            activity = "検証用プランを変更（" + tiers[value.tier].name + "）";
          }
        } else {
          const { lead, emails, mailing, hour } = value;
          requireIt((!mailing && !data.test) || emails.length, "メール通知の送信先を設定してください。");
          Object.assign(b.settings, { lead, emails, mailing, hour });
          activity = "期限通知の設定を更新";
          if (data.test === true) {
            result.mail = createMessage(b, false, !st.demoOwner);
            activity += "・テスト通知を作成";
          }
        }
        break;
      }
      case "code": {
        requireIt(!st.demoOwner, "デモには職員を招待できません。");
        b.code = makeCode();
        activity = "事業所の参加コードを再発行";
        break;
      }
      case "member": {
        const m = store.member(id.parse(data.id));
        requireIt(m && m.station === st.id && m.id !== actor.id, "ほかの職員を選択してください。");
        const role = z.enum(roles).parse(data.role),
          enabled = yes.parse(data.enabled);
        store.update(m.id, { role, enabled });
        if (!enabled) store.logoutUser(m.id);
        activity = "職員の権限を変更（" + (enabled ? role : "停止") + "）";
        break;
      }
      case "read": {
        u.seen = due(b).map((o) => noticeId(o, dateAt()));
        store.update(actor.id, { profile: u });
        return;
      }
      case "account": {
        const method = z.enum(["name", "password", "recovery", "reset"]).parse(data.method);
        if (method === "name") {
          u.name = z.string().trim().min(1).max(70).parse(data.name);
          store.update(actor.id, { profile: u });
          activity = "表示名を変更";
        } else if (method === "reset") {
          requireIt(
            fresh && st.demoOwner && actor.role === "管理者",
            "デモ用事業所以外は初期化できません。",
            403,
          );
          b = fresh.b;
          store.clearDemoFiles(st.id);
          for (const f of fresh.files) store.putFile(st.id, f.meta.id, f.body);
          u.name = "青木 美咲";
          u.seen = [];
          store.update(actor.id, { profile: u });
          demoColleagues(st.id);
          activity = "デモ用台帳を初期化";
        } else {
          requireIt(
            u.method === "パスワード" && verifyPassword(z.string().max(128).parse(data.current), actor.hash),
            "現在のパスワードを確認してください。",
          );
          if (method === "recovery") {
            result.code = (uid().match(/.{1,5}/g) || []).join("-").toUpperCase();
            u.recoveryHash = lookup("recovery:" + result.code);
            store.update(actor.id, { profile: u });
            activity = "復旧コードを発行";
          } else {
            const pw = z.string().min(8).max(128).parse(data.password);
            u.recoveryHash = undefined;
            store.update(actor.id, { hash: securePassword(pw), profile: u });
            activity = "パスワードを変更";
          }
        }
        break;
      }
      default:
        throw new Fail("操作を確認してください。", 404);
    }
    if (activity) log(b, u.name, activity);
    store.saveOrg(st, b);
  });
  if (result.mail) {
    await deliver(who.station, result.mail);
    result.info =
      mailReady && !store.station(who.station)?.demoOwner
        ? "テストの結果をメール通知履歴で確認してください。"
        : "通知内容を履歴に保存しました。外部にメールは送信していません。";
    delete result.mail;
  }
  return { ...result, state: store.state(who.id, mailReady) };
}
