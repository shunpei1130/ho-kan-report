import { clean, parseDate, splitName, toKana, type ParseResult } from "@shared/schema";
type Page = { text: string; method: string; mark: string };
// Extractive TextRank. We never rewrite dose, condition, temporal order, or negation.
// Keep source order and only condense routine affirmative sentence endings.
export function summarize(source: string) {
  const sentences = Array.from(
    new Set(
      source
        .normalize("NFC")
        .replace(/\r/g, "")
        .split(/\n+|(?<=[。！？])/u)
        .map((s) => s.trim().replace(/^[・•]\s*/, ""))
        .filter(Boolean),
    ),
  ).slice(0, 140);
  if (!sentences.length) return "";
  const segmenter = new Intl.Segmenter("ja", { granularity: "word" });
  const terms = sentences.map(
    (s) =>
      new Set(
        Array.from(segmenter.segment(s), (x) => x.segment).filter(
          (t) =>
            t.length > 1 &&
            /[\p{L}\p{N}]/u.test(t) &&
            !["ます", "こと", "です", "する", "ください", "あり", "いる", "ため", "について"].includes(t),
        ),
      ),
  );
  const graph = terms.map((a, i) =>
    terms.map((b, j) => {
      if (i === j) return 0;
      const match = Array.from(a).reduce((n, t) => n + Number(b.has(t)), 0);
      return match / Math.sqrt((1 + a.size) * (1 + b.size));
    }),
  );
  const sums = graph.map((r) => r.reduce((a, b) => a + b, 0));
  let score = terms.map(() => 1);
  for (let k = 0; k < 12; k++)
    score = terms.map(
      (_, i) => 0.15 + 0.85 * terms.reduce((v, _, j) => v + (score[j] * graph[j][i]) / (sums[j] || 1), 0),
    );
  const weights = sentences.map((s, i) => ({
    i,
    score:
      score[i] +
      (i === 0 ? 0.21 : 0) +
      (/[0-9０-９]|注意|確認|中止|報告|連絡|禁止|時は|受診|必要|急変|不可|行わない/.test(s) ? 0.34 : 0),
  }));
  const keep = weights
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.min(6, Math.max(3, Math.ceil(sentences.length * 0.55))))
    .sort((a, b) => a.i - b.i);
  const concise = (v: string) =>
    v
      .replace(
        /(確認|記録|連絡|共有|報告|中止|観察|留意|実施|継続|注意|対応|相談|受診|検討)(する|してください|して下さい|します)。?$/u,
        "$1",
      )
      .replace(/を(行う|行います|行ってください|行って下さい)。?$/u, "")
      .replace(/。$/u, "");
  return keep
    .map((x) => "・" + concise(sentences[x.i]))
    .join("\n")
    .slice(0, 8000);
}
// Lines on an insurance card that belong together as one note.
const insuranceLine =
  /(?:保険者(?:番号|名称?)|被保険者(?:証)?(?:番号|の?記号)|記号|(?:公費)?負担者番号|受給者番号|負担(?:の)?割合|要介護|要支援|認定(?:の)?有効期間|有効期限|資格取得|枝番)/;
const datePattern =
  /(?:明治|大正|昭和|平成|令和|[MTSHR]\.?)?(?:\d{1,4}|元)(?:年|[.\/-])\d{1,2}(?:月|[.\/-])\d{1,2}日?/gi;
// Reading unifies character widths. Text kept for people goes back to Japanese punctuation.
const japanese = (s: string) =>
  s
    .replace(/([ぁ-んァ-ヶー一-龠々）]) ?: ?/g, "$1：")
    .replace(/\(([^()]*)\)/g, (all, inside) => (/[ぁ-んァ-ヶ一-龠々]/.test(inside) ? "（" + inside + "）" : all));
const compact = (s: string) => s.replace(/[\s　]+/g, "");
const norm = (s: string) =>
  s
    .normalize("NFKC")
    .replace(/[\u200b\uFEFF]/g, "")
    .replace(/[‐‑―−]/g, "-")
    .replace(/〔|【/g, "[")
    .replace(/〕|】/g, "]")
    .trim();
const getDates = (s: string) => Array.from(compact(s).matchAll(datePattern), (m) => parseDate(m[0])).filter(Boolean);
const cut =
  /(?:フリガナ|ふりがな|生年月日|年齢|性別|男・女|患者住所|住所|電話(?:番号)?|TEL|FAX|傷病名|医療機関|医師(?:氏)?名|主治医(?:名)?|患者氏名|指示期間|有効期間|指示日|交付日|下記|訪問看護ステーション)/;
