/**
 * How to make the four kinds of file people ask for: Excel, Word, PowerPoint
 * and PDF. They are SKILL.md texts like the others in `builtin.ts`.
 *
 * Each has a script that was run and whose file was opened in the real program
 * (`e2e/made-files.spec.ts` runs them all). A model changes what it says, not
 * how it works: left to write these from memory, the small ones get the layout
 * of the slides wrong, forget the widths of the columns, and leave out ₹.
 */

const AFTER = `Every file is opened again after your script, and what comes back says "Checked:" with anything that is wrong. Put that right in the same turn. Then say in one or two sentences what is in the file. Do not repeat its contents, and do not write a link: the person sees the file under your answer.`;

const CHANGE = (library: string, open: string) => `To change a file the person attached, do not build it anew: open it with ${library} (\`${open}\`), change only what was asked, and save it under a new name.`;

export const FILE_SKILL_SOURCES: string[] = [
  `---
name: Excel files
description: Use when an Excel file (.xlsx) is to be made or changed. Has a tested script for run_python.
version: 1.0
---

Make it with \`run_python\` and openpyxl. Start from this script: it works as it is. Change the data, the formulas and the names.

\`\`\`python
from openpyxl import Workbook
from openpyxl.chart import BarChart, Reference
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.properties import PageSetupProperties

HEAD, LINE = "1F3A4D", Side(style="thin", color="BFC7CD")
# Rupees in lakh and crore. For others it is '"$"#,##0' or '#,##0 "€"'.
MONEY = '[>=10000000]"₹"##\\,##\\,##\\,##0;[>=100000]"₹"##\\,##\\,##0;"₹"##,##0'

def table(ws, title, columns, rows, formats={}):
    """A title in row 1, the headings in row 3, the data from row 4."""
    ws["A1"] = title
    ws["A1"].font = Font(size=16, bold=True, color=HEAD)
    for c, name in enumerate(columns, 1):
        cell = ws.cell(3, c, name)
        cell.font = Font(bold=True, color="FFFFFF")
        cell.fill = PatternFill("solid", fgColor=HEAD)
        cell.alignment = Alignment(horizontal="left" if c == 1 else "right", vertical="center")
    for r, row in enumerate(rows, 4):
        for c, value in enumerate(row, 1):
            cell = ws.cell(r, c, value)
            cell.border = Border(bottom=LINE)
            if c in formats: cell.number_format = formats[c]
    for c in range(1, len(columns) + 1):
        longest = max(len(str(ws.cell(r, c).value or "")) for r in range(3, len(rows) + 4))
        ws.column_dimensions[get_column_letter(c)].width = min(48, max(14, longest + 4))
    ws.freeze_panes = "B4"
    ws.sheet_view.showGridLines = False
    ws.page_setup.orientation, ws.page_setup.fitToHeight = "landscape", 0
    ws.sheet_properties.pageSetUpPr = PageSetupProperties(fitToPage=True)
    return 4, len(rows) + 3  # the first and the last row of the data

wb = Workbook()
ws = wb.active
ws.title = "Sales"
data = [("Rye bread", 420, 95), ("Croissant", 610, 60), ("Seeded loaf", 280, 120)]
rows = [(name, sold, price, f"=B{r}*C{r}") for r, (name, sold, price) in enumerate(data, 4)]
first, last = table(ws, "Sales in March", ["Product", "Sold", "Price", "Revenue"], rows, {2: "#,##0", 3: MONEY, 4: MONEY})

total = last + 1
ws.cell(total, 1, "Total")
ws.cell(total, 2, f"=SUM(B{first}:B{last})").number_format = "#,##0"
ws.cell(total, 4, f"=SUM(D{first}:D{last})").number_format = MONEY
for c in range(1, 5):
    ws.cell(total, c).font = Font(bold=True)
    ws.cell(total, c).border = Border(top=Side(style="medium", color=HEAD))

chart = BarChart()
chart.title, chart.legend, chart.height, chart.width = "Revenue by product", None, 8, 16
chart.add_data(Reference(ws, min_col=4, min_row=first, max_row=last))
chart.set_categories(Reference(ws, min_col=1, min_row=first, max_row=last))
chart.x_axis.delete = chart.y_axis.delete = False
chart.y_axis.scaling.min, chart.y_axis.majorGridlines, chart.gapWidth = 0, None, 60
chart.series[0].graphicalProperties.solidFill, chart.varyColors = "C2562B", False
chart.title.overlay = False
ws.add_chart(chart, "F3")
wb.save("sales.xlsx")
\`\`\`

- What can be worked out is a formula, never a number you worked out yourself. Assumptions, such as a rate, stand in cells of their own that the formulas point to.
- Numbers are numbers and dates are \`datetime.date\`, never text such as "₹420".
- One subject to a sheet, with a short name. A sheet for a summary comes first.
- ${CHANGE("openpyxl", 'load_workbook("name.xlsx")')}

${AFTER}`,

  `---
name: Word documents
description: Use when a Word document (.docx) is to be made or changed. Has a tested script for run_python.
version: 1.0
---

Make it with \`run_python\` and python-docx. Start from this script: it works as it is. Change the words and the order of the parts.

\`\`\`python
from docx import Document
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt, RGBColor

INK = RGBColor(0x1F, 0x3A, 0x4D)
doc = Document()
page = doc.sections[0]
page.page_width, page.page_height = Cm(21), Cm(29.7)
page.left_margin = page.right_margin = Cm(2.5)
page.top_margin = page.bottom_margin = Cm(2.2)

def style(name, size, bold=False, color=None, before=0, after=6):
    s = doc.styles[name]
    s.font.name, s.font.size, s.font.bold = "Calibri", Pt(size), bold
    s.font.italic = False
    fonts = s.element.get_or_add_rPr().get_or_add_rFonts()
    for a in [k for k in fonts.attrib if "Theme" in k]: del fonts.attrib[a]  # or the template's own font wins
    for line in s.element.iter(qn("w:pBdr")): line.getparent().remove(line); break
    if color: s.font.color.rgb = color
    s.paragraph_format.space_before, s.paragraph_format.space_after = Pt(before), Pt(after)
    return s

style("Normal", 11).paragraph_format.line_spacing = 1.15
style("Title", 26, True, INK, after=2)
style("Subtitle", 13, False, RGBColor(0x5B, 0x6B, 0x76), after=18)
style("Heading 1", 16, True, INK, before=18)
style("Heading 2", 13, True, INK, before=12, after=4)

def shade(cell, color):
    fill = OxmlElement("w:shd")
    fill.set(qn("w:val"), "clear"); fill.set(qn("w:color"), "auto"); fill.set(qn("w:fill"), color)
    cell._tc.get_or_add_tcPr().append(fill)

def table(columns, rows, widths):
    t = doc.add_table(rows=1, cols=len(columns))
    t.style, t.alignment, t.autofit = "Table Grid", WD_TABLE_ALIGNMENT.LEFT, False
    edges = OxmlElement("w:tblBorders")
    for edge in ("top", "left", "bottom", "right", "insideH", "insideV"):
        e = OxmlElement(f"w:{edge}")
        for k, v in (("val", "single" if edge in ("bottom", "insideH") else "nil"), ("sz", "4"), ("color", "BFC7CD")): e.set(qn(f"w:{k}"), v)
        edges.append(e)
    t._tbl.tblPr.append(edges)
    for r, row in enumerate([columns, *rows]):
        cells = t.rows[0].cells if r == 0 else t.add_row().cells
        for c, value in enumerate(row):
            cells[c].width = Cm(widths[c])
            p = cells[c].paragraphs[0]
            p.paragraph_format.space_before = p.paragraph_format.space_after = Pt(3)
            run = p.add_run(str(value))
            run.bold = str(row[0]).startswith("Total")
            if c: p.alignment = WD_ALIGN_PARAGRAPH.RIGHT
            if r == 0:
                run.bold, run.font.color.rgb = True, RGBColor(255, 255, 255)
                shade(cells[c], "1F3A4D")
    doc.add_paragraph()

def page_number(section):
    p = section.footer.paragraphs[0]
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    for kind, text in (("begin", None), (None, "PAGE"), ("end", None)):
        run = p.add_run()
        part = OxmlElement("w:fldChar" if kind else "w:instrText")
        if kind: part.set(qn("w:fldCharType"), kind)
        else: part.text = text
        run._r.append(part)

page_number(page)
doc.add_paragraph("A second oven for the bakery", style="Title")
doc.add_paragraph("Proposal, March 2026", style="Subtitle")
doc.add_heading("What we suggest", 1)
p = doc.add_paragraph("We suggest buying a second deck oven. ")
p.add_run("It pays for itself in fourteen months.").bold = True
doc.add_heading("What it costs", 1)
table(["Item", "Cost"], [["Oven", "₹3,20,000"], ["Fitting", "₹45,000"], ["Total", "₹3,65,000"]], [11, 5])
doc.add_heading("What happens next", 1)
for step in ("Choose the oven by 10 April", "Fit it in the week of 20 April", "Bake twice a day from May"):
    doc.add_paragraph(step, style="List Number")
doc.save("proposal.docx")
\`\`\`

- Headings are the styles Heading 1 and Heading 2, lists are List Bullet and List Number, never typed dashes or numbers.
- Write the whole text, in full sentences, as somebody would hand it in. Leave no gaps to fill in unless the person asked for a template.
- No markdown in it: bold is \`add_run(...).bold = True\`.
- ${CHANGE("python-docx", 'Document("name.docx")')} Change the text of its runs, so that it keeps its look.

${AFTER}`,

  `---
name: PowerPoint presentations
description: Use when a PowerPoint file (.pptx) is to be made or changed. Has a tested script for run_python.
version: 1.0
---

Make it with \`run_python\` and python-pptx. Start from this script: it works as it is. The slides are 13.33 by 7.5 inches, and the four helpers keep everything inside.

\`\`\`python
from pptx import Presentation
from pptx.chart.data import CategoryChartData
from pptx.dml.color import RGBColor
from pptx.enum.chart import XL_CHART_TYPE
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, PP_ALIGN
from pptx.util import Inches, Pt

INK, SOFT, PAPER, ACCENT = (RGBColor.from_string(c) for c in ("1F3A4D", "5B6B76", "F7F5F0", "C2562B"))
deck = Presentation()
deck.slide_width, deck.slide_height = Inches(13.333), Inches(7.5)

def words(slide, lines, x, y, w, h, size=20, color=INK, bold=False, align=PP_ALIGN.LEFT, anchor=MSO_ANCHOR.TOP):
    box = slide.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(h)).text_frame
    box.word_wrap, box.vertical_anchor = True, anchor
    for i, line in enumerate([lines] if isinstance(lines, str) else lines):
        p = box.paragraphs[0] if i == 0 else box.add_paragraph()
        p.alignment, p.space_after = align, Pt(size * 0.5)
        run = p.add_run()
        run.text = line
        run.font.size, run.font.bold, run.font.color.rgb, run.font.name = Pt(size), bold, color, "Calibri"

def slide(title, notes="", dark=False):
    s = deck.slides.add_slide(deck.slide_layouts[6])
    s.background.fill.solid()
    s.background.fill.fore_color.rgb = INK if dark else PAPER
    if not dark: words(s, title, 0.8, 0.5, 11.7, 1.1, 32, bold=True, anchor=MSO_ANCHOR.MIDDLE)
    s.notes_slide.notes_text_frame.text = notes
    return s

def cards(s, items, y=2.1, h=2.9):
    """Two to four things side by side: (title, text). Make h larger for longer texts."""
    gap, w = 0.35, (11.7 - 0.35 * (len(items) - 1)) / len(items)
    for i, (title, text) in enumerate(items):
        x = 0.8 + i * (w + gap)
        card = s.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(x), Inches(y), Inches(w), Inches(h))
        card.fill.solid(); card.fill.fore_color.rgb = RGBColor(255, 255, 255); card.line.fill.background()
        card.shadow.inherit = False
        words(s, title, x + 0.2, y + 0.2, w - 0.4, 0.6, 22, ACCENT, True)
        words(s, text, x + 0.2, y + 0.9, w - 0.4, h - 1.1, 20)

def bars(s, names, values, title, x=0.8, y=1.8, w=7.4, h=5.0):
    data = CategoryChartData()
    data.categories = names
    data.add_series(title, values)
    chart = s.shapes.add_chart(XL_CHART_TYPE.COLUMN_CLUSTERED, Inches(x), Inches(y), Inches(w), Inches(h), data).chart
    chart.has_legend, chart.has_title = False, True
    chart.chart_title.text_frame.text = title
    chart.font.name, chart.font.size, chart.font.color.rgb = "Calibri", Pt(16), INK
    plot = chart.plots[0]
    plot.gap_width, plot.has_data_labels = 60, True
    plot.series[0].format.fill.solid()
    plot.series[0].format.fill.fore_color.rgb = ACCENT
    chart.value_axis.visible = chart.value_axis.has_major_gridlines = False

s = slide("", "Welcome everybody.", dark=True)
words(s, "A second oven for the bakery", 0.8, 2.3, 11.7, 1.8, 48, RGBColor(255, 255, 255), True, anchor=MSO_ANCHOR.BOTTOM)
words(s, "What it costs and what it brings", 0.8, 4.3, 11.7, 0.8, 22, RGBColor(0xD9, 0xE1, 0xE6))

s = slide("We sell out by eleven in the morning", "Three things we see every day.")
cards(s, [("Demand", "120 people a day leave without bread."), ("Oven", "One oven bakes 80 loaves an hour, all morning."), ("Staff", "The team could bake a second round after lunch.")])
words(s, "So we turn away one customer in four.", 0.8, 5.4, 11.7, 0.9, 26, bold=True)

s = slide("A second oven doubles what we can bake", "The numbers are loaves on a weekday.")
bars(s, ["Today", "With two ovens"], [420, 860], "Loaves a day")
words(s, ["The oven costs ₹3,65,000 with fitting.", "It pays for itself in fourteen months."], 8.7, 2.4, 3.8, 3.6, 22)
deck.save("oven.pptx")
\`\`\`

- The title of a slide is what it says, as a sentence, not a topic such as "Overview".
- One thought to a slide, at most 40 words on it. What is to be said goes into the notes.
- Not every slide looks the same: cards, a chart, one large number, a picture. Numbers that are compared are a chart.
- Nothing under 16 points, and text boxes never lie over one another.
- ${CHANGE("python-pptx", 'Presentation("name.pptx")')} Change the text of its runs, so that it keeps its look.

${AFTER}`,

  `---
name: PDF files
description: Use when a PDF is to be made, or an attached one joined, split, turned or stamped. Has a tested script for run_python.
version: 1.0
---

Make it with \`run_python\` and reportlab. Start from this script: it works as it is. Its lettering has ₹, €, arrows and accents, and Latin, Greek and Cyrillic letters. For Hindi, Arabic, Chinese and other scripts make a Word file instead and say so.

\`\`\`python
from reportlab.graphics.charts.barcharts import VerticalBarChart
from reportlab.graphics.shapes import Drawing
from reportlab.lib import colors
from reportlab.lib.enums import TA_RIGHT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import cm
from reportlab.platypus import KeepTogether, ListFlowable, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

INK, SOFT, LINE, ACCENT = (colors.HexColor(c) for c in ("#1F3A4D", "#5B6B76", "#D5DBDF", "#C2562B"))
body = ParagraphStyle("body", fontName="Helvetica", fontSize=10.5, leading=16, spaceAfter=8, textColor=colors.HexColor("#22292E"))
title = ParagraphStyle("title", body, fontName="Helvetica-Bold", fontSize=24, leading=30, spaceAfter=4, textColor=INK)
under = ParagraphStyle("under", body, fontSize=12, textColor=SOFT, spaceAfter=18)
head = ParagraphStyle("head", body, fontName="Helvetica-Bold", fontSize=14, leading=19, spaceBefore=12, spaceAfter=6, textColor=INK)
cell = ParagraphStyle("cell", body, fontSize=9.5, leading=13, spaceAfter=0)
number = ParagraphStyle("number", cell, alignment=TA_RIGHT)
WIDE = A4[0] - 4.4 * cm - 12

def table(columns, rows, widths):
    """Widths are shares of the page. Every cell is a Paragraph, so that long ones wrap."""
    look = lambda c: number if c else cell
    data = [[Paragraph(f'<font color="white"><b>{v}</b></font>', look(c)) for c, v in enumerate(columns)]]
    data += [[Paragraph(str(v), look(c)) for c, v in enumerate(row)] for row in rows]
    t = Table(data, colWidths=[WIDE * w / sum(widths) for w in widths], repeatRows=1)
    t.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, 0), INK), ("LINEBELOW", (0, 1), (-1, -1), 0.5, LINE), ("VALIGN", (0, 0), (-1, -1), "MIDDLE"), ("TOPPADDING", (0, 0), (-1, -1), 6), ("BOTTOMPADDING", (0, 0), (-1, -1), 6)]))
    return t

def bars(names, values, height=5.5 * cm):
    d, chart = Drawing(WIDE, height), VerticalBarChart()
    chart.x, chart.y, chart.width, chart.height = 40, 24, WIDE - 60, height - 40
    chart.data, chart.categoryAxis.categoryNames = [values], names
    chart.valueAxis.valueMin = 0
    chart.bars[0].fillColor, chart.bars[0].strokeColor = ACCENT, None
    chart.categoryAxis.labels.fontName = chart.valueAxis.labels.fontName = "Helvetica"
    d.add(chart)
    return d

def footer(canvas, doc):
    canvas.setFont("Helvetica", 8.5)
    canvas.setFillColor(SOFT)
    canvas.drawRightString(A4[0] - 2.2 * cm, 1.2 * cm, f"Page {doc.page}")

parts = [
    Paragraph("A second oven for the bakery", title),
    Paragraph("Proposal, March 2026", under),
    Paragraph("What we suggest", head),
    Paragraph("We suggest buying a second deck oven. <b>It pays for itself in fourteen months.</b>", body),
    KeepTogether([Paragraph("What it costs", head), table(["Item", "Cost"], [["Oven", "₹3,20,000"], ["Fitting", "₹45,000"], ["<b>Total</b>", "<b>₹3,65,000</b>"]], [2, 1])]),
    Spacer(1, 10),
    KeepTogether([Paragraph("Loaves a day", head), bars(["Today", "With two ovens"], [420, 860])]),
    Paragraph("What happens next", head),
    ListFlowable([Paragraph(t, body) for t in ("Choose the oven by 10 April", "Fit it in the week of 20 April", "Bake twice a day from May")], bulletType="1", bulletFormat="%s.", bulletFontName="Helvetica", bulletFontSize=10.5, leftIndent=18),
]
SimpleDocTemplate("proposal.pdf", pagesize=A4, title="A second oven for the bakery", leftMargin=2.2 * cm, rightMargin=2.2 * cm, topMargin=2 * cm, bottomMargin=2.2 * cm).build(parts, onFirstPage=footer, onLaterPages=footer)
\`\`\`

- In a Paragraph, write \`&amp;\` for & and \`&lt;\` for <.
- Write the whole text, in full sentences, as somebody would hand it in.
- To join, split or turn PDFs the person attached, use pypdf: \`PdfReader("a.pdf")\`, \`PdfWriter()\`, \`writer.add_page(page)\`, \`page.rotate(90)\`, and save under a new name. The words of an existing PDF cannot be changed well: say so, and offer a new file.

${AFTER}`,
];

/** What a message says when it wants one of them made. */
const MAKE = String.raw`(?:mak(?:e|ing)|creat\w*|writ(?:e|ing)|build\w*|generat\w*|produc\w*|prepar\w*|draft\w*|design\w*|export\w*|sav(?:e|ing)|turn\w*|convert\w*|put(?:ting)?|chang\w*|edit\w*|updat\w*|add|fill|format\w*|clean\w*|fix\w*|merg\w*|join\w*|combin\w*|split\w*|rotat\w*|give me|send me|i need|i want|need|want|in(?:to)?|as) `;
const wants = (what: string) => new RegExp(String.raw`\b${MAKE}(?:[^.?!\n]{0,80}\b)?(?:${what})\b`, "i");

export const FILE_SKILL_WHEN: Readonly<Record<string, RegExp>> = {
  "excel-files": wants(String.raw`excel|xlsx|(?:spread|work)(?:sheet|book)s?`),
  "word-documents": wants(String.raw`word (?:document|file|doc|version|format)s?|docx|(?:in|as|for|into|microsoft|ms) word`),
  "powerpoint-presentations": wants(String.raw`power\s?points?|pptx?`),
  "pdf-files": wants(String.raw`pdfs?`),
};
