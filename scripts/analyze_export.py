from pathlib import Path
from zipfile import ZipFile
from lxml import etree
import re
import fitz
from PIL import Image

W="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
R="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
WP="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
A="http://schemas.openxmlformats.org/drawingml/2006/main"
M="http://schemas.openxmlformats.org/officeDocument/2006/math"
NS={"w":W,"r":R,"wp":WP,"a":A,"m":M}

def text_of(e):
    return "".join(e.xpath(".//w:t/text()",namespaces=NS))

def mm(twips):
    return round(int(twips)/1440*25.4,1)

lines=["# Анализ исходных документов для экспорта","","Автоматический структурный анализ файлов из ANY-DOCS. Исходные DOCX/PDF/PNG не изменяются.",""]
docx=[]
for p in sorted(Path(".").glob("*.docx")):
    with ZipFile(p) as z:
        names=z.namelist()
        root=etree.fromstring(z.read("word/document.xml"))
        tables=root.xpath(".//w:tbl",namespaces=NS)
        math=root.xpath(".//m:oMath | .//m:oMathPara",namespaces=NS)
        paragraphs=root.xpath(".//w:p",namespaces=NS)
        paragraph_text=[text_of(x) for x in paragraphs]
        media=[n for n in names if n.startswith("word/media/")]
        bookmarks=root.xpath(".//w:bookmarkStart",namespaces=NS)
        block_ids=sorted(set(re.findall(r"\^[A-Za-z0-9_-]+","\n".join(paragraph_text))))
        styles={}
        if "word/styles.xml" in names:
            sx=etree.fromstring(z.read("word/styles.xml"))
            for s in sx.xpath(".//w:style",namespaces=NS):
                sid=s.get("{%s}styleId"%W,"")
                name=s.xpath("./w:name/@w:val",namespaces=NS)
                styles[sid]=(name[0] if name else sid,s.get("{%s}type"%W,""))
        used={}
        for para in paragraphs:
            ids=para.xpath("./w:pPr/w:pStyle/@w:val",namespaces=NS)
            sid=ids[0] if ids else "(default)"
            used[sid]=used.get(sid,0)+1
        lines += [f"## DOCX: {p.name}","",
        f"- Размер: {p.stat().st_size} байт",
        f"- Абзацев: {len(paragraphs)}; таблиц: {len(tables)}",
        f"- Нативных формул OMML: {len(math)}",
        f"- DrawingML: {len(root.xpath('.//w:drawing',namespaces=NS))}; старых рисунков: {len(root.xpath('.//w:pict',namespaces=NS))}",
        f"- Изображений в word/media: {len(media)}",
        f"- Закладок: {len(bookmarks)}; ID в текстовых узлах: {', '.join(block_ids) or 'не найдены'}","",
        "### Параметры страницы и разделы",""]
        sects=root.xpath(".//w:sectPr",namespaces=NS)
        for i,s in enumerate(sects,1):
            pg=s.find("{%s}pgSz"%W); mar=s.find("{%s}pgMar"%W)
            if pg is not None:
                orient=pg.get("{%s}orient"%W,"portrait")
                width=mm(pg.get("{%s}w"%W,11906)); height=mm(pg.get("{%s}h"%W,16838))
                lines.append(f"- Раздел {i}: {width} × {height} мм, ориентация {orient}")
            if mar is not None:
                lines.append("- Поля (верх/право/низ/лево): "+", ".join(str(mm(mar.get("{%s}%s"%(W,k),0)))+" мм" for k in ["top","right","bottom","left"]))
            refs=[]
            for kind in ["headerReference","footerReference"]:
                for ref in s.xpath("./w:"+kind,namespaces=NS):
                    refs.append(kind.replace("Reference","")+":"+ref.get("{%s}type"%W,"default"))
            if refs: lines.append("- Колонтитулы: "+", ".join(refs))
        lines += ["","### Стили абзацев",""]
        for sid,count in sorted(used.items(),key=lambda x:(-x[1],x[0]))[:35]:
            name,typ=styles.get(sid,(sid,"unknown"))
            lines.append(f"- {name} ({sid}, {typ}): {count} абз.")
        if "word/styles.xml" in names:
            sx=etree.fromstring(z.read("word/styles.xml"))
            lines += ["","### Именованные стили в шаблоне",""]
            for s in sx.xpath(".//w:style",namespaces=NS):
                sid=s.get("{%s}styleId"%W,"")
                name=s.xpath("./w:name/@w:val",namespaces=NS)
                if name: lines.append(f"- {name[0]} ({sid})")
        lines += ["","### Колонтитулы",""]
        for part in [n for n in names if re.fullmatch(r"word/(header|footer)\d+\.xml",n)]:
            x=etree.fromstring(z.read(part))
            lines.append(f"- {part}: {text_of(x)[:500] or '(нет текстового содержимого)'}")
        lines += ["","### Таблицы",""]
        for i,t in enumerate(tables,1):
            rows=t.xpath("./w:tr",namespaces=NS)
            cells=[r.xpath("./w:tc",namespaces=NS) for r in rows]
            grid=len(t.xpath("./w:tblGrid/w:gridCol",namespaces=NS))
            merges=len(t.xpath(".//w:gridSpan | .//w:vMerge",namespaces=NS))
            style=t.xpath("./w:tblPr/w:tblStyle/@w:val",namespaces=NS)
            sample=" | ".join(text_of(c) for row in cells for c in row)[:260]
            lines.append(f"- Таблица {i}: строк {len(rows)}, ячеек/строк {', '.join(str(len(x)) for x in cells)}, сетка {grid}, объединения {merges}, стиль {style[0] if style else 'direct'}. Фрагмент: {sample}")
        lines += ["","### Ресурсы изображений",""]
        for n in media[:50]:
            lines.append(f"- {n}")
        lines += ["","### Примеры текста",""]+[f"- {x[:220]}" for x in paragraph_text if x.strip()][:12]+[""]
        docx.append((" ".join(paragraph_text),len(math),len(media),len(tables)))

