export * as Documents from "./documents.js"

import { spawn } from "node:child_process"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { inflateRawSync } from "node:zlib"
import { isWindows, programFile } from "./auto/kit.js"

// The text in a document that isn't a text file: an Office or OpenDocument file is a ZIP of XML,
// and pdftotext reads a PDF where the computer has it.
export const BIGGEST_DOCUMENT = 50e6
const MOST_UNPACKED = 50e6
const PDF_MS = 30_000
const MOST_EMPTY_CELLS = 50
const OFFICE = ["docx", "pptx", "xlsx", "odt", "odp", "ods"]

export function documentKind(name: string) {
  const kind = /\.([a-z]+)$/i.exec(name)?.[1].toLowerCase()
  return kind !== undefined && (kind === "pdf" || OFFICE.includes(kind)) ? kind : undefined
}

export class Unreadable extends Error {}

interface Entry {
  readonly locked: boolean
  readonly method: number
  readonly packed: number
  readonly local: number
}

function entriesOf(zip: Buffer) {
  const least = Math.max(0, zip.length - 22 - 0xffff)
  let end = zip.length - 22
  while (end >= least && zip.readUInt32LE(end) !== 0x06054b50) end--
  if (end < least) throw new RangeError("no list of entries")
  const entries = new Map<string, Entry>()
  let at = zip.readUInt32LE(end + 16)
  for (let left = zip.readUInt16LE(end + 10); left > 0 && zip.readUInt32LE(at) === 0x02014b50; left--) {
    const [nameLength, extraLength, commentLength] = [28, 30, 32].map((offset) => zip.readUInt16LE(at + offset))
    entries.set(zip.toString("utf8", at + 46, at + 46 + nameLength), {
      locked: Boolean(zip.readUInt16LE(at + 8) & 1),
      method: zip.readUInt16LE(at + 10),
      packed: zip.readUInt32LE(at + 20),
      local: zip.readUInt32LE(at + 42),
    })
    at += 46 + nameLength + extraLength + commentLength
  }
  return entries
}

const tooMuch = () => new Unreadable(`it unpacks to more than ${MOST_UNPACKED / 1e6} MB`)

// A document that unpacks to far more than its size is made to fill the memory.
function reader(zip: Buffer) {
  const entries = entriesOf(zip)
  let room = MOST_UNPACKED
  const unpacked = ({ locked, method, packed, local }: Entry) => {
    if (locked) throw new Unreadable("it is locked with a password")
    if (zip.readUInt32LE(local) !== 0x04034b50) throw new RangeError("no entry there")
    const from = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28)
    const data = zip.subarray(from, from + packed)
    if (method === 0) return data
    if (method !== 8) throw new Unreadable("it is packed in a way this can't unpack")
    try {
      return inflateRawSync(data, { maxOutputLength: Math.max(1, room) })
    } catch (error) {
      throw (error as NodeJS.ErrnoException).code === "ERR_BUFFER_TOO_LARGE" ? tooMuch() : error
    }
  }
  const text = (name: string) => {
    const entry = entries.get(name)
    if (!entry) return ""
    const bytes = unpacked(entry)
    room -= bytes.length
    if (room < 0) throw tooMuch()
    return bytes.toString("utf8")
  }
  const numbered = (pattern: RegExp) =>
    [...entries.keys()]
      .map((name) => ({ name, number: Number(pattern.exec(name)?.[1]) }))
      .filter(({ number }) => number)
      .sort((a, b) => a.number - b.number)
  return { text, numbered }
}
type Reader = ReturnType<typeof reader>

const ENTITIES: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" }
const unescaped = (xml: string) =>
  xml.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, entity: string) => {
    if (entity[0] !== "#") return ENTITIES[entity] ?? all
    const code = /^#x/i.test(entity) ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10)
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all
  })
const withoutTags = (xml: string) => unescaped(xml.replace(/<[^<>]*>/g, ""))
const tidy = (text: string) =>
  text
    .split("\n")
    .map((line) => line.trimEnd())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()