const trim = (raw: string) =>
  raw
    .replace(/^[\s:\]・|=\-_]+/, "")
    .replace(/(?:\([0-9]+歳\)|印|様|殿|先生|㊞|[|:]+)\s*$/, "")
    .trim();
function field(lines: string[], p: RegExp, limit = 100): string {
  for (let i = 0; i < lines.length; i++) {
    const m = compact(lines[i]).match(p);
    if (!m) continue;
    let raw = compact(lines[i])
      .slice((m.index || 0) + m[0].length)
      .replace(/^[:\]・|=\-_]+/, "");
    if (!raw && i + 1 < lines.length && !cut.test(compact(lines[i + 1]))) raw = compact(lines[i + 1]);
    const result = trim(raw.split(cut)[0] || "");
    if (result && result.length <= limit) return result;
  }
  return "";
}
// Names lose their only separator when spaces are removed, so read them from the original line.
// OCR may also put a space between every character. That is not a usable separator.
function person(lines: string[], p: RegExp, limit: number) {
  const joined = field(lines, p, limit);
  if (!joined) return { joined, parts: ["", ""] };
  for (const [i, line] of lines.entries()) {
    const m = compact(line).match(p);
    if (!m) continue;
    let skip = (m.index || 0) + m[0].length,
      at = 0;
    while (at < line.length && skip > 0) if (!/\s/.test(line[at++])) skip--;
    let raw = line.slice(at);
    if (!compact(raw).replace(/^[:\]・|=\-_]+/, "")) raw = lines[i + 1] || "";
    const words = trim(raw).split(/\s+/),
      found: string[] = [];
    // Stop at the end of the name even when the next field is on the same line.
    for (const w of words) {
      if (found.join("").length >= joined.length) break;
      found.push(w);
    }
    if (found.length === 2 && found.join("") === joined) return { joined, parts: splitName(found.join(" ")) };
  }
  return { joined, parts: [joined, ""] };
}
function typeFrom(text: string, mark: string, warnings: string[]) {
  const head = compact(text)
    .slice(0, 1150)
    .replace(/指[示■]書/g, "指示書");
  const labels = [
    "訪問看護指示書",
    "特別訪問看護指示書",
    "在宅患者訪問点滴注射指示書",
    "精神科訪問看護指示書",
    "精神科特別訪問看護指示書",
  ];
  const marked = labels.findIndex(
    (t) =>
      head.includes("○" + t) ||
      head.includes("◯" + t) ||
      head.includes("☑" + t) ||
      head.includes("●" + t) ||
      head.includes("(" + t + ")"),
  );
  if (marked >= 0) return marked;
  let key: number | undefined;
  if (/精神科特別訪問|精神科特別指示|様式17(?:の|ノ|-|ー)2/.test(head)) key = 4;
  else if (/特別訪問看護|様式18/.test(head)) key = 1;
  else if (/精神科訪問看護|様式17/.test(head)) key = 3;
  else if (/訪問看護指示書/.test(head)) key = 0;
  const iv = /点滴注射指示書|訪問点滴指示書/.test(head);
  if (key !== undefined && iv) {
    const ivDates = compact(text).match(/点滴(?:注射)?指示期間(.{0,53})/);
    if (mark) warnings.push("一体型様式の丸囲みから種類の候補を選びました。原本の印を確認してください。");
    else warnings.push("複数の指示書名があります。丸囲みと該当する期間を必ず確認してください。");
    if (mark === "right" || (!mark && ivDates && getDates(ivDates[1].split(/訪問看護|患者氏名/)[0]).length > 0))
      return 2;
  }
  if (key !== undefined) return key;
  if (iv) return 2;
  if (/様式16/.test(head)) return 0;
  return undefined;
}
export function parsePages(pages: Page[], mode: string): ParseResult {
  const transcript = pages
    .map((p) => norm(p.text))
    .join("\n\n")
    .trim()
    .replace(/\uFFFD+/gu, "［確認が必要］");
  const warnings: string[] = [];
  const result: ParseResult = {
    transcript: transcript.slice(0, 45000),
    warnings,
    method: pages.some((p) => p.method === "ocr") ? "日本語AI-OCR" : "PDFの文字抽出",
  };
  const parts = pages.length > 1 ? pages.map((p) => parsePages([p], mode)) : [];
  if (parts.length) {
    const names = new Set(parts.map((r) => clean(r.name || "")).filter(Boolean));
    const dob = new Set(parts.map((r) => r.birth).filter(Boolean));
    if (names.size > 1 || dob.size > 1) {
      result.mixed = true;
      warnings.push(
        "ページごとに患者氏名または生年月日が異なるため、自動入力を止めました。原本と読み取り結果を確認し、同じ患者の書類だけを選び直してください。",
      );
      return result;
    }
    warnings.push("複数ページを読み取りました。すべて同じ患者の書類であることを確認してください。");
  }
  if (pages.some((p) => p.method === "ocr")) warnings.push("手書き文字、小さい文字、丸囲みの判定には誤りが生じます。");
  if (transcript.includes("確認が必要"))
    warnings.push("判読できない箇所があります。該当箇所は原本と照合し、手入力してください。");
  const lines = transcript
      .split(/\r?\n/)
      .map((x) => x.trim())
      .filter(Boolean),
    flat = lines.map(compact);
  const val = (p: RegExp, max = 100) => field(lines, p, max);
  const nameLabel =
    /^(?:(?:被保険者|受給者|患者|利用者)(?:の)?)?(?:氏名(?!カナ)|名[:：])|^(?:患者名|利用者名|患者:)|患者氏名(?!カナ)|受給者氏名/;
  const { joined: name, parts: named } = person(lines, nameLabel, 40);
  if (name) {
    result.name = name;
    [result.last, result.first] = named;
    if (!named[1]) warnings.push("姓と名の区切りを判別できませんでした。姓・名の欄を確認してください。");
  }
  const kanaLabel = /^(?:フリガナ|ふりがな|氏名カナ|ヨミガナ|カナ:)/;
  const { joined: kana, parts: read } = person(lines, kanaLabel, 60);
  if (kana) [result.lastKana, result.firstKana] = read.map(toKana);
  const birth = flat.find((x) => /生年月日|誕生日/.test(x));
  if (birth) {
    const day = getDates(birth.split(/生年月日|誕生日/)[1] || "")[0];
    if (day) result.birth = day;
  }
  const addr = val(/(?:患者)?住所|所在地[:：]/, 170);
  if (addr) result.address = addr;
  const sex = val(/^性別/, 8);
  if (sex && /^女/.test(sex)) result.sex = "女性";
  else if (sex && /^男/.test(sex)) result.sex = "男性";
  const phone = val(/^(?:電話番号|TEL:)/i, 30);
  if (phone && /^[0-9-]+$/.test(phone)) result.phone = phone;
  if (mode === "patient") {
    const card = lines
      .filter((x) => insuranceLine.test(compact(x)) && !/氏名|生年月日/.test(compact(x)))
      .map((x) => x.replace(/\s+/g, " "))
      .join("／")
      .slice(0, 500);
    const title = compact(transcript);
    const target = /介護保険|要介護|要支援/.test(title)
      ? "care"
      : /医療|健康保険|後期高齢者|国民健康/.test(title)
        ? "medical"
        : "insurance";
    if (card) result[target] = japanese(card);
  }
  if (!name) warnings.push("氏名を確認できませんでした。手入力してください。");
  if (!result.birth) warnings.push("生年月日を確認してください。");
  if (!transcript) warnings.push("文書を認識できませんでした。明るい場所で正面から撮影してください。");
  if (mode === "patient") return result;
  const { joined: doctor, parts: signed } = person(
    lines,
    /(?:医師氏名|医師名|担当医師名|主治医名|主治医:|担当医:)/,
    50,
  );
  if (doctor) result.doctor = signed[1] ? signed.join(" ") : doctor;
  const clinic = val(/(?:保険医療機関の名称|保険医療機関名|医療機関(?:の)?名(?:称)?|医療機関[:：]|病院名|医院名)/, 100);
  if (clinic) result.clinic = clinic;
  else {
    const fallback = flat.find((x) => /^.{2,35}(?:クリニック|病院|医院|診療所)$/.test(x));
    if (fallback) result.clinic = fallback;
  }
  const form = compact(transcript).match(/(?:別紙)?様式(?:第)?(17(?:の|ノ|-|ー)2|1[678])/);
  if (form) result.form = "別紙様式" + form[1].replace(/ノ|-|ー/, "の");
  const key = typeFrom(transcript, pages[0]?.mark, warnings);
  if (key !== undefined) result.kind = key;
  else warnings.push("指示書の種類を確認できませんでした。該当する種類を選択してください。");
  const issued = flat.find((x) => /^(指示日|発行日|交付日|指示年月日)/.test(x));
  if (issued && getDates(issued)[0]) result.issued = getDates(issued)[0];
  // Combined paper forms can put both periods on a single line or split
  // the dates across rows. Do not take a date from the other instruction.
  const fields = flat.flatMap((v) => v.split(/(?=(?:訪問看護|(?:在宅患者訪問)?点滴(?:注射)?)指示期間)/));
  for (let i = 0; i < fields.length; i++) {
    const t = fields[i];
    if (!/(?:指示期間|有効期間|^期間[:(])/.test(t)) continue;
    if (key === 2 ? /訪問看護指示期間/.test(t) : /点滴(?:注射)?指示期間/.test(t)) continue;
    const ds = getDates(t.split(/期間/).at(-1) || t);
    for (let j = i + 1; ds.length < 2 && j < fields.length && j <= i + 2; j++) {
      if (!/^[(:〜～~\-]*(?:明治|大正|昭和|平成|令和|[MTSHR]|\d)/i.test(fields[j])) break;
      ds.push(...getDates(fields[j]));
    }
    if (!ds[0]) continue;
    result.start = ds[0];
    if (ds[1] && ds[1] >= ds[0]) result.end = ds[1];
    break;
  }
  for (const t of flat) {
    if (/^指示開始日|^開始日/.test(t) && getDates(t)[0]) result.start = getDates(t)[0];
    if (/^指示終了日|^終了日/.test(t) && getDates(t)[0]) result.end = getDates(t)[0];
  }
  if (!result.start || !result.end)
    warnings.push("原本の期間をすべて特定できませんでした。自動設定した日付を確認してください。");
  if (!result.doctor || !result.clinic) warnings.push("医療機関と医師名を確認してください。");
  const first = flat.findIndex((x) => /(指示事項|指示内容|看護の内容|具体的な指示|留意事項)/.test(x));
  if (first >= 0) {
    const rest = lines[first]
      .replace(
        /^.*?(?:指\s*示\s*事\s*項|指\s*示\s*内\s*容|看護の内容|具体的な指示|留意事項)(?:及び指示事項)?[\s\]:]*/,
        "",
      )
      .trim();
    const content = [rest];
    for (let i = first + 1; i < lines.length; i++) {
      if (
        /^(?:検証用|練習用|保険医療機関|医療機関名|医師氏名|医師名|令和\d+年\d+月\d+日$|上記のとおり|上記の通り|備考|電話番号|FAX[:：]|患者氏名|読[み取]り練習用|[0-9]+\/[0-9]+$)/.test(
          flat[i],
        )
      )
        break;
      content.push(lines[i].replace(/([一-龠ぁ-んァ-ヶ]) +(?=[一-龠ぁ-んァ-ヶ。、])/g, "$1"));
    }
    const raw = content.filter(Boolean).join("\n").trim().slice(0, 8000);
    if (raw) {
      result.raw = raw;
      result.summary = summarize(raw);
    }
  }
  const notes = parts.map((p) => p.raw).filter((s): s is string => !!s);
  if (notes.length > 1) {
    const merged = Array.from(new Set(notes)).join("\n");
    if (merged.length > 8000) warnings.push("指示事項の一部が8,000文字を超えました。全文を別途確認してください。");
    result.raw = merged.slice(0, 8000);
    result.summary = summarize(result.raw);
  }
  if (!result.raw) warnings.push("指示事項を特定できませんでした。読み取った全文と原本をご確認ください。");
  // Whatever was read but has no field of its own is kept for the reader to check.
  const labels: [RegExp, unknown][] = [
    [nameLabel, name],
    [kanaLabel, kana],
    [/生年月日|誕生日/, result.birth],
    [/^(?:患者)?住所|^所在地/, result.address],
    [/^性別/, result.sex],
    [/医師(?:氏)?名|担当医|主治医名|^主治医:/, result.doctor],
    [/医療機関|病院名|医院名/, result.clinic],
    [/^(?:指示日|発行日|交付日|指示年月日)/, result.issued],
    [/期間|^(?:指示)?(?:開始日|終了日)/, result.start && result.end],
    [/指示事項|指示内容|看護の内容|具体的な指示|留意事項/, result.raw],
    [/指示書$|様式/, key !== undefined],
    [/検証|練習用|^[0-9]+\/[0-9]+$/, true],
  ];
  const used = new Set(
    [name, kana, result.address, result.doctor, result.clinic, ...(result.raw || "").split("\n")].map((v) =>
      compact(v || ""),
    ),
  );
  const extra = lines.filter((line, i) => {
    const t = flat[i];
    return (
      (t.match(/[\p{L}\p{N}]/gu) || []).length > 2 &&
      !used.has(t) &&
      !labels.some(([label, value]) => value && label.test(t))
    );
  });
  if (extra.length)
    result.supplement = Array.from(new Set(extra.map((x) => x.replace(/\s+/g, " "))))
      .join("\n")
      .slice(0, 4000);
  for (const key of ["raw", "summary", "supplement"] as const) if (result[key]) result[key] = japanese(result[key]!);
  return result;
}