for p in sorted(Path(".").glob("*.pdf")):
    pdf=fitz.open(p); full=[]; total=0
    lines += [f"## PDF: {p.name}","","- Размер: "+str(p.stat().st_size)+f" байт; страниц: {len(pdf)}","",
    "| Страница | Размер, мм | Символов | Изображений |","|---:|---:|---:|---:|"]
    for i,page in enumerate(pdf):
        t=page.get_text("text"); n=len(page.get_images(full=True)); total+=n; full.append(t)
        rect=page.rect
        lines.append(f"| {i+1} | {rect.width/72*25.4:.1f} × {rect.height/72*25.4:.1f} | {len(t)} | {n} |")
    lines += ["",f"- Всего вхождений изображений на страницах: {total}","","### Текст по страницам",""]
    lines += [f"- Страница {i+1}: {re.sub(r'\s+',' ',t)[:650]}" for i,t in enumerate(full) if t.strip()]+[""]
    if docx:
        words=[w for w in re.findall(r"\w+",docx[0][0].lower()) if len(w)>3]
        pdftext=" ".join(full).lower()
        matched=sum(w in pdftext for w in words)
        lines += ["### Сопоставление DOCX/PDF","",f"- Слова из DOCX, найденные в текстовом слое PDF: {matched}/{len(words)} (грубая метрика).",""]

for p in sorted(Path(".").glob("*.png")):
    with Image.open(p) as im:
        lines += [f"## PNG: {p.name}","",f"- {im.format}, {im.width} × {im.height}, режим {im.mode}, {p.stat().st_size} байт",""]

lines += ["## Ограничения анализа","","- Структурный анализ XML не заменяет визуальную проверку страниц в Word/PDF.",
"- Наличие файла в word/media не доказывает корректное отображение рисунка.",
"- Закладки, поля, стили и нативные формулы проверяются отдельно.",""]
Path("ANALYSIS.md").write_text("\n".join(lines),encoding="utf-8")
print("ANALYSIS.md created")