// The service reads documents for every session, so one with tags that never close mustn't keep it busy: a pattern
// that looks for the end from every start would.
function* elements(xml: string, name: string) {
  const open = new RegExp(`<${name}(?=[\\s/>])([^<>]*)>`, "g")
  const close = `</${name}>`
  for (let start = open.exec(xml); start; start = open.exec(xml)) {
    const from = open.lastIndex
    if (start[1].endsWith("/")) {
      yield { at: start.index, attributes: start[1], inner: "", end: from }
      continue
    }
    const to = xml.indexOf(close, from)
    if (to < 0) return
    open.lastIndex = to + close.length
    yield { at: start.index, attributes: start[1], inner: xml.slice(from, to), end: open.lastIndex }
  }
}

function without(xml: string, name: string) {
  const kept: string[] = []
  let from = 0
  for (const { at, end } of elements(xml, name)) {
    kept.push(xml.slice(from, at))
    from = end
  }
  return kept.join("") + xml.slice(from)
}

function cellText({ attributes, inner }: { attributes: string; inner: string }, strings: readonly string[]) {
  if (/\bt="inlineStr"/.test(attributes)) return withoutTags(inner)
  const [value] = elements(inner, "v")
  if (!value) return ""
  return /\bt="s"/.test(attributes) ? (strings[Number(value.inner)] ?? "") : unescaped(value.inner)
}

function sheets({ text, numbered }: Reader) {
  const strings = [...elements(text("xl/sharedStrings.xml"), "si")].map(({ inner }) => withoutTags(inner))
  // (one long text can stand in very many cells)
  let room = MOST_UNPACKED
  const rowText = (row: string) => {
    const cells = [...elements(row, "c")].map((cell) => {
      const value = cellText(cell, strings)
      room -= value.length + 1
      if (room < 0) throw tooMuch()
      return value
    })
    return cells.some(Boolean) ? [cells.join("\t")] : []
  }
  return numbered(/^xl\/worksheets\/sheet(\d+)\.xml$/)
    .map(({ name, number }) => ({ number, rows: [...elements(text(name), "row")].flatMap(({ inner }) => rowText(inner)) }))
    .filter(({ rows }) => rows.length)
    .map(({ number, rows }) => `[sheet ${number}]\n${rows.join("\n")}`)
    .join("\n\n")
}

// A text box is in the file twice: the second time in the older form, for programs that need it.
const wordText = ({ text }: Reader) =>
  tidy(
    withoutTags(
      without(text("word/document.xml"), "mc:Fallback")
        .replace(/<w:tab\/>/g, "\t")
        .replace(/<w:br[^<>]*\/>/g, "\n")
        .replace(/<w:txbxContent>/g, "\n")
        .replace(/(?:<\/w:p>|<w:p(?:\s[^<>]*)?\/>)\s*<\/w:tc>/g, "\t")
        .replace(/<\/w:(?:p|tr)>|<w:p(?:\s[^<>]*)?\/>/g, "\n"),
    ),
  )

const slides = ({ text, numbered }: Reader) =>
  numbered(/^ppt\/slides\/slide(\d+)\.xml$/)
    .map(({ name, number }) => ({ number, words: tidy(withoutTags(text(name).replace(/<\/a:p>/g, "\n"))) }))
    .filter(({ words }) => words)
    .map(({ number, words }) => `[slide ${number}]\n${words}`)
    .join("\n\n")

const emptyCells = (attributes: string) =>
  "\t".repeat(Math.min(MOST_EMPTY_CELLS, Number(/columns-repeated="(\d+)"/.exec(attributes)?.[1]) || 1))

