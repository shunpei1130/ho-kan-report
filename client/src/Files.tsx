import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  GripVertical,
  ImageUp,
  Paperclip,
  RotateCw,
  ScanLine,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { tiers, type Original, type ParseResult } from "@shared/schema";
import { Advice, Blank, errMsg, Loading, Message, Modal, Spinner, useDesk, useWork } from "./ui";
import { quota } from "./Dashboard";
import { rpc } from "@/lib/queryClient";

// One paper: either already saved with an instruction (id) or chosen on this device (blob).
export type Paper = { key: string; name: string; type: string; id?: string; blob?: Blob; pages: number };
export const savedPapers = (files: Original[]): Paper[] =>
  files.map((f) => ({ key: f.id, id: f.id, name: f.name, type: f.type, pages: f.pages }));

// The server accepts requests of up to about 4.5MB, and base64 adds a third.
export const uploadLimit = 3e6;
const accept = "image/jpeg,image/png,image/webp,image/heic,image/heif,application/pdf";
async function shrink(blob: Blob, max: number, sides = [2400, 2000, 1600, 1200, 900]) {
  const bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" }).catch(() => null);
  if (!bitmap) throw Error("この画像を開けませんでした。JPEG、PNG、WebPまたはPDFを選択してください。");
  try {
    const canvas = document.createElement("canvas");
    for (const side of sides) {
      const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
      canvas.width = Math.round(bitmap.width * scale);
      canvas.height = Math.round(bitmap.height * scale);
      const g = canvas.getContext("2d")!;
      g.fillStyle = "#fff";
      g.fillRect(0, 0, canvas.width, canvas.height);
      g.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const small = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/jpeg", side > 1600 ? 0.82 : 0.72));
      if (small && small.size <= max) return small;
    }
  } finally {
    bitmap.close();
  }
  throw Error("画像の容量を小さくできませんでした。枚数を減らして選び直してください。");
}
// Photos taken with a phone are larger than a request can carry, so reduce them on this device.
async function prepare(file: File): Promise<Paper> {
  const name = file.name || "写真.jpg",
    pdf = file.type === "application/pdf" || /\.pdf$/i.test(name),
    image = file.type.startsWith("image/") || /\.(jpe?g|png|webp|hei[cf])$/i.test(name);
  if (!pdf && !image) throw Error("「" + name + "」は追加できません。写真またはPDFを選択してください。");
  if (pdf && file.size > uploadLimit)
    throw Error("「" + name + "」は3MBを超えています。ページを分けるか、容量を小さくしてください。");
  const usable = /^image\/(jpeg|png|webp)$/.test(file.type);
  const blob = pdf || (usable && file.size <= 1.2e6) ? file : await shrink(file, uploadLimit);
  return { key: crypto.randomUUID(), name, type: pdf ? "application/pdf" : blob.type, blob, pages: 1 };
}
export const encode = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(Error("ファイルを開けませんでした。もう一度選択してください。"));
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.readAsDataURL(blob);
  });
// Everything to be read together has to fit in one request.
async function fit(papers: Paper[]) {
  const total = (list: Blob[]) => list.reduce((n, b) => n + b.size, 0);
  let blobs = papers.map((p) => p.blob!);
  if (papers.length > 8) throw Error("一度に読み取れるのは8ファイルまでです。");
  if (total(blobs) > uploadLimit) {
    const images = blobs.filter((b) => b.type !== "application/pdf"),
      room = (uploadLimit - total(blobs) + total(images)) / images.length;
    if (!images.length || room < 1e5) throw Error("一度に読み取れる容量は合計3MBまでです。分けて選択してください。");
    blobs = await Promise.all(blobs.map((b) => (images.includes(b) && b.size > room ? shrink(b, room) : b)));
  }
  return Promise.all(blobs.map(async (b, i) => ({ name: papers[i].name.slice(-190), data: await encode(b) })));
}

