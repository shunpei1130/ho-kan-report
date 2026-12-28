"""Isolated worker: render Japanese A4 letters and inspect local document bytes.
The protocol is a single JSON object over stdin and a JSON result over stdout.
No uploaded path or patient-supplied URL is accepted.
"""
import base64
import io
import json
import math
import os
import re
import subprocess
import sys
import warnings
from pathlib import Path

from PIL import Image, ImageOps
import pypdfium2 as pdfium

Image.MAX_IMAGE_PIXELS = 25_000_000
warnings.simplefilter("error", Image.DecompressionBombWarning)
ROOT = Path(__file__).resolve().parents[1]


def encode(data):
    return base64.b64encode(data).decode("ascii")


def init_pdf(title):
    from reportlab.pdfgen import canvas
    from reportlab.lib.pagesizes import A4
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont
    fonts = ROOT / "node_modules/@expo-google-fonts/zen-kaku-gothic-new"
    for name, weight in (("Reg", "500Medium"), ("Bold", "700Bold")):
        pdfmetrics.registerFont(TTFont(name, str(fonts / weight / ("ZenKakuGothicNew_" + weight + ".ttf"))))
    output = io.BytesIO()
    pdf = canvas.Canvas(output, pagesize=A4, pageCompression=1)
    pdf.setAuthor("Perplexity Computer")
    pdf.setTitle(title)
    pdf.setCreator("訪看しおり")
    return pdf, output, A4


def wrap(text, width, size, font="Reg"):
    from reportlab.pdfbase import pdfmetrics
    lines = []
    for paragraph in str(text or "").replace("\r", "").split("\n"):
        line = ""
        used = 0
        for c in paragraph:
            w = pdfmetrics.stringWidth(c, font, size)
            if used + w > width and line:
                # Avoid starting the next line with a Japanese stop or comma.
                if c in "、。）」】！？" and len(line) > 1:
                    lines.append(line[:-1])
                    line = line[-1]
                    used = pdfmetrics.stringWidth(line, font, size)
                else:
                    lines.append(line)
                    line = ""
                    used = 0
            line += c
            used += w
        lines.append(line)
    return lines


