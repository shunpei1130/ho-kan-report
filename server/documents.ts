import PDFDocument from "pdfkit";
import sharp from "sharp";
import { join } from "node:path";
import { createWorker, OEM, type Worker } from "tesseract.js";
import type { PDFiumLibrary } from "@hyzyla/pdfium/inline";
import { requireIt } from "./storage";

async function render(d: Record<string, string>) {
  const font = join(
    process.cwd(),
    "node_modules/@expo-google-fonts/zen-kaku-gothic-new/400Regular/ZenKakuGothicNew_400Regular.ttf",
  );
  const pdf = new PDFDocument({ size: "A4", margin: 50, font, info: { Title: "訪看しおり" } });
  const chunks: Buffer[] = [];
  const done = new Promise<{ data: string }>((resolve, reject) => {
    pdf.on("data", (chunk) => chunks.push(chunk));
    pdf.on("error", reject);
    pdf.on("end", () => resolve({ data: Buffer.concat(chunks).toString("base64") }));
  });
  const letter = d.kind === "letter",
    fax = d.style === "FAX送付状",
    patient = d.kind === "patient";
  function line(s: string, size = 11, align: "left" | "center" | "right" = "left") {
    pdf.fontSize(size).text(s, { align, lineGap: 4, paragraphGap: 5 });
  }
  pdf.fillColor("#32675D");
  line("訪看しおり　／　架空データ・検証用", 10);
  line(letter ? (fax ? "FAX送付状" : "連絡書") : patient ? "医療証 読み取り練習用" : d.label, 19, "center");
  pdf.fillColor("#192F35");
  if (letter) {
    line(d.dateJP, 11, "right");
    line(d.clinic + "　" + d.doctor + " 先生", 13);
    if (fax) line("送信先 FAX：" + (d.fax || "未記入"));
    line(
      [d.from, d.address, "担当：" + d.owner, d.tel && "TEL：" + d.tel, d.senderFax && "FAX：" + d.senderFax]
        .filter(Boolean)
        .join("\n"),
      10,
      "right",
    );
    line("件名　" + d.subject, 14);
    line(
      "患者氏名　" +
        d.patientName +
        " 様\n生年月日　" +
        (d.birthJP || "未記入") +
        "\n指示書の種類　" +
        d.label +
        "\n希望する指示期間　" +
        d.startJP +
        " 〜 " +
        d.endJP,
    );
    pdf.moveDown(0.6);
    line(d.body);
  } else {
    if (!patient) line(d.form || "", 10, "right");
    const fields = [
      ["患者氏名", d.name],
      ["フリガナ", d.kana],
      ["生年月日", d.birth],
      ["性別", d.sex],
      ["患者住所", d.address],
    ];
    if (!patient)
      fields.push(
        ["主な疾患", d.disease],
        ["医療機関名", d.clinic],
        ["医師氏名", d.doctor],
        ["指示日", d.issued],
        ["指示期間", d.start + " 〜 " + d.end],
      );
    for (const [k, v] of fields) line(k + "：" + (v || ""), 12);
    if (!patient) line("指示内容\n" + (d.raw || ""));
  }
  pdf.end();
  return done;
}

// A rounded outline in the heading is a hint only; never infer a confirmed order.
async function headingMark(image: Buffer) {
  const {
    data,
    info: { width: w, height: h },
  } = await sharp(image)
    .resize({ width: 800, height: 1100, fit: "inside" })
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const end = w * Math.floor(h * 0.3);
  for (let i = 0; i < end; i++) {
    if (data[i] > 145) continue;
    const stack = [i];
    data[i] = 255;
    let l = w,
      r = 0,
      t = h,
      b = 0;
    const xs: number[] = [],
      ys: number[] = [];
    while (stack.length) {
      const p = stack.pop()!,
        x = p % w,
        y = Math.floor(p / w);
      l = Math.min(l, x);
      r = Math.max(r, x);
      t = Math.min(t, y);
      b = Math.max(b, y);
      xs[y] = Math.min(xs[y] ?? w, x);
      ys[y] = Math.max(ys[y] ?? 0, x);
      for (const q of [p - 1, p + 1, p - w, p + w, p - w - 1, p - w + 1, p + w - 1, p + w + 1])
        if (q >= 0 && q < end && data[q] <= 145) {
          data[q] = 255;
          stack.push(q);
        }
    }
    const a = r - l,
      c = b - t;
    if (a < w * 0.13 || a > w * 0.71 || c < h * 0.014 || c > h * 0.115 || a / c < 2.25 || a / c > 19)
      continue;
    let area = 0;
    for (let j = t; j <= b; j++) area += ys[j] - xs[j];
    if (area / (a * (c + 1)) > 0.53 && area / (a * (c + 1)) < 0.91) {
      if (l + r < w * 0.92) return "left";
      if (l + r > w * 1.08) return "right";
    }
  }
  return "";
}

