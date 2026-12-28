import {
  blankOrder,
  blankPatient,
  dateAt,
  docBody,
  kinds,
  labels,
  maxEnd,
  nice,
  policy,
  shift,
  stamp,
  systemTemplates,
  type Letter,
  type Member,
  type Order,
  type Patient,
  type Book,
  type State,
} from "@shared/schema";
import { orderSheet, type Binary } from "./files";
import { summarize } from "./language";
import { log, makeCode, store, uid, type Person } from "./storage";

export function newBook(
  name: string,
  admin: string,
  email: string,
  tier = 0,
  cycle: "月払い" | "年払い" = "月払い",
): Book {
  return {
    settings: {
      name,
      manager: admin,
      address: "",
      phone: "",
      fax: "",
      lead: [14, 3, 2, 14, 3],
      emails: [email],
      mailing: false,
      hour: 9,
      tier,
      cycle,
    },
    planStart: dateAt(),
    code: makeCode(),
    patients: [],
    orders: [],
    letters: [],
    templates: systemTemplates.map((t) => ({ ...t, id: uid() })),
    history: [],
    outbox: [],
    lastRun: "",
  };
}
export const demoProfile = (email: string, name: string): Person => ({
  email,
  name,
  method: "デモ",
  consent: "デモ用のため対象外",
  version: policy,
});
export function demoColleagues(id: string) {
  const existing = store.members(id);
  for (const [i, name] of ["山本 葵", "木下 透"].entries()) {
    const role = i === 0 ? "職員" : "閲覧のみ";
    if (existing[i + 1]) store.update(existing[i + 1].id, { enabled: true, role });
    else store.addUser(id, demoProfile("member" + i + "-" + id.slice(0, 6) + "@example.com", name), "", role);
  }
}
const daysIn = (n: number) => shift(dateAt(), n);
const offsetDate = (n: number) => stamp(Date.now() + n * 86400000);
const people = [
  [
    "佐藤 和子",
    "サトウ カズコ",
    "1946-06-15",
    "女性",
    "青葉中央クリニック",
    "松本 陽一",
    "高血圧症",
    "介入中",
  ],
  ["鈴木 一郎", "スズキ イチロウ", "1943-01-22", "男性", "ひなた在宅診療所", "森 さくら", "心不全", "介入中"],
  [
    "高橋 千代",
    "タカハシ チヨ",
    "1939-12-04",
    "女性",
    "青葉中央クリニック",
    "松本 陽一",
    "慢性腎臓病",
    "介入中",
  ],
  ["田中 浩二", "タナカ コウジ", "1958-03-18", "男性", "若葉こころの医院", "藤本 啓介", "うつ病", "介入中"],
  ["小林 幸子", "コバヤシ サチコ", "1951-04-26", "女性", "さくら総合病院", "白石 遥", "糖尿病", "介入中"],
  [
    "渡辺 修",
    "ワタナベ オサム",
    "1948-09-29",
    "男性",
    "ひなた在宅診療所",
    "森 さくら",
    "脳梗塞後遺症",
    "一時休止",
  ],
  ["伊藤 洋子", "イトウ ヨウコ", "1965-08-02", "女性", "若葉こころの医院", "藤本 啓介", "気分障害", "介入中"],
  [
    "山口 正夫",
    "ヤマグチ マサオ",
    "1945-05-06",
    "男性",
    "あおぞら医院",
    "本田 光",
    "パーキンソン病",
    "介入中",
  ],
];
const instructions = [
  "訪問時に体調を確認し、記録してください。\n日々の生活状況と内服状況を確認してください。\n体調に変化があった場合は主治医に連絡してください。",
  "日々の生活状況と体調の変化を記録してください。\nご家族からの相談事項は主治医に共有してください。",
  "指示書の内容と実施記録を照合してください。\n訪問時の体調を確認し、変化があれば主治医に連絡してください。",
  "睡眠と日中の生活リズムを記録してください。\nご本人から聞き取った内容を共有してください。",
  "訪問ごとに生活状況を確認してください。\n相談内容を記録し、主治医と情報を共有してください。",
];
export async function seed() {
  const name = "青木 美咲";
  const b = newBook("あおば訪問看護ステーション", name, "demo@example.com");
  b.settings.address = "みどり県青葉市若葉町1-2-3";
  b.settings.phone = "000-0000-0001";
  b.settings.fax = "000-0000-0002";
  b.patients = people.map(
    ([name, kana, birth, sex, clinic, doctor, disease, status], i) =>
      ({
        ...blankPatient(),
        id: uid(),
        number: "A-" + String(i + 1).padStart(3, "0"),
        name,
        kana,
        birth,
        sex,
        clinic,
        doctor,
        disease,
        status,
        phone: "000-0000-010" + i,
        address: "みどり県青葉市さくら町" + (i + 1) + "丁目",
        fax: "000-0000-020" + i,
        contact: "ご家族（サンプル）",
        memos: [],
        deleted: false,
      }) as Patient,
  );
  b.patients[0].memos = [
    {
      id: uid(),
      body: "前回の原本を保管済み。次回分の依頼状況を確認する。",
      category: "一般",
      at: offsetDate(-3),
      author: name,
    },
  ];
  b.patients[1].memos = [
    {
      id: uid(),
      body: "ご家族への引き継ぎ事項を訪問前に確認する。",
      category: "訪問記録",
      at: offsetDate(-1),
      author: "山本 葵",
    },
  ];
  b.orders = [
    [0, 0, -124, -2],
    [1, 2, -5, 1],
    [2, 1, -10, 3],
    [3, 3, -116, 8],
    [4, 0, -65, 29],
    [5, 0, -101, 41],
    [6, 4, -2, 11],
    [7, 0, 9, 129],
    [0, 0, -290, -125],
    [7, 0, -105, 8],
  ].map(([i, k, start, end], idx) => {
    const p = b.patients[i],
      raw = instructions[k];
    return {
      ...blankOrder(p, daysIn(start), k),
      id: uid(),
      kind: k,
      issued: daysIn(start),
      end: daysIn(end),
      raw,
      summary: summarize(raw),
      assignee: idx % 3 === 1 ? "山本 葵" : name,
      form: "別紙様式" + [16, 18, 16, 17, "17の2"][k],
      files: [],
      deleted: false,
      closed: idx === 8,
    };
  });
  const files: Binary[] = [];
  for (let j = 0; j < 3; j++) {
    const o = b.orders[j],
      p = b.patients[j];
    const result = await orderSheet(p, o);
    const body = Buffer.from(result.data, "base64"),
      meta = {
        id: uid(),
        name: p.number + "_" + labels[o.kind] + "_指示書.pdf",
        pages: 1,
        type: "application/pdf",
        size: body.length,
      };
    o.files.push(meta);
    files.push({ meta, body });
  }
  for (const [i, st, ago] of [
    [0, "返送待ち", -6],
    [2, "不備", -2],
    [3, "返送待ち", -3],
    [9, "受領", -5],
  ] as const) {
    const o = b.orders[i],
      p = b.patients.find((p) => p.id === o.patient)!;
    const note = st === "不備" ? "記載期間を確認中" : st === "受領" ? "次回分を登録済み" : "";
    const l: Letter = {
      ...docBody(o, p, { ...b, today: dateAt(), me: { name } } as State),
      date: daysIn(ago),
      id: uid(),
      kind: o.kind,
      patientName: p.name,
      birth: p.birth,
      stage: st,
      style: i === 0 ? "FAX送付状" : "連絡書",
      note,
      updated: offsetDate(ago),
      history: [{ author: name, at: offsetDate(ago), stage: st, note }],
    };
    b.letters.push(l);
  }
  b.letters.sort((a, b) => b.date.localeCompare(a.date));
  log(b, name, "デモ用の台帳を準備");
  return { b, files };
}
