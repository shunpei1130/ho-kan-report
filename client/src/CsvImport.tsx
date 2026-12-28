import { useRef, useState } from "react";
import Papa from "papaparse";
import { Download, Upload } from "lucide-react";
import { readOrders, readPatients, readTemplates, type CsvKind, type CsvRow } from "@shared/csv";
import { Message, Modal, Spinner, Units, useDesk, useWork } from "./ui";

const settings = {
  patients: { name: "患者", unit: "名", action: "patient.import", max: 500, need: "姓、名、セイ、メイ、生年月日" },
  orders: { name: "指示書", unit: "件", action: "order.import", max: 500, need: "患者名、指示書種類、指示開始日" },
  templates: {
    name: "テンプレート",
    unit: "件",
    action: "template.import",
    max: 100,
    need: "テンプレート名、テンプレート内容",
  },
};
export async function readTable(file: File, expected?: string[]) {
  if (file.size > 2e6) throw Error("CSVファイルは2MBまでです。");
  const bytes = await file.arrayBuffer();
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    // Excel on Windows in Japanese saves CSV files in this encoding.
    text = new TextDecoder("shift_jis").decode(bytes);
  }
  const { data, errors, meta } = Papa.parse<Record<string, string>>(text.replace(/^\ufeff/, ""), {
    header: true,
    skipEmptyLines: "greedy",
    delimiter: text.split(/\r?\n/, 1)[0].includes("\t") ? "\t" : ",",
  });
  if (errors.some((e) => e.type === "Quotes"))
    throw Error('CSVファイルを読み込めません。引用符（"）の数を確認してください。');
  if (!meta.fields?.length || !data.length) throw Error("1行目に項目名、2行目以降にデータを入れてください。");
  if (
    expected &&
    (meta.fields.length !== expected.length || !expected.every((k) => meta.fields!.includes(k)) || errors.length)
  )
    throw Error(
      "列の数と項目名を確認してください。使えるのは「" +
        expected.join("・") +
        "」の" +
        expected.length +
        "列だけです。",
    );
  return data;
}
export function CsvImport({ kind, close }: { kind: CsvKind; close: (ids?: string[]) => void }) {
  const { s, act, download } = useDesk();
  const { working, error, run } = useWork();
  const [file, setFile] = useState(""),
    [rows, setRows] = useState<CsvRow<unknown>[]>([]);
  const input = useRef<HTMLInputElement>(null),
    c = settings[kind];
  const read = (f: File) =>
    run(async () => {
      setRows([]);
      setFile(f.name);
      const table = await readTable(f);
      if (table.length > c.max) throw Error("一度に登録できるのは" + c.max + c.unit + "までです。");
      setRows(
        kind === "patients"
          ? readPatients(table, s.patients)
          : kind === "orders"
            ? readOrders(table, s)
            : readTemplates(table, s.templates),
      );
    });
  const good = rows.filter((r) => r.value),
    bad = rows.length - good.length;
  const save = () =>
    run(async () => {
      const r = await act(
        c.action,
        { rows: good.map((x) => x.value) },
        c.name + "を" + good.length + c.unit + "登録しました。",
      );
      close(r.ids || []);
    });
  return (
    <Modal
      title={c.name + "のCSVインポート"}
      onClose={() => close()}
      busy={working}
      size={rows.length ? "lg" : "md"}
      foot={
        <>
          <Message text={error} bad />
          <div className="inline end">
            <button className="btn" disabled={working} onClick={() => close()}>
              キャンセル
            </button>
            <button className="btn primary" disabled={working || !good.length} onClick={save}>
              {working && <Spinner />}
              {good.length ? good.length + c.unit + "を登録" : "登録"}
            </button>
          </div>
        </>
      }
    >
      <div className="stack">
        {kind !== "templates" && (
          <p className="note">練習用のCSVだけを選んでください。実在する患者の台帳や指示書は取り込めません。</p>
        )}
        <p>
          1行目が項目名のCSVファイルを選択してください。必要な項目は、{c.need}です。文字コードは
          <span className="unit">UTF-8</span>と<span className="unit">Shift_JIS</span>に対応しています。
        </p>
        <input
          ref={input}
          type="file"
          hidden
          aria-label="CSVファイル"
          accept=".csv,.tsv,.txt,text/csv"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) read(f);
          }}
        />
        <div className="inline">
          <button className="btn outline" disabled={working} onClick={() => input.current?.click()}>
            <Upload size={17} />
            CSVファイルを選択
          </button>
          <button className="link" onClick={() => download("sample", { kind })}>
            <Download size={16} />
            CSVサンプル
          </button>
        </div>
        {!!rows.length && (
          <>
            <p role="status">
              <b>{file}</b>：{good.length + c.unit}を登録できます。
              {bad > 0 && <span className="danger">{bad + c.unit}は、内容を直すまで登録できません。</span>}
            </p>
            <div className="table-wrap short">
              <table className="table check-table">
                <thead>
                  <tr>
                    <th scope="col">行</th>
                    <th scope="col">{c.name}</th>
                    <th scope="col">内容</th>
                    <th scope="col">確認結果</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.line}>
                      <td data-label="行">{r.line}</td>
                      <td data-label={c.name}>
                        <b>{r.title}</b>
                      </td>
                      <td data-label="内容">
                        <Units text={r.detail} />
                      </td>
                      <td data-label="確認結果" className={r.value ? "" : "danger"}>
                        {r.value ? "登録できます" : r.problems.join(" ")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
