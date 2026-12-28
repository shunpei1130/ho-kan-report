import {
  blankOrder,
  blankPatient,
  dateAt,
  defaultKinds,
  joinName,
  kindOf,
  policy,
  shift,
  splitName,
  stamp,
  standardTemplate,
  trialDays,
  type Book,
  type Order,
  type Patient,
  type Request,
} from "@shared/schema";
import { orderPaper, type Binary } from "./files";
import { summarize } from "./language";
import { makeCode, store, uid, type Person } from "./storage";

export function newBook(name: string, manager = "", email = ""): Book {
  const today = dateAt();
  return {
    format: 3,
    createdAt: today,
    settings: {
      name,
      address: "",
      phone: "",
      fax: "",
      email: "",
      tier: 0,
      cycle: "月払い",
      manager,
      lead: [14, 3, 2, 14, 3],
      emails: email ? [email] : [],
      mailing: false,
      hour: 9,
    },
    code: makeCode(),
    patients: [],
    orders: [],
    kinds: defaultKinds(),
    templates: [standardTemplate()],
    requests: [],
    invites: [],
    backups: [],
    // The day of registration counts as the first day. The cut-off is inclusive, in Japan time.
    trialEnd: shift(today, trialDays - 1),
    planStart: today,
    letters: [],
    history: [],
    outbox: [],
    lastRun: "",
  };
}

export const demoAdmin = "青木 美咲";
const colleagues = [
  ["山本 葵", "看護師"],
  ["木下 透", "事務職員"],
] as const;
const demoPerson = (id: string, key: string, name: string): Person => ({
  email: key + "-" + id.slice(0, 8) + "@example.com",
  name,
  method: "デモ",
  consent: "デモ用のため対象外",
  version: policy,
});
// Restores the sample staff after a visitor has changed or removed them.
export function addColleagues(station: string) {
  const members = store.members(station);
  for (const [i, [name, role]] of colleagues.entries()) {
    const person = demoPerson(station, "staff" + (i + 1), name);
    const found = members.find((m) => m.email === person.email);
    if (found) store.setMember(found.id, station, { role, enabled: true });
    else store.addUser(station, person, "", role);
  }
}
export function openDemo(owner: string) {
  const id = uid(),
    { b, files } = seed();
  store.addStation(id, b, owner);
  const user = store.addUser(id, demoPerson(id, "demo", demoAdmin), "", "事業所管理者");
  addColleagues(id);
  for (const f of files) store.putFile(id, f.meta.id, f.body);
  return { station: id, user: user.id };
}