def document(d):
    is_sample = d["kind"] in ("sample", "patient")
    is_patient = d["kind"] == "patient"
    fax = d.get("style") == "FAX送付状"
    title = ("医療証 読み取り練習用" if is_patient else d.get("label")) if is_sample else ("FAX送付状" if fax else "連絡書")
    c, out, (w, h) = init_pdf(title + "（検証用）")
    margin = 50
    right = w - margin
    width = right - margin
    ink, dim, rule, wash = "#1A303C", "#445C64", "#92A7AA", "#EEF3F3"

    def line(top, weight=.6, color=rule):
        c.setStrokeColor(color)
        c.setLineWidth(weight)
        c.line(margin, h - top, right, h - top)

    def text(x, top, val, fs=11, bold=False, align="left", color=ink):
        c.setFillColor(color)
        c.setFont("Bold" if bold else "Reg", fs)
        {"left":c.drawString, "center":c.drawCentredString, "right":c.drawRightString}[align](x, h-top, str(val or ""))

    def footer(page, pages):
        line(h - 57)
        text(margin, h-39, "検証用・架空データ　実務での使用不可", 8.5, color=dim)
        text(right, h-39, f"{page} / {pages}", 9, align="right", color=dim)
        c.showPage()

    def completed():
        c.save()
        return {"data":encode(out.getvalue())}

    if is_sample:
        text(margin, 56, "読み取り練習用　架空の書類です", 10, color=dim)
        if not is_patient:
            text(right, 56, d["form"], 10, align="right", color=dim)
        text(w/2, 112, title, 21, True, "center")
        line(136, 1.3, ink)
        fields = [
            ("患者氏名", d["name"]),
            ("フリガナ", d.get("kana")),
            ("生年月日", d.get("birth")),
            ("性別", d.get("sex")),
            ("患者住所", d.get("address")),
        ]
        if not is_patient:
            fields.extend([
                ("主な疾患", d.get("disease")),
                ("医療機関名", d.get("clinic")),
                ("医師氏名", d.get("doctor")),
                ("指示日", d["issued"]),
                ("指示期間", d["start"]+" 〜 "+d["end"]),
            ])
        y = 150
        for label, content in fields:
            if not content or content == "未選択":
                continue
            rows = wrap(content, width-134, 13)
            text(margin+10,y+18,label,12,True)
            for row in rows:
                text(margin+132, y+18, row, 13)
                y += 21
            y += 20
            line(y-9)
        if not is_patient:
            text(margin+10,y+21,"指示事項",13,True)
            y += 52
            for row in wrap(d["raw"],width-20,12)[:8]:
                text(margin+10,y,row,12)
                y+=22
        footer(1,1)
        return completed()

    # Flow the contents and reserve footer space before rendering the page count.
    pages = [[]]
    cursor = 0
    def put(kind, *args):
        pages[-1].append((kind, args))
    def need(height):
        nonlocal cursor
        if cursor + height > h - 77:
            pages.append([])
            put("text",margin,54,title+"（続き）",12,True)
            put("text",right,54,d["dateJP"],10,False,"right")
            put("line",67)
            cursor = 93
    put("text",right,60,d["dateJP"],11,False,"right")
    put("text",w/2,98,title,22,True,"center")
    put("line",117,1.5,ink)
    cursor = 147
    recipient = [(d["clinic"], 13, True),(d["doctor"]+" 先生",13,True)]
    if fax:
        recipient += [("送信先 FAX："+(d.get("fax") or "未記入"),11,False)]
    sender = [(d["from"],10.5,True),(d.get("address"),9.5,False),("担当："+d["owner"],10,False)]
    for field, prefix in (("tel","TEL："),("senderFax","FAX：")):
        if d.get(field):
            sender.append((prefix+d[field],10,False))
    def block(items, width):
        return [(s,size,bold) for value,size,bold in items if value
                for s in wrap(value,width,size,"Bold" if bold else "Reg")]
    left = block(recipient,width*.50)
    rgt = block(sender,width*.46)
    for i in range(max(len(left),len(rgt))):
        need(19)
        y = cursor
        if i<len(left):
            val,size,bold = left[i]
            put("text",margin,y,val,size,bold)
        if i<len(rgt):
            val,size,bold=rgt[i]
            put("text",right,y,val,size,bold,"right")
        cursor+=19
    cursor+=24
    for s in wrap("件名　"+d["subject"],width-4,13,"Bold"):
        need(23)
        put("text",margin,cursor,s,13,True)
        cursor+=22
    cursor+=4
    for label, val in [
        ("患者氏名",d["patientName"]+" 様"),
        ("生年月日", d.get("birthJP") or "未記入"),
        ("指示書の種類",d["label"]),
        ("希望する指示期間",d["startJP"]+" 〜 "+d["endJP"])
    ]:
        ls=wrap(val,width-131,11)
        height=17*len(ls)+14
        need(height+10)
        put("row",cursor,height,label,ls)
        cursor+=height
    cursor+=37
    # Use slightly tighter leading if this avoids a page containing only a signature.
    body=d["body"]
    fs,leading=11.5,21
    for size,step in [(11.5,21),(11,19.5),(10.5,18.5)]:
        ls=wrap(body,width-2,size)
        if cursor+step*len(ls)+28 < h-76:
            fs,leading=size,step
            break
    for s in wrap(body,width-2,fs):
        need(leading)
        put("text",margin,cursor,s,fs)
        cursor+=leading
    need(28)
    put("text",right,cursor+8,"以上",11,False,"right")
    for n, commands in enumerate(pages):
        for cmd,args in commands:
            if cmd=="text":
                text(*args)
            elif cmd=="line":
                line(*args)
            elif cmd=="row":
                top, tall, label, lines=args
                c.setFillColor(wash)
                c.rect(margin,h-top-tall,112,tall,stroke=0,fill=1)
                c.setStrokeColor(rule)
                c.setLineWidth(.5)
                c.rect(margin,h-top-tall,width,tall,stroke=1,fill=0)
                c.line(margin+112,h-top-tall,margin+112,h-top)
                text(margin+9,top+20,label,10,True)
                for j,s in enumerate(lines):
                    text(margin+122,top+20+j*17,s,11)
        footer(n+1,len(pages))
    return completed()


def open_doc(encoded):
    data=base64.b64decode(encoded,validate=True)
    if data.startswith(b"%PDF-"):
        pdf=pdfium.PdfDocument(data)
        if not 1 <= len(pdf) <= 24:
            raise ValueError("PDFは1ファイル24ページまでです。")
        for n in range(len(pdf)):
            pw,ph=pdf[n].get_size()
            if min(pw,ph)<=0 or max(pw,ph)>25000 or max(pw,ph)/min(pw,ph)>20:
                raise ValueError("PDFの用紙サイズを確認してください。")
        return "application/pdf",pdf
    im=Image.open(io.BytesIO(data))
    if im.format not in ("JPEG","PNG","WEBP"):
        raise ValueError("画像形式を確認してください。")
    contentType=Image.MIME[im.format]
    im=ImageOps.exif_transpose(im)
    im.load()
    if im.mode in ("RGBA","LA") or "transparency" in im.info:
        src=im.convert("RGBA")
        im=Image.new("RGB",src.size,"white")
        im.paste(src,mask=src.getchannel("A"))
    return contentType, im.convert("RGB")


def raster(mime,doc,index,resolution):
    if mime=="application/pdf":
        page=doc[index]
        ratio=min(4.0,resolution/max(page.get_size()))
        bitmap=page.render(scale=ratio)
        im=bitmap.to_pil().convert("RGB").copy()
        bitmap.close()
        page.close()
        return im
    im=doc.copy()
    im.thumbnail((resolution,resolution))
    return im


def jpeg(im,quality=88):
    out=io.BytesIO()
    im.save(out,format="JPEG",quality=quality,subsampling=0)
    return "data:image/jpeg;base64,"+encode(out.getvalue())