// Values read from a paper fill empty fields and replace earlier readings,
// but never what a person has typed.
export function useFill<T extends Record<string, unknown>>(initial: T) {
  const start = useRef(initial),
    read = useRef<Partial<T>>({});
  return (current: T, found: Partial<T>): T => {
    const next = { ...current };
    for (const key of Object.keys(initial) as (keyof T)[]) {
      const value = found[key];
      if (value === undefined || value === "") continue;
      if (["", start.current[key], read.current[key]].includes(current[key] as never)) next[key] = value as T[keyof T];
    }
    read.current = { ...read.current, ...found };
    return next;
  };
}

function useFilePicker(run: (files: File[]) => void) {
  const input = useRef<HTMLInputElement>(null);
  return {
    open: () => input.current?.click(),
    element: (props: { multiple?: boolean; capture?: "environment"; label: string }) => (
      <input
        ref={input}
        type="file"
        hidden
        aria-label={props.label}
        multiple={props.multiple}
        capture={props.capture}
        accept={props.capture ? "image/*" : accept}
        onChange={(e) => {
          const files = Array.from(e.target.files || []);
          e.target.value = "";
          if (files.length) run(files);
        }}
      />
    ),
  };
}
// Reads papers into the form. With `papers`, the same files are also kept as originals.
export function Reader({
  mode,
  apply,
  papers,
  setPapers,
  setBusy,
}: {
  mode: "patient" | "order";
  apply: (r: ParseResult) => void;
  papers?: Paper[];
  setPapers?: (list: Paper[]) => void;
  setBusy: (busy: boolean) => void;
}) {
  const { s, reload } = useDesk();
  const { working, error, run } = useWork(),
    [result, setResult] = useState<ParseResult | null>(null);
  const [drop, setDrop] = useState(false);
  useEffect(() => {
    setBusy(working);
    return () => setBusy(false);
  }, [working]);
  const add = (list: Paper[]) => {
    if (!papers || !setPapers) return;
    if (papers.length + list.length > 40) throw Error("1件の指示書に保存できる原本は40ファイルまでです。");
    setPapers([...papers, ...list]);
  };
  const read = async (list: Paper[]) => {
    add(list);
    setResult(null);
    const r = await rpc<ParseResult>("/scan", { mode, files: await fit(list) });
    setResult(r);
    if (!r.mixed) apply(r);
    // The number of readings used this month has changed.
    await reload();
  };
  const scan = (files: File[]) => run(async () => read(await Promise.all(files.map(prepare))));
  const keep = (files: File[]) => run(async () => add(await Promise.all(files.map(prepare))));
  const camera = useFilePicker(scan),
    choose = useFilePicker(scan),
    attach = useFilePicker(keep);
  const sample = () =>
    run(async () => {
      const { name, data } = await rpc("/sample", { mode });
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      const blob = new Blob([bytes], { type: "application/pdf" });
      await read([{ key: crypto.randomUUID(), name, type: blob.type, blob, pages: 1 }]);
    });
  return (
    <div
      className={"reader " + (drop ? "over" : "")}
      onDragOver={(e) => {
        if (!papers || !e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setDrop(true);
      }}
      onDragLeave={() => setDrop(false)}
      onDrop={(e) => {
        if (!papers) return;
        e.preventDefault();
        setDrop(false);
        if (!working && e.dataTransfer.files.length) keep(Array.from(e.dataTransfer.files));
      }}
    >
      {camera.element({ capture: "environment", label: "撮影して読み取り" })}
      {choose.element({ multiple: true, label: "画像・PDFを選択" })}
      <div className="inline">
        <button type="button" className="btn outline" disabled={working} onClick={camera.open}>
          <Camera size={18} />
          撮影して読み取り
        </button>
        <button type="button" className="btn outline" disabled={working} onClick={choose.open}>
          <ImageUp size={18} />
          画像・PDFを選択（複数可）
        </button>
        {papers && (
          <>
            {attach.element({ multiple: true, label: "写真・PDFを追加" })}
            <button type="button" className="btn" disabled={working} onClick={attach.open}>
              <Paperclip size={17} />
              写真・PDFを追加
            </button>
          </>
        )}
        <button type="button" className="link" disabled={working} onClick={sample}>
          <ScanLine size={16} />
          架空の見本で試す
        </button>
      </div>
      <p className="muted micro">
        書類はサーバーで処理します。実際の患者の書類は撮影・選択しないでください。
        {papers && "「写真・PDFを追加」は、読み取らずに原本だけを保存します。"}
        今月のAI読み取り：{quota(s.usage.ocr, tiers[s.settings.tier].ocr, "回")}
      </p>
      {working && (
        <div className="reading-now" role="status">
          <Spinner />
          書類を処理しています。枚数が多いと時間がかかります。
        </div>
      )}
      <Message text={error} bad />
      {result && (
        <div className="stack tight">
          {!result.mixed && (
            <Message text={result.method + "で読み取り、入力欄に反映しました。保存する前に原本と見比べてください。"} />
          )}
          <Advice list={result.warnings} />
          <details className="more">
            <summary>読み取った全文を確認</summary>
            <pre>{result.transcript || "文字を認識できませんでした。"}</pre>
          </details>
        </div>
      )}
    </div>
  );
}

const usePreview = (paper: Paper | undefined, page: number, thumb = false) =>
  useQuery({
    queryKey: ["preview", paper?.key, page, thumb],
    enabled: !!paper,
    staleTime: Infinity,
    gcTime: 300000,
    queryFn: async (): Promise<{ src: string; pages: number }> => {
      const { id, blob, name, type } = paper!;
      if (blob && type !== "application/pdf")
        return { src: "data:" + type + ";base64," + (await encode(blob)), pages: 1 };
      return rpc("/preview", {
        page,
        thumb,
        ...(id ? { id } : { upload: { name: name.slice(-190), data: await encode(blob!) } }),
      });
    },
  });
export function Thumb({ paper }: { paper: Paper }) {
  const { data } = usePreview(paper, 1, true);
  return (
    <span className="thumb" aria-hidden="true">
      {data ? <img src={data.src} alt="" /> : <FileText size={18} />}
    </span>
  );
}
export function PaperList({ papers, change }: { papers: Paper[]; change: (list: Paper[]) => void }) {
  const list = useRef<HTMLUListElement>(null),
    [held, setHeld] = useState(""),
    [open, setOpen] = useState("");
  const move = (key: string, to: number) => {
    const from = papers.findIndex((p) => p.key === key);
    if (from === to || to < 0 || to >= papers.length) return;
    const next = [...papers];
    next.splice(to, 0, ...next.splice(from, 1));
    change(next);
  };
  if (!papers.length) return <p className="no-papers">追加された原本ファイルはありません</p>;
  return (
    <>
      <ul className="papers" ref={list}>
        {papers.map((p, i) => (
          <li key={p.key} className={held === p.key ? "held" : ""}>
            <button
              type="button"
              className="grip"
              aria-label={p.name + "を並べ替え（上下キーで移動）"}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                setHeld(p.key);
              }}
              onPointerMove={(e) => {
                if (held !== p.key) return;
                const at = Array.from(list.current!.children).findIndex((el) => {
                  const box = el.getBoundingClientRect();
                  return e.clientY >= box.top && e.clientY <= box.bottom;
                });
                if (at >= 0) move(p.key, at);
              }}
              onPointerUp={() => setHeld("")}
              onPointerCancel={() => setHeld("")}
              onKeyDown={(e) => {
                const step = { ArrowUp: -1, ArrowDown: 1 }[e.key];
                if (!step) return;
                e.preventDefault();
                move(p.key, i + step);
              }}
            >
              <GripVertical size={17} />
            </button>
            <button type="button" className="paper-open" onClick={() => setOpen(p.key)}>
              <Thumb paper={p} />
              <span>{p.name}</span>
            </button>
            <button
              type="button"
              className="icon-btn"
              aria-label={p.name + "を削除"}
              onClick={() => change(papers.filter((x) => x !== p))}
            >
              <X size={17} />
            </button>
          </li>
        ))}
      </ul>
      {papers.length > 1 && <p className="muted micro">左のつまみをドラッグすると並べ替えられます。</p>}
      {open && <Viewer papers={papers} start={open} close={() => setOpen("")} />}
    </>
  );
}
function Sheet({ src, turn, zoom, label }: { src: string; turn: number; zoom: number; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let gone = false;
    const img = new Image();
    img.onload = () => {
      const c = ref.current;
      if (gone || !c) return;
      const { naturalWidth: w, naturalHeight: h } = img;
      [c.width, c.height] = turn % 180 ? [h, w] : [w, h];
      const g = c.getContext("2d")!;
      g.translate(c.width / 2, c.height / 2);
      g.rotate((turn * Math.PI) / 180);
      g.drawImage(img, -w / 2, -h / 2);
    };
    img.src = src;
    return () => {
      gone = true;
    };
  }, [src, turn]);
  return <canvas ref={ref} role="img" aria-label={label} style={{ width: zoom + "%" }} />;
}
export function Viewer({ papers, start, close }: { papers: Paper[]; start: string; close: () => void }) {
  const { download } = useDesk();
  const [key, setKey] = useState(start),
    [page, setPage] = useState(1),
    [turn, setTurn] = useState(0),
    [zoom, setZoom] = useState(100);
  const at = Math.max(
      0,
      papers.findIndex((p) => p.key === key),
    ),
    paper = papers[at];
  const view = usePreview(paper, page),
    pages = view.data?.pages || paper?.pages || 1;
  const turnTo = (p: Paper) => {
    setKey(p.key);
    setPage(1);
    setTurn(0);
    setZoom(100);
  };
  return (
    <Modal title={paper.name} size="viewer" onClose={close}>
      <div className="viewer-tools">
        <div className="inline">
          <button className="icon-btn" aria-label="縮小" disabled={zoom <= 50} onClick={() => setZoom(zoom - 25)}>
            <ZoomOut size={19} />
          </button>
          <button className="zoom" aria-label={"表示倍率" + zoom + "%。元に戻す"} onClick={() => setZoom(100)}>
            {zoom}%
          </button>
          <button className="icon-btn" aria-label="拡大" disabled={zoom >= 300} onClick={() => setZoom(zoom + 25)}>
            <ZoomIn size={19} />
          </button>
          <button className="icon-btn" aria-label="右に回転" onClick={() => setTurn((turn + 90) % 360)}>
            <RotateCw size={18} />
          </button>
          {pages > 1 && (
            <>
              <button
                className="icon-btn"
                aria-label="前のページ"
                disabled={page < 2}
                onClick={() => setPage(page - 1)}
              >
                <ChevronLeft size={19} />
              </button>
              <span>
                {page} / {pages}
              </span>
              <button
                className="icon-btn"
                aria-label="次のページ"
                disabled={page >= pages}
                onClick={() => setPage(page + 1)}
              >
                <ChevronRight size={19} />
              </button>
            </>
          )}
        </div>
        {paper.id && (
          <button className="btn sm-btn" onClick={() => download("original", { id: paper.id })}>
            <Download size={16} />
            ダウンロード
          </button>
        )}
      </div>
      <div className="viewer-body">
        {papers.length > 1 && (
          <div className="viewer-rail">
            {papers.map((p, i) => (
              <button
                key={p.key}
                aria-label={i + 1 + "：" + p.name}
                aria-current={p === paper}
                onClick={() => turnTo(p)}
              >
                <Thumb paper={p} />
                {i + 1}
              </button>
            ))}
          </div>
        )}
        <div className="viewer-sheet" tabIndex={0}>
          {view.data ? (
            <Sheet src={view.data.src} turn={turn} zoom={zoom} label={paper.name + " " + page + "ページ目"} />
          ) : view.isError ? (
            <Blank title="原本を表示できませんでした" info={errMsg(view.error)}>
              <button className="btn" onClick={() => view.refetch()}>
                もう一度開く
              </button>
            </Blank>
          ) : (
            <Loading text="原本を開いています" />
          )}
        </div>
      </div>
    </Modal>
  );
}
