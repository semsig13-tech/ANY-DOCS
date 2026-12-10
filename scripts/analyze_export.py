from pathlib import Path
from zipfile import ZipFile
from lxml import etree
import re
import fitz
from PIL import Image

W="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
M="http://schemas.openxmlformats.org/officeDocument/2006/math"
NS={"w":W,"m":M}
def text_of(e): return "".join(e.xpath(".//w:t/text()", namespaces=NS))
lines=["# Анализ исходных документов для экспорта","",
"Автоматический структурный анализ файлов из ANY-DOCS. Отчёт не изменяет исходные документы.",""]
docx=[]
for p in Path(".").glob("*.docx"):
    with ZipFile(p) as z:
        names=z.namelist()
        root=etree.fromstring(z.read("word/document.xml"))
        tables=root.xpath(".//w:tbl",namespaces=NS)
        math=root.xpath(".//m:oMath | .//m:oMathPara",namespaces=NS)
        paragraphs=[text_of(x) for x in root.xpath(".//w:p",namespaces=NS)]
        media=[n for n in names if n.startswith("word/media/")]
        bookmarks=root.xpath(".//w:bookmarkStart",namespaces=NS)
        block_ids=sorted(set(re.findall(r"\\^[A-Za-z0-9_-]+","\\n".join(paragraphs))))
        lines += [f"## DOCX: {p.name}","",
        f"- Размер: {p.stat().st_size} байт",
        f"- Абзацев: {len(paragraphs)}; таблиц: {len(tables)}",
        f"- Нативных формул OMML: {len(math)}",
        f"- Объектов DrawingML: {len(root.xpath('.//w:drawing',namespaces=NS))}; старых рисунков: {len(root.xpath('.//w:pict',namespaces=NS))}",
        f"- Файлов изображений в word/media: {len(media)}",
        f"- Закладок Word: {len(bookmarks)} ({', '.join(x.get('{%s}name'%W,'') for x in bookmarks[:25])})",
        f"- Литеральные Obsidian ID, найденные в текстовых узлах: {', '.join(block_ids) or 'не найдены'}","",
        "### Таблицы",""]
        for i,t in enumerate(tables,1):
            rows=t.xpath("./w:tr",namespaces=NS)
            cells=[r.xpath("./w:tc",namespaces=NS) for r in rows]
            grid=len(t.xpath("./w:tblGrid/w:gridCol",namespaces=NS))
            merges=len(t.xpath(".//w:gridSpan | .//w:vMerge",namespaces=NS))
            sample=" | ".join(text_of(c) for row in cells for c in row)[:350]
            lines.append(f"- Таблица {i}: строк {len(rows)}, ячеек по строкам {', '.join(str(len(x)) for x in cells)}, колонок сетки {grid}, элементов объединения {merges}. Фрагмент: {sample}")
        lines += ["","### Примеры текста",""]+[f"- {x[:250]}" for x in paragraphs if x.strip()][:12]+[""]
        docx.append((" ".join(paragraphs),len(math),len(media),len(tables)))
for p in Path(".").glob("*.pdf"):
    pdf=fitz.open(p); full=[]; total=0
    lines += [f"## PDF: {p.name}","",f"- Размер: {p.stat().st_size} байт; страниц: {len(pdf)}","",
    "| Страница | Символов текста | Изображений |","|---:|---:|---:|"]
    for i,page in enumerate(pdf):
        t=page.get_text("text"); n=len(page.get_images(full=True)); total+=n; full.append(t)
        lines.append(f"| {i+1} | {len(t)} | {n} |")
    lines += ["",f"- Всего вхождений изображений на страницах: {total}","","### Фрагменты текстового слоя PDF",""]
    lines += [f"- Страница {i+1}: {re.sub(r'\\s+',' ',t)[:220]}" for i,t in enumerate(full) if t.strip()][:15]+[""]
    if docx:
        words=[w for w in re.findall(r"\\w+",docx[0][0].lower()) if len(w)>3]
        pdftext=" ".join(full).lower()
        matched=sum(w in pdftext for w in words)
        lines += ["### Сопоставление DOCX/PDF","",f"- Слова из DOCX, найденные в текстовом слое PDF: {matched}/{len(words)} (грубая метрика, не проверка визуального совпадения).",""]
for p in Path(".").glob("*.png"):
    with Image.open(p) as im:
        lines += [f"## PNG: {p.name}","",f"- {im.format}, {im.width} × {im.height}, режим {im.mode}, {p.stat().st_size} байт",""]
lines += ["## Как читать результаты","",
"- OMML — признак редактируемых математических объектов Word; картинки формул отдельно могут присутствовать в media.",
"- Наличие файла в word/media само по себе не доказывает корректное отображение картинки.",
"- Количество и XML-свойства таблиц помогают найти объединения и несоответствие сетки; для точной оценки вёрстки потребуется рендер страниц.",
"- Закладки Word и видимые текстовые ID проверяются отдельно.",""]
Path("ANALYSIS.md").write_text("\\n".join(lines),encoding="utf-8")
print("ANALYSIS.md created")