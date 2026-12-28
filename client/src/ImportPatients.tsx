import React, { useRef, useState } from "react";
import Papa from "papaparse";
import { Download, Upload } from "lucide-react";
import {
  blankPatient,
  clean,
  limitInfo,
  nice,
  parseDate,
  patientStates,
  sexes,
  type PatientInput,
} from "@shared/schema";
import { F, Message, Modal, Options, Submit, useDesk, useWork } from "./ui";
const columns: Record<keyof Omit<PatientInput, "id">, string[]> = {
  name: ["患者氏名", "氏名", "患者名", "利用者名", "利用者氏名", "名前", "お名前", "name", "patientname"],
  kana: ["フリガナ", "氏名カナ", "フリガナカナ", "氏名フリガナ", "患者名カナ", "カナ", "ヨミガナ", "kana"],
  birth: ["生年月日", "誕生日", "年月日", "birth", "birthday", "dob", "生年月日西暦", "生年月日和暦"],
  number: ["患者番号", "利用者番号", "番号", "ID", "患者ID", "カルテ番号", "患者コード", "number"],
  sex: ["性別", "男女", "sex", "gender"],
  status: ["状態", "ステータス", "介入状況", "利用状況", "status"],
  address: ["住所", "居住地", "address", "所在地", "患者住所"],
  phone: ["電話番号", "電話", "連絡先電話番号", "TEL", "phone", "携帯番号"],
  contact: ["連絡先", "緊急連絡先", "家族", "contact", "続柄"],
  doctor: ["担当医", "主治医", "医師", "主治医名", "医師名", "doctor"],
  clinic: [
    "医療機関",
    "病院",
    "医院",
    "クリニック",
    "病院名",
    "医療機関名",
    "主治医療機関",
    "clinic",
    "hospital",
  ],
  fax: ["医療機関のFAX", "FAX", "FAX番号", "医療機関FAX", "ファックス", "FAX番号医療機関"],
  disease: ["主な疾患", "疾患名", "疾患", "主傷病名", "診断名", "病名", "傷病名", "disease"],
};
type Key = keyof typeof columns;
const normalize = (v: string) => clean(v || "").replace(/[・()（）\-_]/g, "");
const keys = Object.keys(columns) as Key[];
export function ImportPatients() {
  const { s, act, close, download, ask } = useDesk(),
    { working, error, run, setError } = useWork();
  const [header, setHeader] = useState<string[]>([]),
    [rows, setRows] = useState<string[][]>([]),
    [file, setFile] = useState<File | null>(null);
  const [mapping, setMapping] = useState<Record<string, number>>({}),
    [skipped, skip] = useState(new Set<number>());
  const input = useRef<HTMLInputElement>(null);
  const read = (f?: File) =>
    run(async () => {
      if (!f) return;
      setHeader([]);
      setRows([]);
      skip(new Set());
      setFile(null);
      if (f.size > 2e6) throw Error("ファイルは2MB以内にしてください。");
      const bytes = await f.arrayBuffer();
      let text = "";
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      } catch {
        text = new TextDecoder("shift-jis").decode(bytes);
      }
      const csv = Papa.parse<string[]>(text.replace(/^\uFEFF/, ""), {
        delimiter: text.split(/\r?\n/)[0].includes("\t") ? "\t" : ",",
        skipEmptyLines: "greedy",
      });
      if (csv.errors.length) throw Error("データを正しく読み込めません。引用符と区切りを確認してください。");
      const [head, ...data] = csv.data;
      if (!head?.length || !data.length || head.length > 100)
        throw Error("1行目に見出し、2行目以降に患者情報を入れてください。");
      if (data.length > 500) throw Error("一度に読み込めるのは500名までです。");
      setFile(f);
      setHeader(head);
      setRows(data);
      setMapping(
        Object.fromEntries(
          keys.map((k) => [k, head.findIndex((h) => columns[k].some((v) => normalize(v) === normalize(h)))]),
        ),
      );
    });
  const m = limitInfo(s),
    seen = new Set(s.patients.filter((p) => !p.deleted).map((p) => clean(p.name) + p.birth));
  const items = rows.map((row, i) => {
    const value = blankPatient();
    const problems: string[] = [];
    for (const k of keys) {
      const x = (row[mapping[k]] || "").trim();
      if (!x) continue;
      if (k === "birth") {
        const dt = parseDate(x);
        if (!dt || dt > s.today) problems.push("生年月日");
        else value.birth = dt;
      } else if (k === "sex") {
        const sex = ({ 男: "男性", 女: "女性", m: "男性", f: "女性" } as any)[x.toLowerCase()] || x;
        if (!sexes.includes(sex)) problems.push("性別");
        else value.sex = sex;
      } else if (k === "status") {
        if (!patientStates.includes(x as any)) problems.push("状態");
        else value.status = x as any;
      } else value[k] = x;
    }
    if (!value.name) problems.push("氏名なし");
    const sig = clean(value.name) + value.birth;
    if (seen.has(sig)) problems.push("同名・同生年月日");
    if (!problems.length && !skipped.has(i)) seen.add(sig);
    return { value, i, problem: problems.join("、") };
  });
  const targets = items.filter((x) => !x.problem && !skipped.has(x.i)),
    invalid = items.filter((x) => x.problem).length;
  const commit = () =>
    run(async () => {
      if (!targets.length) throw Error("取り込める行がありません。氏名の列と各行を確認してください。");
      if (targets.length + m.used > m.max)
        throw Error("登録上限を超えています。取り込む人数を減らすか、設定でプランを変更してください。");
      if (
        !(await ask(
          targets.length +
            "名を台帳に登録します。" +
            (targets.length < items.length ? "選択していない行、重複・不備のある行は除外されます。" : ""),
          "取り込む",
          false,
          "登録内容の確認",
        ))
      )
        return;
      await act("import", { rows: targets.map((t) => t.value) }, targets.length + "名の患者を登録しました");
      close();
    });
  return (
    <Modal
      title="患者情報の一括取込"
      size="lg"
      onClose={close}
      guard={working}
      foot={
        <Submit
          working={working}
          error={error}
          cancel={close}
          text={targets.length + "名を取り込む"}
          onSave={commit}
        />
      }
    >
      <div className="stack">
        <p className="muted">
          1行目に列名を入れたCSV・TSVファイルを選択してください。UTF-8とShift_JISに対応しています。実在の患者情報は取り込まないでください。
        </p>
        <div className="inline">
          <input
            type="file"
            hidden
            aria-label="患者のCSV・TSV"
            accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values"
            ref={input}
            onChange={(e) => {
              read(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
          <button className="btn" onClick={() => input.current?.click()} disabled={working}>
            <Upload size={16} />
            ファイルを選択
          </button>
          <button className="link" onClick={() => download("sampleCSV")}>
            <Download size={16} />
            記入例をダウンロード
          </button>
        </div>
        {file && (
          <>
            <div className="info">
              {file.name} ・ {items.length}行中{targets.length}件を登録予定{" "}
              {invalid > 0 && "（重複・要確認 " + invalid + "件）"}
            </div>
            <div className="grid2">
              <F title="氏名に使う列" req>
                <select
                  value={mapping.name}
                  onChange={(e) => setMapping({ ...mapping, name: Number(e.target.value) })}
                >
                  <option value="-1">選択してください</option>
                  {header.map((v, i) => (
                    <option key={i} value={i}>
                      {v || "列" + (i + 1)}
                    </option>
                  ))}
                </select>
              </F>
              <F title="生年月日に使う列">
                <select
                  value={mapping.birth}
                  onChange={(e) => setMapping({ ...mapping, birth: Number(e.target.value) })}
                >
                  <option value="-1">取り込まない</option>
                  {header.map((v, i) => (
                    <option key={i} value={i}>
                      {v || "列" + (i + 1)}
                    </option>
                  ))}
                </select>
              </F>
            </div>
            <details className="plain-details">
              <summary>その他の列の対応を確認・変更</summary>
              <div className="grid3">
                {keys
                  .filter((k) => k !== "birth" && k !== "name")
                  .map((k) => (
                    <F key={k} title={columns[k][0]}>
                      <select
                        value={mapping[k]}
                        onChange={(e) => setMapping({ ...mapping, [k]: Number(e.target.value) })}
                      >
                        <option value="-1">取り込まない</option>
                        {header.map((v, i) => (
                          <option key={i} value={i}>
                            {v || "列" + (i + 1)}
                          </option>
                        ))}
                      </select>
                    </F>
                  ))}
              </div>
            </details>
            <div className="line-between">
              <h3>取り込み内容</h3>
              <button
                className="link micro"
                onClick={() => skip(skipped.size ? new Set() : new Set(items.map((x) => x.i)))}
              >
                {skipped.size ? "全選択" : "選択解除"}
              </button>
            </div>
            <div className="import-list">
              {items.map(({ value: v, i, problem }) => (
                <label className="import-item" key={i}>
                  <input
                    aria-label={i + 2 + "行目を選ぶ"}
                    type="checkbox"
                    disabled={!!problem}
                    checked={!problem && !skipped.has(i)}
                    onChange={() => {
                      const next = new Set(skipped);
                      if (next.has(i)) next.delete(i);
                      else next.add(i);
                      skip(next);
                    }}
                  />
                  <small>{i + 2}行目</small>
                  <b>{v.name || "氏名なし"}</b>
                  <span>{nice(v.birth)}</span>
                  <small className={problem ? "danger" : "muted"}>{problem || v.clinic || v.status}</small>
                </label>
              ))}
            </div>
            {invalid > 0 && (
              <small className="muted">
                重複や日付の不備がある行は取り込めません。ファイルを修正して読み込み直してください。
              </small>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