export async function processDocument(msg: any) {
  if (msg.op === "render") return render(msg.body);
  const checks = [],
    pages = [];
  let lib: PDFiumLibrary | undefined, worker: Worker | undefined;
  try {
    for (const src of msg.op === "preview" ? [msg.data] : msg.data) {
      const bytes = Buffer.from(src, "base64");
      const pdf = bytes.subarray(0, 5).toString() === "%PDF-";
      if (pdf) lib ??= await (await import("@hyzyla/pdfium/inline")).PDFiumLibrary.init({ disableBase64Warning: true });
      const doc = pdf ? await lib!.loadDocument(bytes) : null;
      try {
        const n = doc?.getPageCount() ?? 1;
        requireIt(n >= 1 && n <= 24, "PDFは1ファイル24ページまでです。");
        let type = "application/pdf";
        const image = () =>
          sharp(bytes, { limitInputPixels: 32000000, failOn: "error" })
            .rotate()
            .flatten({ background: "#fff" });
        if (!doc) {
          const m = await image().metadata();
          requireIt(
            ["jpeg", "png", "webp"].includes(m.format) && (m.pages ?? 1) === 1,
            "画像形式を確認してください。",
          );
          type = "image/" + m.format;
          if (msg.op === "check") await image().resize(64).png().toBuffer();
        }
        checks.push({ type, pages: n });
        if (msg.op === "scan")
          requireIt(pages.length + n <= 10, "一度に読み取れるのは合計10ページまでです。");
        if (msg.op === "preview") requireIt(msg.page >= 1 && msg.page <= n, "ページ番号を確認してください。");
        for (let i = 0; i < n; i++) {
          if (msg.op === "preview" && msg.page !== i + 1) continue;
          const page = doc?.getPage(i);
          try {
            const { originalWidth: w, originalHeight: h } = page?.getOriginalSize() ?? {
              originalWidth: 1,
              originalHeight: 1,
            };
            requireIt(
              Math.min(w, h) > 0 && Math.max(w, h) <= 25000 && Math.max(w, h) / Math.min(w, h) <= 20,
              "PDFの用紙サイズを確認してください。",
            );
            if (msg.op === "check") continue;
            let text = msg.op === "scan" ? page?.getText().replace(/\r\n/g, "\n").trim() || "" : "";
            const ocr = (text.match(/[一-龠ぁ-んァ-ン0-9]/g) || []).length < 22;
            const side = msg.op === "preview" ? (msg.thumb ? 210 : 1850) : ocr ? 2200 : 950;
            const raw = await page?.render({ scale: side / Math.max(w, h), render: "bitmap" });
            const img = raw
              ? sharp(raw.data, { raw: { width: raw.width, height: raw.height, channels: 4 } })
              : image().resize({ width: side, height: side, fit: "inside" });
            if (msg.op === "preview")
              return {
                src:
                  "data:image/jpeg;base64," +
                  (await img.jpeg({ quality: msg.thumb ? 75 : 85 }).toBuffer()).toString("base64"),
                pages: n,
              };
            const raster = await img.greyscale().png().toBuffer();
            if (ocr) {
              worker ??= await createWorker("jpn", OEM.LSTM_ONLY, {
                langPath: join(process.cwd(), "node_modules/@tesseract.js-data/jpn/4.0.0_best_int"),
                cacheMethod: "none",
                gzip: true,
                errorHandler: () => {},
              });
              text = (await worker.recognize(raster)).data.text;
            }
            pages.push({
              text: text.slice(0, 22000),
              mark: await headingMark(raster),
              method: ocr ? "ocr" : "text",
            });
          } finally {
            page?.close();
          }
        }
      } finally {
        doc?.destroy();
      }
    }
    return msg.op === "scan" ? { pages } : { checks };
  } finally {
    lib?.destroy();
    await worker?.terminate();
  }
}
