const uploadMB = import.meta.env.VITE_CLOUD === "1" ? 3 : 6.5;
import { useEffect, useRef, useState } from "react";
import {
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  File,
  FileImage,
  FilePlus2,
  Maximize2,
  Minimize2,
  Paperclip,
  RotateCw,
  ScanLine,
  Trash2,
  Upload,
  ZoomIn,
  ZoomOut,
  X,
} from "lucide-react";
import { kinds, type Attachment, type Order, type ParseResult } from "@shared/schema";
import { Blank, errMsg, Message, Modal, Spinner, useDesk, useWork } from "./ui";
import { rpc } from "@/lib/queryClient";

const read = (f: File) =>
  new Promise<Attachment>((resolve, reject) => {
    const ok = ["application/pdf", "image/png", "image/jpeg", "image/webp"];
    if (!ok.includes(f.type)) return reject(Error("JPEG、PNG、WebPまたはPDFを選択してください。"));
    if (f.size > uploadMB * 1024 * 1024)
      return reject(Error(`ファイルは合計${uploadMB}MB以下にしてください。`));
    const fr = new FileReader();
    fr.onerror = () => reject(Error("ファイルを開けませんでした。"));
    fr.onload = () => resolve({ name: f.name.slice(-96), data: (fr.result as string).split(",")[1] });
    fr.readAsDataURL(f);
  });
