import { spawnSync } from "node:child_process"
import { deflateRawSync } from "node:zlib"
import { expect, test } from "bun:test"
import { Documents } from "../src/documents.js"

/** A ZIP as Office programs write it (without the checksums, which aren't looked at). */
function zipped(files: Record<string, string>) {
  const parts: Buffer[] = []
  const list: Buffer[] = []
  let at = 0
  for (const [name, text] of Object.entries(files)) {
    const data = deflateRawSync(text)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(8, 8)
    local.writeUInt16LE(name.length, 26)
    const entry = Buffer.alloc(46)
    entry.writeUInt32LE(0x02014b50, 0)
    entry.writeUInt16LE(8, 10)
    entry.writeUInt32LE(data.length, 20)
    entry.writeUInt16LE(name.length, 28)
    entry.writeUInt32LE(at, 42)
    parts.push(local, Buffer.from(name), data)
    list.push(entry, Buffer.from(name))
    at += 30 + name.length + data.length
  }
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(list.length / 2, 10)
  end.writeUInt32LE(at, 16)
  return Buffer.concat([...parts, ...list, end])
}

function pdf(words: string) {
  const stream = `BT /F1 18 Tf 20 100 Td (${words}) Tj ET`
  const objects = [
    "<</Type/Catalog/Pages 2 0 R>>",
    "<</Type/Pages/Kids[3 0 R]/Count 1>>",
    "<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 144]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>",
    `<</Length ${stream.length}>>stream\n${stream}\nendstream`,
    "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
  ]
  let file = "%PDF-1.4\n"
  const at = objects.map((object, i) => {
    const from = file.length
    file += `${i + 1} 0 obj${object}endobj\n`
    return from
  })
  const table = file.length
  file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((from) => `${String(from).padStart(10, "0")} 00000 n \n`).join("")}`
  return Buffer.from(`${file}trailer<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${table}\n%%EOF\n`)
}

const word = (inside: string) => zipped({ "word/document.xml": `<w:document><w:body>${inside}</w:body></w:document>` })
const whyNot = (bytes: Uint8Array, kind: string, program?: string) =>
  Documents.documentText(bytes, kind, program).then(
    () => "nothing went wrong",
    (error) => (error instanceof Documents.Unreadable ? error.message : `another error: ${error}`),
  )

test("which files are documents", () => {
  const kinds = ["a.docx", "/x/B.PDF", "a.ods", "a.doc", "docx", "a.txt", "a.docx.bak", "constructor"].map(Documents.documentKind)
  expect(kinds).toEqual(["docx", "pdf", "ods", undefined, undefined, undefined, undefined, undefined])
})

test("a Word file with a text box and a table", async () => {
  const box = "<w:txbxContent><w:p><w:r><w:t>in a box</w:t></w:r></w:p></w:txbxContent>"
  const bytes = word(
    `<w:p><w:r><w:t>Ada &amp; Co &lt;engines&gt; &#x1F980;</w:t></w:r><mc:AlternateContent><mc:Choice>${box}</mc:Choice><mc:Fallback><w:pict>${box}</w:pict></mc:Fallback></mc:AlternateContent></w:p>` +
      "<w:tbl><w:tr><w:tc><w:p><w:r><w:t>2019</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>engineer</w:t></w:r></w:p></w:tc></w:tr>" +
      '<w:tr><w:tc><w:p w:rsidR="00A1"/></w:tc><w:tc><w:p><w:r><w:t>and</w:t><w:tab/><w:t>more</w:t></w:r></w:p></w:tc></w:tr></w:tbl>',
  )
  expect(await Documents.documentText(bytes, "docx")).toBe("Ada & Co <engines> 🦀\nin a box\n\n2019\tengineer\n\tand\tmore")
})

test("slides in their order", async () => {
  const slide = (...rows: string[]) => `<p:sld>${rows.map((row) => `<a:p><a:r><a:t>${row}</a:t></a:r></a:p>`).join("")}</p:sld>`
  const bytes = zipped({ "ppt/slides/slide2.xml": slide("Second"), "ppt/slides/slide10.xml": slide("Tenth"), "ppt/slides/slide1.xml": slide("First", "and more") })
  expect(await Documents.documentText(bytes, "pptx")).toBe("[slide 1]\nFirst\nand more\n\n[slide 2]\nSecond\n\n[slide 10]\nTenth")
})