const openDocument = ({ text }: Reader) =>
  tidy(
    withoutTags(
      text("content.xml")
        .replace(/<text:tab\/>/g, "\t")
        .replace(/<text:line-break\/>/g, "\n")
        .replace(/<text:p[^<>]*\/>/g, "\n")
        .replace(/<table:table-cell([^<>]*)\/>/g, (_, attributes: string) => emptyCells(attributes))
        .replace(/<\/text:p>\s*<\/table:table-cell>/g, "\t")
        .replace(/<\/table:table-cell>/g, "\t")
        .replace(/<\/(text:p|text:h|table:table-row|draw:page)>/g, "\n"),
    ),
  )

const OF_OFFICE: Record<string, (file: Reader) => string> = { docx: wordText, pptx: slides, xlsx: sheets }

function officeText(bytes: Buffer, kind: string) {
  try {
    return (OF_OFFICE[kind] ?? openDocument)(reader(bytes))
  } catch (error) {
    throw error instanceof Unreadable ? error : new Unreadable(`it isn't a readable ${kind} file`)
  }
}

// (the pdftotext that comes with Git for Windows reads only from a file)
async function pdfText(bytes: Buffer, program: string) {
  if (!isWindows) return pdfTextOf("-", bytes, program)
  const folder = await mkdtemp(join(tmpdir(), "leptos-code-pdf-"))
  try {
    await writeFile(join(folder, "x.pdf"), bytes)
    return await pdfTextOf(join(folder, "x.pdf"), bytes, program)
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}

function pdfTextOf(file: string, bytes: Buffer, program: string) {
  return new Promise<string>((resolve, reject) => {
    const made = spawn(program, ["-enc", "UTF-8", file, "-"], { timeout: PDF_MS, windowsHide: true })
    const out: Buffer[] = []
    let size = 0
    let said = ""
    made.stdout.on("data", (chunk: Buffer) => {
      size += chunk.length
      if (size > MOST_UNPACKED) return void made.kill()
      out.push(chunk)
    })
    made.stderr.on("data", (chunk: Buffer) => (said = (said + chunk).slice(0, 2000)))
    // (it stops reading a file that it can't use)
    made.stdin.on("error", () => {})
    made.on("error", (error: NodeJS.ErrnoException) =>
      reject(
        new Unreadable(
          error.code === "ENOENT"
            ? "it is a PDF, and this computer has no pdftotext to read it with (it comes with poppler-utils)"
            : "pdftotext couldn't be started",
        ),
      ),
    )
    made.on("close", (code) => {
      if (size > MOST_UNPACKED) return reject(tooMuch())
      if (code === 0) return resolve(tidy(Buffer.concat(out).toString("utf8").replaceAll("\f", "\n")))
      const why = said.trim().split("\n")[0]
      reject(new Unreadable(`pdftotext couldn't read it${why ? `: ${why}` : ` (exit code ${code})`}`))
    })
    made.stdin.end(bytes)
  })
}

export async function documentText(data: Uint8Array, kind: string, pdftotext = programFile("pdftotext") ?? "/nowhere/pdftotext") {
  if (data.byteLength > BIGGEST_DOCUMENT) throw new Unreadable(`it is bigger than ${BIGGEST_DOCUMENT / 1e6} MB`)
  const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength)
  const text = kind === "pdf" ? await pdfText(bytes, pdftotext) : officeText(bytes, kind)
  if (text) return text
  throw new Unreadable(kind === "pdf" ? "there is no text in it: its pages may be pictures" : "there is no text in it")
}

/** What goes along with a message: the start of a long text, and where the rest is. */
export function firstPart(text: string, most: { readonly bytes: number; readonly lines: number }, path: string) {
  const lines = text.split("\n")
  const taken: string[] = []
  let size = 0
  for (const line of lines.slice(0, most.lines)) {
    size += Buffer.byteLength(line) + 1
    if (size > most.bytes) break
    taken.push(line)
  }
  if (taken.length === lines.length) return text
  const rest = `[This is the start: ${taken.length} of ${lines.length} lines. Read on with the read tool, path ${path}, offset ${taken.length + 1}.]`
  return [...taken, "", rest].join("\n")
}