export function Picker({
  files,
  change,
  disabled = false,
}: {
  files: Attachment[];
  change: (f: Attachment[]) => void;
  disabled?: boolean;
}) {
  const ref = useRef<HTMLInputElement>(null),
    camera = useRef<HTMLInputElement>(null);
  const { working, error, run } = useWork(),
    [drag, setDrag] = useState(false);
  const incoming = (list: FileList | null) => {
    if (!list?.length || working || disabled) return;
    const all = Array.from(list);
    run(async () => {
      if (files.length + all.length > 8) throw Error("一度に選べるのは8ファイルまでです。");
      if (
        files.reduce((s, f) => s + f.data.length * 0.75, 0) + all.reduce((s, f) => s + f.size, 0) >
        uploadMB * 1024 * 1024
      )
        throw Error(`一度に選べる容量は合計${uploadMB}MBまでです。分けて追加してください。`);
      change([...files, ...(await Promise.all(all.map(read)))]);
    });
  };
  return (
    <div className="stack tight">
      <div
        className={"dropzone " + (drag ? "dragging" : "")}
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          incoming(e.dataTransfer.files);
        }}
      >
        <input
          type="file"
          hidden
          aria-label="原本ファイル"
          multiple
          accept="image/jpeg,image/png,image/webp,application/pdf,.pdf,.jpg,.jpeg,.png,.webp"
          ref={ref}
          onChange={(e) => {
            incoming(e.target.files);
            e.target.value = "";
          }}
        />
        <input
          type="file"
          hidden
          aria-label="カメラで撮影"
          accept="image/*"
          capture="environment"
          ref={camera}
          onChange={(e) => {
            incoming(e.target.files);
            e.target.value = "";
          }}
        />
        <div className="inline">
          <button className="btn sm-btn" disabled={working || disabled} onClick={() => ref.current?.click()}>
            {working ? <Spinner /> : <Upload size={15} />}写真・PDFを選ぶ
          </button>
          <button
            className="btn sm-btn mobile-camera"
            disabled={working || disabled}
            onClick={() => camera.current?.click()}
          >
            <Camera size={16} />
            撮影する
          </button>
          <small>JPEG・PNG・WebP・PDF / 8件、合計{uploadMB}MBまで</small>
        </div>
      </div>
      {files.map((f, i) => (
        <div className="picked" key={i}>
          <Paperclip size={14} />
          <span>{f.name}</span>
          <small>{Math.ceil((f.data.length * 0.75) / 1024)} KB</small>
          <button
            type="button"
            className="icon-btn"
            aria-label={f.name + "を取り除く"}
            disabled={disabled}
            onClick={() => change(files.filter((_, j) => i !== j))}
          >
            <X size={15} />
          </button>
        </div>
      ))}
      <Message text={error} bad />
    </div>
  );
}
export function Scanner({
  files,
  change,
  apply,
  block,
  patient = false,
  expanded = false,
}: {
  files: Attachment[];
  change: (files: Attachment[]) => void;
  apply: (r: ParseResult) => void;
  block: (msg: string) => void;
  patient?: boolean;
  expanded?: boolean;
}) {
  const [opened, setOpened] = useState(expanded),
    [result, setResult] = useState<ParseResult | null>(null),
    [preview, setPreview] = useState(false);
  const { working, error, run, setError } = useWork();
  const handle = (f: Attachment[]) => {
    change(f);
    setResult(null);
    setError("");
    block("");
  };
  const scan = () =>
    run(async () => {
      if (!files.length) throw Error("架空の書類を選ぶか、サンプルを追加してください。");
      block("書類を読み取っています。結果を確認してから保存してください。");
      setResult(null);
      let data: ParseResult;
      try {
        data = await rpc("/scan", { files, mode: patient ? "patient" : "order" });
      } catch (e) {
        block("");
        throw e;
      }
      setResult(data);
      if (data.mixed) {
        block("患者情報の異なる書類があります。添付書類を選び直してください。");
        return;
      }
      block("");
      apply(data);
    });
  return (
    <div className="scanner">
      <button className="scan-header" aria-expanded={opened} onClick={() => setOpened(!opened)}>
        <ScanLine size={18} />
        <b>{patient ? "保険証・医療証などを読み取る" : "原本の添付・AI読み取り"}</b>
        {!!files.length && <small>{files.length}件</small>}
        <ChevronRight size={17} className={opened ? "down" : ""} />
      </button>
      {opened && (
        <div className="scan-body stack tight">
          <p className="micro muted">
            {patient
              ? "氏名や生年月日を読み取ります。ここで選んだ画像は台帳には保存しません。"
              : "添付した書類は、登録時に原本として保存します。読み取りをせず手入力もできます。"}{" "}
            実在の書類は使用しないでください。
          </p>
          <Picker files={files} change={handle} disabled={working} />
          <div className="inline scan-actions">
            <button className="btn primary sm-btn" disabled={working || !files.length} onClick={scan}>
              {working ? <Spinner /> : <ScanLine size={15} />}
              {working ? "処理中…" : "読み取って入力"}
            </button>
            {!!files.length && (
              <button className="btn sm-btn" onClick={() => setPreview(true)}>
                <FileImage size={15} />
                原本を確認
              </button>
            )}
            {!files.length && (
              <button
                type="button"
                className="link"
                disabled={working}
                onClick={() =>
                  run(async () => handle([await rpc("/sample", { mode: patient ? "patient" : "order" })]))
                }
              >
                サンプルを使う
              </button>
            )}
          </div>
          <Message text={error} bad />
          {result && (
            <div className="stack tight">
              {!result.mixed && (
                <Message
                  text={result.method + "で読み取りました。反映された項目を原本と照合してください。"}
                />
              )}
              {result.warnings.length > 0 && <div className="advice">{result.warnings.join("\n")}</div>}
              <details className="plain-details">
                <summary>読み取った全文を確認</summary>
                <pre>{result.transcript || "文字を認識できませんでした。"}</pre>
              </details>
            </div>
          )}
        </div>
      )}
      {preview && <Viewer uploads={files} quit={() => setPreview(false)} />}
    </div>
  );
}
export function Viewer({
  order,
  uploads,
  file,
  quit,
}: {
  order?: Order;
  uploads?: Attachment[];
  file?: string;
  quit: () => void;
}) {
  const { s, can, act, ask, download } = useDesk();
  const list = order
    ? order.files.map((f) => ({ id: f.id, name: f.name, pages: f.pages }))
    : uploads!.map((f, i) => ({ id: String(i), name: f.name, pages: 1 }));
  const [idx, setIdx] = useState(
      Math.max(
        0,
        list.findIndex((f) => f.id === file),
      ),
    ),
    [page, setPage] = useState(1),
    [turn, setTurn] = useState(0),
    [zoom, setZoom] = useState(100),
    [add, setAdd] = useState(false),
    [pending, setPending] = useState<Attachment[]>([]),
    [full, setFull] = useState(false);
  const i = Math.min(idx, list.length - 1),
    current = list[i];
  const [view, setView] = useState<{ src: string; pages: number } | null>(null),
    [problem, setProblem] = useState("");
  const { working, error, run } = useWork();
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [retry, setRetry] = useState(0);
  const ref = current?.id;
  const opts = (n: number) => (order ? { id: list[n].id } : { upload: uploads![n] });
  useEffect(() => {
    let gone = false;
    setView(null);
    setProblem("");
    if (current)
      rpc("/preview", { ...opts(i), page })
        .then((r) => {
          if (!gone) setView(r);
        })
        .catch((e) => {
          if (!gone) setProblem(errMsg(e));
        });
    return () => {
      gone = true;
    };
  }, [ref, page, retry]);
  useEffect(() => {
    let gone = false;
    (async () => {
      for (let n = 0; n < list.length; n++)
        if (!gone && !thumbs[list[n].id]) {
          const key = list[n].id;
          try {
            const { src } = await rpc("/preview", { ...opts(n), page: 1, thumb: true });
            if (!gone) setThumbs((prev) => ({ ...prev, [key]: src }));
          } catch {
            /* The selected page reports the detailed error. */
          }
        }
    })();
    return () => {
      gone = true;
    };
  }, [list.map((f) => f.id).join(",")]);
  const switchTo = (n: number) => {
    setIdx(n);
    setPage(1);
    setTurn(0);
    setZoom(100);
  };
  const pages = view?.pages || current?.pages || 1;
  const remove = () =>
    run(async () => {
      if (
        !(await ask(
          current.name + "を原本から削除します。この操作は元に戻せません。",
          "削除する",
          true,
          "原本を削除しますか？",
        ))
      )
        return;
      await act("removeFile", { id: order!.id, file: ref }, "原本を削除しました");
      switchTo(0);
    });
  const upload = () =>
    run(async () => {
      if (!pending.length) throw Error("ファイルを選択してください。");
      await act("attach", { id: order!.id, files: pending }, "原本を追加しました");
      switchTo(list.length);
      setPending([]);
      setAdd(false);
    });
  return (
    <Modal
      size="viewer"
      title={current?.name || "原本を追加"}
      subtitle={order ? kinds[order.kind] : "登録前のプレビュー"}
      onClose={quit}
      guard={working}
    >
      <div className={"viewer-shell " + (full ? "immersive" : "")}>
        <div className="viewer-top">
          <div className="inline">
            <button
              className="icon-btn"
              disabled={!current || zoom <= 40}
              aria-label="縮小"
              onClick={() => setZoom(zoom - 20)}
            >
              <ZoomOut size={18} />
            </button>
            <button className="zoom-value" aria-label="100%に戻す" onClick={() => setZoom(100)}>
              {zoom}%
            </button>
            <button
              className="icon-btn"
              disabled={!current || zoom >= 300}
              aria-label="拡大"
              onClick={() => setZoom(zoom + 20)}
            >
              <ZoomIn size={18} />
            </button>
            <button
              className="icon-btn"
              disabled={!current}
              aria-label="右に回転"
              onClick={() => setTurn((t) => (t + 90) % 360)}
            >
              <RotateCw size={17} />
            </button>
            {pages > 1 && (
              <>
                <button
                  className="icon-btn"
                  disabled={page === 1}
                  onClick={() => setPage(page - 1)}
                  aria-label="前のページ"
                >
                  <ChevronLeft size={18} />
                </button>
                {page} / {pages}
                <button
                  className="icon-btn"
                  disabled={page >= pages}
                  onClick={() => setPage(page + 1)}
                  aria-label="次のページ"
                >
                  <ChevronRight size={18} />
                </button>
              </>
            )}
            <button
              className="icon-btn"
              aria-label={full ? "全画面を解除" : "全画面で見る"}
              onClick={() => setFull(!full)}
            >
              {full ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
            </button>
          </div>
          {order && (
            <div className="inline">
              {current && (
                <button className="btn sm-btn" onClick={() => download("original", ref)}>
                  <Download size={15} />
                  保存
                </button>
              )}
              {can && (
                <>
                  <button className="btn sm-btn" onClick={() => setAdd(!add)}>
                    <FilePlus2 size={15} />
                    追加
                  </button>
                  {current && (
                    <button
                      className="icon-btn danger"
                      disabled={working}
                      aria-label="原本を削除"
                      onClick={remove}
                    >
                      <Trash2 size={16} />
                    </button>
                  )}
                </>
              )}
            </div>
          )}
        </div>
        {add && (
          <div className="inline add-attachment">
            <Picker files={pending} change={setPending} disabled={working} />
            <button className="btn primary sm-btn" disabled={working || !pending.length} onClick={upload}>
              {working && <Spinner />}追加して保存
            </button>
          </div>
        )}
        <Message text={error} bad />
        <div className="viewer-inner">
          {list.length > 1 && (
            <aside className="thumbrail">
              {list.map((f, n) => (
                <button
                  key={f.id}
                  className={i === n ? "chosen" : ""}
                  onClick={() => switchTo(n)}
                  aria-label={f.name + "を表示"}
                >
                  {thumbs[f.id] ? <img src={thumbs[f.id]} alt="" /> : <File size={16} />}
                  <small>
                    {n + 1} / {list.length}
                  </small>
                </button>
              ))}
            </aside>
          )}
          <div className="canvas-bg">
            {!current ? (
              <Blank title="原本がありません" info={can ? "「追加」から画像やPDFを添付してください。" : ""} />
            ) : problem ? (
              <Blank title={problem}>
                <button className="btn" onClick={() => setRetry((x) => x + 1)}>
                  もう一度試す
                </button>
              </Blank>
            ) : view ? (
              <div
                className={"paper-box " + (turn % 180 ? "rotated" : "")}
                style={{ width: zoom + "%", height: zoom + "%" }}
              >
                <img
                  src={view.src}
                  style={{ transform: "rotate(" + turn + "deg)" }}
                  alt={current.name + " " + page + "ページ"}
                />
              </div>
            ) : (
              <div className="loading-view">
                <Spinner />
                原本を開いています
              </div>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}