test("a sheet with shared text, numbers and empty rows", async () => {
  const bytes = zipped({
    "xl/sharedStrings.xml": "<sst><si><t>name</t></si><si><t>a &amp; b</t></si></sst>",
    "xl/worksheets/sheet1.xml":
      '<worksheet><cols><col min="1"/></cols><sheetData><row r="1"><c t="s"><v>0</v></c><c><v>12.5</v></c></row><row r="2"><c t="s"><v>1</v></c><c t="inlineStr"><is><t>in line</t></is></c></row><row r="3"><c/></row><row r="4"/><row r="5"><c r="A5"/><c r="B5"><f>1+1</f><v>2</v></c></row></sheetData></worksheet>',
  })
  expect(await Documents.documentText(bytes, "xlsx")).toBe("[sheet 1]\nname\t12.5\na & b\tin line\n\t2")
})

test("OpenDocument text and sheets", async () => {
  const letter = zipped({ "content.xml": '<office:text><text:h>Dear Ada</text:h><text:p text:style-name="P1"/><text:p>one<text:tab/>two<text:line-break/>three</text:p></office:text>' })
  expect(await Documents.documentText(letter, "odt")).toBe("Dear Ada\n\none\ttwo\nthree")
  const cell = (text: string) => (text ? `<table:table-cell><text:p>${text}</text:p></table:table-cell>` : "<table:table-cell/>")
  const rows = [["name", "count"], ["bolts", "120"], ["", "7"]].map((row) => `<table:table-row>${row.map(cell).join("")}</table:table-row>`)
  expect(await Documents.documentText(zipped({ "content.xml": `<table:table>${rows.join("")}</table:table>` }), "ods")).toBe("name\tcount\nbolts\t120\n\t7")
})

test("what can't be read says why", async () => {
  const whole = word("<w:p><w:r><w:t>whole</w:t></w:r></w:p>")
  expect(await whyNot(whole.subarray(0, whole.length - 30), "docx")).toBe("it isn't a readable docx file")
  expect(await whyNot(Buffer.from("just words\n"), "docx")).toBe("it isn't a readable docx file")
  expect(await whyNot(word("a".repeat(60e6)), "docx")).toBe("it unpacks to more than 50 MB")
  expect(await whyNot(word("<w:p></w:p>"), "docx")).toBe("there is no text in it")
})

test("a file that is made to keep it busy or to fill the memory doesn't", async () => {
  const started = Date.now()
  const many = (text: string) => text.repeat(2e6 / text.length)
  for (const text of [many("<w:p "), many("<mc:Fallback>"), many("<"), many(" ") + "x", many("<w:br ")]) await whyNot(word(text), "docx")
  for (const text of [many("<row>"), many("<row "), many("<row><c>"), many("<row><c><v>")]) await whyNot(zipped({ "xl/worksheets/sheet1.xml": text }), "xlsx")
  for (const text of [many("<table:table-cell "), many("<text:p ")]) await whyNot(zipped({ "content.xml": text }), "ods")
  const cells = `<row>${'<c t="s"><v>0</v></c>'.repeat(1000)}</row>`
  const bomb = zipped({ "xl/sharedStrings.xml": `<si>${"a".repeat(1e6)}</si>`, "xl/worksheets/sheet1.xml": cells })
  expect(await whyNot(bomb, "xlsx")).toBe("it unpacks to more than 50 MB")
  expect(Date.now() - started).toBeLessThan(4000)
})

test.if(!spawnSync("pdftotext", ["-v"]).error)("a PDF is read with pdftotext", async () => {
  expect(await Documents.documentText(pdf("Hello from a PDF"), "pdf")).toBe("Hello from a PDF")
  expect(await whyNot(pdf(""), "pdf")).toBe("there is no text in it: its pages may be pictures")
  expect(await whyNot(Buffer.from("no pdf"), "pdf")).toStartWith("pdftotext couldn't read it")
})

test("without pdftotext it says what is missing", async () => {
  expect(await whyNot(pdf("x"), "pdf", "/nowhere/pdftotext")).toContain("this computer has no pdftotext")
})

test("a long text goes along in part, with where to read on", () => {
  const text = Array.from({ length: 100 }, (_, i) => `row ${i + 1}`).join("\n")
  expect(Documents.firstPart(text, { bytes: 1e6, lines: 100 }, "/a.docx")).toBe(text)
  const part = Documents.firstPart(text, { bytes: 1e6, lines: 10 }, "/a.docx").split("\n")
  expect([part[9], part[10], part[11]]).toEqual(["row 10", "", "[This is the start: 10 of 100 lines. Read on with the read tool, path /a.docx, offset 11.]"])
  expect(Documents.firstPart(text, { bytes: 13, lines: 100 }, "/a.docx")).toStartWith("row 1\nrow 2\n\n[This is the start: 2 of")
})