def circle_candidate(img):
    import cv2
    import numpy as np
    # Only inspect the heading area. A mark is a hint, never a final classification.
    cv2.setNumThreads(1)
    gray=np.asarray(img.convert("L"))
    h,w=gray.shape[:2]
    region=gray[:int(h*.30)]
    bw=cv2.threshold(region,0,255,cv2.THRESH_BINARY_INV+cv2.THRESH_OTSU)[1]
    cs,_=cv2.findContours(bw,cv2.RETR_LIST,cv2.CHAIN_APPROX_SIMPLE)
    for c in sorted(cs,key=cv2.contourArea,reverse=True)[:120]:
        x,y,cw,ch=cv2.boundingRect(c)
        if not (cw>.13*w and cw<.71*w and .014*h<ch<.115*h and 2.25<cw/ch<19 and len(c)>=10):
            continue
        ratio=cv2.contourArea(c)/(cw*ch)
        if .53<ratio<.91:
            a=(x+cw/2)/w
            if a<.46:return "left"
            if a>.54:return "right"
    return ""


def recognize(img):
    import cv2
    import numpy as np
    cv2.setNumThreads(1)
    img=ImageOps.grayscale(img)
    if max(img.size)<1420:
        ratio=min(2.4,1780/max(img.size))
        img=img.resize(tuple(round(v*ratio) for v in img.size),Image.Resampling.LANCZOS)
    pix=np.asarray(ImageOps.autocontrast(img,cutoff=.2))
    # Remove long ruling lines without dropping short kana strokes.
    ink=cv2.threshold(pix,0,255,cv2.THRESH_BINARY_INV+cv2.THRESH_OTSU)[1]
    height,width=ink.shape
    def rules(a,b):
        return cv2.morphologyEx(ink,cv2.MORPH_OPEN,cv2.getStructuringElement(cv2.MORPH_RECT,(a,b)))
    lines=cv2.bitwise_or(rules(max(80,width//8),1),rules(1,max(100,height//10)))
    arr=pix.copy()
    arr[lines>0]=255
    out=cv2.imencode(".png",arr)[1].tobytes()
    env={**os.environ,"OMP_THREAD_LIMIT":"1","OPENBLAS_NUM_THREADS":"1"}
    proc=subprocess.run(["tesseract","stdin","stdout","--tessdata-dir",str(ROOT/".private/ocr"),
                         "-l","jpn","--oem","1","--psm","6","-c","preserve_interword_spaces=1"],
                         input=out,capture_output=True,env=env,timeout=33,check=True)
    return proc.stdout.decode("utf-8",errors="replace")


def process(msg):
    action=msg["op"]
    if action=="render":
        return document(msg["body"])
    if action=="check":
        result=[]
        for v in msg["data"]:
            mime,doc=open_doc(v)
            result.append({"type":mime,"pages":len(doc) if mime=="application/pdf" else 1})
            doc.close()
        return {"checks":result}
    if action=="preview":
        mime,doc=open_doc(msg["data"])
        n=len(doc) if mime=="application/pdf" else 1
        page=msg["page"]
        if not 1<=page<=n:
            raise ValueError("ページ番号を確認してください。")
        im=raster(mime,doc,page-1,210 if msg.get("thumb") else 1850)
        result={"src":jpeg(im,75 if msg.get("thumb") else 90),"pages":n}
        doc.close()
        return result
    if action=="scan":
        pages=[]
        for v in msg["data"]:
            mime,doc=open_doc(v)
            n=len(doc) if mime=="application/pdf" else 1
            if len(pages)+n>10:
                raise ValueError("一度に読み取れるのは合計10ページまでです。")
            for i in range(n):
                s=""
                if mime=="application/pdf":
                    p=doc[i]
                    tp=p.get_textpage()
                    s=tp.get_text_bounded().replace("\r\n","\n").strip()
                    tp.close()
                    p.close()
                method="text"
                if len(re.findall(r"[一-龠ぁ-んァ-ン0-9]",s))<22:
                    method="ocr"
                    im=raster(mime,doc,i,2360)
                    s=recognize(im)
                else:
                    im=raster(mime,doc,i,950)
                mark=circle_candidate(im)
                pages.append({"text":s[:22000],"mark":mark,"method":method})
            doc.close()
        return {"pages":pages}
    raise ValueError("処理を選択してください。")


try:
    result=process(json.load(sys.stdin))
    print(json.dumps(result,ensure_ascii=False))
except subprocess.TimeoutExpired:
    print(json.dumps({"error":"読み取りに時間がかかっています。ページ数を減らしてお試しください。"}))
except subprocess.CalledProcessError:
    print(json.dumps({"error":"画像の文字認識に失敗しました。解像度や明るさを調整するか、手入力してください。"}))
except Exception as exc:
    err=str(exc)
    msg=err if isinstance(exc,ValueError) and re.search("[ぁ-ん]",err) else "書類を処理できません。パスワード付きPDFや破損のない書類か確認してください。"
    print(json.dumps({"error":msg}))