const daysIn = (n: number) => shift(dateAt(), n);
const moment = (n: number) => stamp(Date.now() + n * 86400000);
// Every person, clinic, address and number below is fictional.
const people = [
  ["佐藤 和子", "サトウ カズコ", "1946-06-15", "女性", "介入中", "佐藤 健一", "長男"],
  ["鈴木 一郎", "スズキ イチロウ", "1943-01-22", "男性", "介入中", "鈴木 春江", "妻"],
  ["高橋 千代", "タカハシ チヨ", "1939-12-04", "女性", "介入中", "高橋 真理", "長女"],
  ["田中 浩二", "タナカ コウジ", "1958-03-18", "男性", "介入中", "田中 陽子", "姉"],
  ["小林 幸子", "コバヤシ サチコ", "1951-04-26", "女性", "入院中", "小林 誠", "夫"],
  ["渡辺 修", "ワタナベ オサム", "1948-09-29", "男性", "一時休止", "渡辺 直美", "次女"],
  ["伊藤 洋子", "イトウ ヨウコ", "1965-08-02", "女性", "介入中", "伊藤 進", "夫"],
  ["山口 正夫", "ヤマグチ マサオ", "1945-05-06", "男性", "介入中", "山口 恵", "長女"],
] as const;
const clinics = [
  ["青葉中央クリニック", "松本 陽一"],
  ["ひなた在宅診療所", "森 さくら"],
  ["青葉中央クリニック", "松本 陽一"],
  ["若葉こころの医院", "藤本 啓介"],
  ["さくら総合病院", "白石 遥"],
  ["ひなた在宅診療所", "森 さくら"],
  ["若葉こころの医院", "藤本 啓介"],
  ["あおぞら医院", "本田 光"],
] as const;
const instructions = [
  "訪問時に体調を確認し、記録してください。\n日々の生活状況と内服状況を確認してください。\n体調に変化があった場合は主治医に連絡してください。",
  "日々の生活状況と体調の変化を記録してください。\nご家族からの相談事項は主治医に共有してください。",
  "指示書の内容と実施記録を照合してください。\n訪問時の体調を確認し、変化があれば主治医に連絡してください。",
  "睡眠と日中の生活リズムを記録してください。\nご本人から聞き取った内容を共有してください。",
  "訪問ごとに生活状況を確認してください。\n相談内容を記録し、主治医と情報を共有してください。",
];
// patient, kind, first day, last day (relative to today)
const periods = [
  [0, 0, -124, -2],
  [1, 2, -5, 1],
  [2, 1, -10, 3],
  [3, 3, -116, 8],
  [4, 0, -65, 96],
  [5, 0, -101, 41],
  [6, 4, -2, 11],
  [7, 0, 9, 129],
  [0, 0, -290, -125],
  [7, 0, -105, 8],
];
export function seed() {
  const b = newBook("あおば訪問看護ステーション", demoAdmin, "demo@example.com");
  b.createdAt = daysIn(-320);
  Object.assign(b.settings, {
    address: "みどり県青葉市若葉町1-2-3",
    phone: "000-0000-0001",
    fax: "000-0000-0002",
    email: "aoba@example.com",
    tier: 1,
  });
  b.planStart = daysIn(-20);
  b.batches = [
    { due: daysIn(-1), open: 0, sent: 1, done: 3 },
    { due: daysIn(3), open: 2, sent: 2, done: 0 },
    { due: daysIn(10), open: 1, sent: 0, done: 1 },
  ];
  b.batchUse = undefined;
  b.patients = people.map(([name, kana, birth, sex, status, family, relation], i): Patient => {
    const [last, first] = splitName(name),
      [lastKana, firstKana] = splitName(kana);
    return {
      ...blankPatient(),
      id: uid(),
      last,
      first,
      lastKana,
      firstKana,
      name: joinName(last, first),
      kana: joinName(lastKana, firstKana),
      birth,
      sex,
      status,
      phone: "000-0000-010" + i,
      address: "みどり県青葉市さくら町" + (i + 1) + "丁目",
      insurance: i % 3 ? "" : "負担割合：1割（架空）",
      care: i % 2 ? "" : "被保険者番号：000000000" + i + "（架空）",
      medical: "被保険者番号：0000100" + i + "（架空）",
      emergencyName: family,
      emergencyRelation: relation,
      emergencyPhone: "000-0000-030" + i,
      memos: [],
      deleted: false,
      createdAt: moment(-300 + i * 9),
    };
  });
  b.orders = periods.map(([i, kind, start, end], n): Order => {
    const [clinic, doctor] = clinics[i],
      raw = instructions[kind];
    return {
      ...blankOrder(b.kinds, daysIn(start)),
      id: uid(),
      patient: b.patients[i].id,
      kind,
      issued: daysIn(start),
      end: daysIn(end),
      clinic,
      doctor,
      raw,
      summary: summarize(raw),
      files: [],
      deleted: false,
      closed: n === 8,
      createdAt: moment(Math.min(start, 0)),
      createdBy: n % 3 === 1 ? "山本 葵" : demoAdmin,
    };
  });
  const files: Binary[] = [];
  for (const o of b.orders.slice(0, 3)) {
    const p = b.patients.find((x) => x.id === o.patient)!,
      kind = kindOf(b.kinds, o.kind).name;
    const body = Buffer.from(JSON.stringify(orderPaper(p, o, kind))),
      meta = {
        id: uid(),
        name: p.last + "様_" + kind + ".pdf",
        pages: 1,
        type: "application/pdf",
        size: body.length,
      };
    o.files.push(meta);
    files.push({ meta, body });
  }
  const { address, phone, fax, email, name } = b.settings;
  b.requests = (
    [
      [3, "FAX", -1],
      [0, "郵送", -6],
      [2, "FAX", -9],
    ] as const
  ).map(([i, method, ago]): Request => {
    const p = b.patients[i],
      [clinic, doctor] = clinics[i];
    return {
      id: uid(),
      patient: p.id,
      clinic,
      doctor,
      method,
      due: daysIn(ago + 7),
      template: b.templates[0].id,
      body: b.templates[0].body,
      status: "作成済み",
      createdAt: moment(ago),
      createdBy: demoAdmin,
      patientName: p.name,
      birth: p.birth,
      station: { name, address, phone, fax, email },
    };
  });
  return { b, files };
}
