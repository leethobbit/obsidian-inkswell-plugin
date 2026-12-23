import { describe, expect, it } from "vitest";
import { buildDocx, parseManuscript, resolveManuscriptOptions } from "../src/compile/docx";
import type { Block, Run } from "../src/compile/docx/blocks";
import { tokenizeWords } from "../src/lib/wordcount";
import { hyperlinkFieldTarget, readDocx, resolvePartPath } from "../src/import/docx-read";
import { ImportReadError, type ImportRun, type ReadResult, type SourcePara } from "../src/import/types";
import {
  NS,
  STYLES_DE,
  STYLES_EN,
  W_STRICT,
  docxFixture,
  drawing,
  esc,
  imageRel,
  keptWtText,
  linkRel,
  nodeInflate,
  para,
  plain,
  png,
  pStyle,
  rawZip,
  run,
  style,
  styled,
  type DocxFixture,
} from "./helpers/docx-fixture";

const read = async (f: DocxFixture): Promise<ReadResult> => readDocx(await docxFixture(f), nodeInflate);

/** Plain text of a run list (breaks as "\n", refs as markers). */
function textOf(runs: ImportRun[]): string {
  return runs
    .map((r) => {
      if ("text" in r) return r.text;
      if ("br" in r) return "\n";
      if ("note" in r) return `[^${r.note}]`;
      if ("comment" in r) return `[c${r.comment}]`;
      return `![${r.alt ?? ""}](${r.image})`;
    })
    .join("");
}
const texts = (res: ReadResult) => res.paras.map((p) => textOf(p.runs));
const byText = (res: ReadResult, t: string) => res.paras.find((p) => textOf(p.runs) === t) as SourcePara;

// Footnotes as Word writes them: separators by TYPE, ids -1 and 0. Google's real first note is id 0.
const SEPARATORS =
  '<w:footnote w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:footnote>' +
  '<w:footnote w:type="continuationSeparator" w:id="0"><w:p><w:r><w:continuationSeparator/></w:r></w:p></w:footnote>';

const NUMBERING =
  // 1: bullets; 2: decimal list; 3: "Chapter %1" on Heading1 (linked by pStyle); 4: upperRoman headings; 5: cardinal words
  '<w:abstractNum w:abstractNumId="10"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/></w:lvl>' +
  '<w:lvl w:ilvl="1"><w:numFmt w:val="bullet"/><w:lvlText w:val="o"/></w:lvl></w:abstractNum>' +
  '<w:abstractNum w:abstractNumId="20"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl></w:abstractNum>' +
  '<w:abstractNum w:abstractNumId="30"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:pStyle w:val="ChapterHeading"/>' +
  '<w:suff w:val="space"/><w:lvlText w:val="Chapter %1"/></w:lvl></w:abstractNum>' +
  '<w:abstractNum w:abstractNumId="40"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="upperRoman"/><w:lvlText w:val="%1."/></w:lvl></w:abstractNum>' +
  '<w:abstractNum w:abstractNumId="50"><w:lvl w:ilvl="0"><w:start w:val="1"/>' +
  '<mc:AlternateContent><mc:Choice Requires="w14"><w:numFmt w:val="cardinalText"/></mc:Choice><mc:Fallback><w:numFmt w:val="decimal"/></mc:Fallback></mc:AlternateContent>' +
  '<w:suff w:val="nothing"/><w:lvlText w:val="CHAPTER %1: "/></w:lvl></w:abstractNum>' +
  '<w:num w:numId="1"><w:abstractNumId w:val="10"/></w:num>' +
  '<w:num w:numId="2"><w:abstractNumId w:val="20"/></w:num>' +
  '<w:num w:numId="3"><w:abstractNumId w:val="30"/></w:num>' +
  '<w:num w:numId="4"><w:abstractNumId w:val="40"/></w:num>' +
  '<w:num w:numId="5"><w:abstractNumId w:val="50"/></w:num>' +
  '<w:num w:numId="6"><w:abstractNumId w:val="20"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="7"/></w:lvlOverride></w:num>';
const numPr = (numId: number, ilvl = 0) => `<w:numPr><w:ilvl w:val="${ilvl}"/><w:numId w:val="${numId}"/></w:numPr>`;

/** One fixture per feature and per producer quirk (plan §6.6); the invariant test runs over all of them. */
const F = {
  runs: {
    styles: STYLES_EN,
    body:
      para(
        run("Plain ") +
          run("bold", "<w:b/>") +
          run(" ") +
          run("italic", "<w:i/>") +
          run(" ") +
          run("under", '<w:u w:val="single"/>') +
          run(" ") +
          run("struck", "<w:strike/>") +
          run(" ") +
          run("double", "<w:dstrike/>") +
          run(" x") +
          run("2", '<w:vertAlign w:val="superscript"/>') +
          run(" H") +
          run("2", '<w:vertAlign w:val="subscript"/>') +
          run("O ") +
          run("marked", '<w:highlight w:val="yellow"/>') +
          run(" ") +
          run("emph", '<w:rStyle w:val="Emphasis"/>')
      ) +
      // Toggles honour w:val: 0 / false / off all mean OFF; u w:val="none" too.
      para(
        run("not bold", '<w:b w:val="0"/>') +
          run(" not italic", '<w:i w:val="false"/>') +
          run(" not under", '<w:u w:val="none"/>') +
          run(" no mark", '<w:highlight w:val="none"/>') +
          run(" on", '<w:b w:val="1"/>')
      ) +
      // Word splits runs at proofing marks and rsids: one run comes back.
      para(
        '<w:r w:rsidR="00A1"><w:rPr><w:i/><w:lang w:val="en-US"/></w:rPr><w:t>Hel</w:t></w:r><w:proofErr w:type="spellStart"/>' +
          '<w:r w:rsidR="00B2"><w:rPr><w:i/></w:rPr><w:t>lo</w:t></w:r><w:proofErr w:type="spellEnd"/><w:bookmarkStart w:id="1" w:name="x"/>' +
          '<w:r><w:rPr><w:i/></w:rPr><w:t xml:space="preserve"> world</w:t></w:r><w:bookmarkEnd w:id="1"/>'
      ) +
      para(
        run("a\tb") +
          "<w:r><w:br/><w:t>line two</w:t><w:cr/><w:t>three</w:t></w:r>" +
          "<w:r><w:t>well</w:t><w:noBreakHyphen/><w:t>known co</w:t><w:softHyphen/><w:t>operate</w:t><w:lastRenderedPageBreak/></w:r>"
      ),
  },
  headings: {
    styles:
      STYLES_EN +
      style("ChapterTitle", "Chapter Title", { basedOn: "Heading1" }) +
      style("NamedOnly", "Heading 2") +
      style("Heading9", "Normal") +
      style("BodyOverride", "heading 1", { pPr: '<w:outlineLvl w:val="9"/>' }),
    body:
      styled("Heading1", "Chapter One") +
      plain("Body.") +
      styled("ChapterTitle", "Via basedOn") +
      styled("NamedOnly", "By name only") +
      para(run("Direct outline level"), '<w:outlineLvl w:val="2"/>') +
      styled("Heading9", "Style ID says heading, name says Normal") +
      styled("BodyOverride", "outlineLvl 9 is body text") +
      styled("Heading1", "") +
      styled("Heading1", "  \u00a0 "),
  },
  localized: {
    styles: STYLES_DE,
    body: styled("Titel", "Das Buch") + styled("berschrift1", "Kapitel 1") + plain("Es war einmal.") + styled("berschrift2", "Szene"),
  },
  duplicateStyles: {
    // Word → Google Docs → Word: two Heading1 definitions; the FIRST (no outlineLvl, name "heading 1") wins.
    styles:
      style("Normal", "normal", { dflt: true }) +
      style("Heading1", "heading 1", { basedOn: "Normal" }) +
      style("Normal", "Normal") +
      style("Heading1", "Not a heading", { pPr: '<w:outlineLvl w:val="4"/>' }),
    body: styled("Heading1", "Heading 1 (Word)") + plain("Sample content (Normal)"),
  },
  roles: {
    styles:
      STYLES_EN +
      style("IntenseQuote", "Intense Quote") +
      style("BlockText", "Block Text") +
      style("MyQuote", "Letter", { basedOn: "Quote" }) +
      // pandoc bases Author (and Date) on Title: a byline is not a second title.
      style("Author", "Author", { basedOn: "Title" }),
    body:
      styled("Title", "The Glass Harbor") +
      styled("Subtitle", "A Novel") +
      styled("TOCHeading", "Contents") +
      styled("TOC1", "Chapter 1\t3") +
      styled("Quote", "Quoted words") +
      styled("IntenseQuote", "Intense") +
      styled("BlockText", "Block") +
      styled("MyQuote", "Dear Anna") +
      styled("Author", "Jane Roe"),
  },
  tocField: {
    styles: STYLES_EN,
    body:
      para(
        '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> TOC \\o "1-3" \\h \\z \\u </w:instrText></w:r>' +
          '<w:r><w:fldChar w:fldCharType="separate"/></w:r>' +
          '<w:hyperlink w:anchor="_Toc1"><w:r><w:t>Prologue</w:t></w:r><w:r><w:tab/></w:r>' +
          '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> PAGEREF _Toc1 \\h </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>' +
          '<w:r><w:t>1</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:hyperlink>'
      ) +
      para(run("Chapter One\t5")) +
      para('<w:r><w:fldChar w:fldCharType="end"/></w:r>') +
      styled("Heading1", "Prologue") +
      plain("Real prose."),
  },
  tocSdt: {
    styles: STYLES_EN,
    body:
      '<w:sdt><w:sdtPr><w:docPartObj><w:docPartGallery w:val="Table of Contents"/><w:docPartUnique/></w:docPartObj></w:sdtPr>' +
      `<w:sdtContent>${styled("TOCHeading", "Contents")}${styled("TOC1", "One\t1")}</w:sdtContent></w:sdt>` +
      plain("After the contents."),
  },
  align: {
    styles: STYLES_EN + style("Centered", "Centered Text", { pPr: '<w:jc w:val="center"/>' }),
    body:
      para(run("center"), '<w:jc w:val="center"/>') +
      para(run("right"), '<w:jc w:val="right"/>') +
      para(run("end"), '<w:jc w:val="end"/>') +
      para(run("justified"), '<w:jc w:val="both"/>') +
      para(run("left"), '<w:jc w:val="left"/>') +
      styled("Centered", "from style") +
      para(run("direct wins"), `${pStyle("Centered")}<w:jc w:val="right"/>`),
  },
  pageBreaks: {
    styles: STYLES_EN + style("Breaky", "Breaky", { pPr: "<w:pageBreakBefore/>" }),
    body:
      // Google: the page break sits at the END of the previous paragraph.
      para(run("End of one.") + '<w:r><w:br w:type="page"/></w:r>') +
      plain("Starts page two.") +
      // Word Ctrl+Enter: a paragraph holding only a break.
      para('<w:r><w:br w:type="page"/></w:r>') +
      plain("Starts page three.") +
      // Break at the start of a paragraph.
      para('<w:r><w:br w:type="page"/></w:r>' + run("Starts page four.")) +
      // Mid-paragraph: the paragraph splits.
      para(run("Before the break.") + '<w:r><w:br w:type="page"/></w:r>' + run("After the break.")) +
      para(run("Style break."), pStyle("Breaky")) +
      // Google writes pageBreakBefore w:val="0": explicitly OFF, even over a style that breaks.
      para(run("Not a break."), `${pStyle("Breaky")}<w:pageBreakBefore w:val="0"/>`) +
      para(run("Direct break."), "<w:pageBreakBefore/>") +
      para(run("Layout cache only.") + "<w:r><w:lastRenderedPageBreak/><w:t> still same page</w:t></w:r>") +
      para('<w:r><w:br w:type="column"/></w:r>' + run("Column break is a line break.")),
  },
  sections: {
    body:
      para(run("Title page."), '<w:sectPr><w:pgSz w:w="12240" w:h="15840"/></w:sectPr>') +
      plain("Section two starts on a new page.") +
      para(run("End of two."), '<w:sectPr><w:type w:val="nextPage"/></w:sectPr>') +
      plain("Section three is continuous.") +
      para(run("End of three."), '<w:sectPr><w:type w:val="continuous"/></w:sectPr>') +
      plain("Section four.") +
      '<w:sectPr><w:type w:val="oddPage"/></w:sectPr>',
  },
  lists: {
    styles: STYLES_EN + style("ListBullet", "List Bullet", { pPr: numPr(1) }),
    numbering: NUMBERING,
    body:
      para(run("bullet one"), numPr(1)) +
      para(run("bullet nested"), numPr(1, 1)) +
      para(run("first"), numPr(2)) +
      para(run("second"), numPr(2)) +
      para(run("numId 0 means none"), numPr(0)) +
      styled("ListBullet", "from style") +
      para(run("unknown numbering"), numPr(99)),
  },
  numberedHeadings: {
    styles:
      STYLES_EN +
      // Word's multilevel "Chapter 1" list: the heading style carries numId, the lvl links back by pStyle (no ilvl).
      style("ChapterHeading", "heading 1", { pPr: '<w:numPr><w:numId w:val="3"/></w:numPr><w:outlineLvl w:val="0"/>' }),
    numbering: NUMBERING,
    body:
      styled("ChapterHeading", "") +
      plain("Prose one.") +
      styled("ChapterHeading", "The Storm") +
      plain("Prose two.") +
      para(run("Rome"), pStyle("Heading2") + numPr(4)) +
      para(run("Athens"), pStyle("Heading2") + numPr(4)) +
      para(run("Words"), pStyle("Heading1") + numPr(5)) +
      para(run("Restarted"), numPr(6)) +
      para(run("labelled body paragraph"), numPr(3)),
  },
  tables: {
    body:
      "<w:tbl><w:tblPr><w:tblW w:w=\"0\"/></w:tblPr><w:tblGrid><w:gridCol/><w:gridCol/></w:tblGrid>" +
      `<w:tr><w:trPr/><w:tc><w:tcPr><w:tcW w:w="1"/></w:tcPr>${plain("Name")}</w:tc><w:tc>${plain("Age")}</w:tc></w:tr>` +
      `<w:tr><w:tc>${plain("Anna")}${plain("Karenina")}${para("")}</w:tc><w:tc>` +
      `<w:tbl><w:tr><w:tc>${plain("in")}</w:tc><w:tc>${plain("ner")}</w:tc></w:tr><w:tr><w:tc>${plain("x")}</w:tc></w:tr></w:tbl></w:tc></w:tr>` +
      "</w:tbl>" +
      plain("After the table.") +
      `<w:tbl><w:tr><w:tc>${para("")}</w:tc></w:tr></w:tbl>`,
  },
  notes: {
    footnotes:
      SEPARATORS.replace('w:id="0"', 'w:id="-2"') +
      // Google Docs: the first real footnote has id 0.
      `<w:footnote w:id="0"><w:p><w:r><w:footnoteRef/></w:r><w:r><w:t xml:space="preserve"> A zero-id note.</w:t></w:r></w:p></w:footnote>` +
      `<w:footnote w:id="1"><w:p><w:r><w:footnoteRef/></w:r>${run(" See ")}<w:hyperlink r:id="rIdN1">${run("the source")}</w:hyperlink></w:p>${plain("Second paragraph.")}</w:footnote>`,
    footnoteRels: linkRel("rIdN1", "https://example.test/source"),
    endnotes:
      '<w:endnote w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:endnote>' +
      `<w:endnote w:id="1"><w:p><w:r><w:endnoteRef/></w:r>${run(" An endnote.")}</w:p></w:endnote>`,
    body:
      para(run("Claim") + '<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteReference w:id="0"/></w:r>' + run(" and more") +
        '<w:r><w:footnoteReference w:id="1"/></w:r>' + run(" end") + '<w:r><w:endnoteReference w:id="1"/></w:r>'),
  },
  comments: {
    comments:
      `<w:comment w:id="0" w:author="Ed Itor" w:initials="EI"><w:p><w:r><w:annotationRef/></w:r>${run("Tighten this.")}</w:p>${plain("Really.")}</w:comment>` +
      `<w:comment w:id="1" w:author=""><w:p>${run("Point comment")}</w:p></w:comment>`,
    body:
      para(
        '<w:commentRangeStart w:id="0"/>' + run("Some words") + '<w:commentRangeEnd w:id="0"/>' +
          '<w:r><w:commentReference w:id="0"/></w:r>' + run(" then a point") + '<w:r><w:commentReference w:id="1"/></w:r>' +
          '<w:commentRangeStart w:id="7"/>' + run(".")
      ),
  },
  links: {
    styles: STYLES_EN,
    rels: linkRel("rIdL1", "https://example.test/a?b=1&c=2"),
    body:
      para(
        run("Visit ") +
          `<w:hyperlink r:id="rIdL1" w:history="1">${run("the site", '<w:rStyle w:val="Hyperlink"/>')}</w:hyperlink>` +
          run(" or ") +
          `<w:hyperlink w:anchor="_Toc2">${run("an internal anchor")}</w:hyperlink>` +
          run(" or ") +
          '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> HYPERLINK "https://field.test/" \\o "tip" </w:instrText></w:r>' +
          '<w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>a field link</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>' +
          `<w:fldSimple w:instr=" HYPERLINK &quot;https://simple.test/&quot; ">${run(" simple")}</w:fldSimple>`
      ),
  },
  images: {
    rels:
      imageRel("rIdI1", "media/image1.png") +
      imageRel("rIdI2", "media/orn.png") +
      imageRel("rIdI3", "media/image3.emf") +
      imageRel("rIdI4", "../word/media/Photo.JPG") +
      '<Relationship Id="rIdI5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="https://cdn.test/x.png" TargetMode="External"/>',
    media: {
      "word/media/image1.png": png(10, 5, 1),
      "word/media/orn.png": png(3, 3, 2),
      "word/media/image3.emf": new Uint8Array([1, 0, 0, 0]),
      "word/media/photo.jpg": new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0, 20, 0, 30, 3, 1, 1, 1, 1, 1]),
    },
    body:
      para(drawing("rIdI1", "A map of the harbor")) +
      plain("Scene one.") +
      para(drawing("rIdI2"), '<w:jc w:val="center"/>') +
      plain("Scene two.") +
      para(drawing("rIdI2"), '<w:jc w:val="center"/>') +
      para(run("Inline ") + drawing("rIdI1") + run(" picture.")) +
      para(drawing("rIdI3")) +
      para('<w:r><w:pict><v:shape alt="old style"><v:imagedata r:id="rIdI4" o:title="vml"/></v:shape></w:pict></w:r>') +
      para('<w:r><w:drawing><wp:inline><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:link="rIdI5"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>'),
  },
  rules: {
    body:
      plain("Before.") +
      // Word AutoFormat: *** + Enter became an empty paragraph with a bottom border.
      para("", '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="auto"/></w:pBdr>') +
      plain("After border.") +
      para("", '<w:pBdr><w:top w:val="none"/></w:pBdr>') +
      para(run("Bordered text stays prose"), '<w:pBdr><w:bottom w:val="single"/></w:pBdr>') +
      // pandoc's thematic break.
      para('<w:r><w:pict><v:rect style="width:0;height:1.5pt" o:hralign="center" o:hrstd="t" o:hr="t"/></w:pict></w:r>') +
      plain("After vml.") +
      // A dingbat-font ornament.
      para('<w:r><w:sym w:font="Wingdings" w:char="F09F"/></w:r><w:r><w:t xml:space="preserve"> </w:t></w:r><w:r><w:sym w:font="Wingdings" w:char="F09F"/></w:r>', '<w:jc w:val="center"/>') +
      para(run("Tick ") + '<w:r><w:sym w:font="Symbol" w:char="2713"/></w:r>') +
      plain("***") +
      plain("#") +
      plain("oOo"),
  },
  tracked: {
    styles: STYLES_EN,
    body:
      para(
        run("The ") +
          '<w:ins w:id="1" w:author="A"><w:r><w:t>new</w:t></w:r></w:ins>' +
          '<w:del w:id="2" w:author="A"><w:r><w:delText xml:space="preserve">old dusty</w:delText></w:r></w:del>' +
          run(" harbor ") +
          '<w:moveFrom w:id="3"><w:r><w:t>moved away</w:t></w:r></w:moveFrom>' +
          '<w:moveTo w:id="4"><w:r><w:t>arrived</w:t></w:r></w:moveTo>'
      ) +
      // A deleted paragraph (text and mark): it disappears entirely.
      para('<w:del w:id="5"><w:r><w:delText>Gone paragraph</w:delText></w:r></w:del>', '<w:rPr><w:del w:id="6" w:author="A"/></w:rPr>') +
      // Property changes carry the OLD properties: never read them.
      para(run("Now body text", "<w:rPrChange><w:rPr><w:b/></w:rPr></w:rPrChange>"), '<w:pPrChange><w:pPr><w:pStyle w:val="Heading1"/></w:pPr></w:pPrChange>') +
      plain("Kept."),
  },
  textBox: {
    body:
      para(
        run("Anchor text ") +
          "<w:r><mc:AlternateContent><mc:Choice Requires=\"wps\"><w:drawing><wp:anchor><wp:docPr id=\"2\" name=\"Text Box 2\"/>" +
          `<a:graphic><a:graphicData><wps:wsp><wps:txbx><w:txbxContent>${plain("Inside the box.")}${plain("Second line.")}</w:txbxContent></wps:txbx></wps:wsp></a:graphicData></a:graphic>` +
          "</wp:anchor></w:drawing></mc:Choice><mc:Fallback><w:pict><v:shape><v:textbox>" +
          `<w:txbxContent>${plain("Inside the box.")}${plain("Second line.")}</w:txbxContent></v:textbox></v:shape></w:pict></mc:Fallback></mc:AlternateContent></w:r>` +
          run("continues.")
      ) + plain("Next paragraph."),
  },
  fields: {
    body:
      para(
        run("Page ") +
          '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r>' +
          '<w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>7</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>' +
          run(" of ") +
          `<w:fldSimple w:instr=" NUMPAGES ">${run("9")}</w:fldSimple>`
      ) +
      // Malformed: a field that never separates or ends must not swallow later prose.
      para('<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> BROKEN </w:instrText></w:r>' + run("x")) +
      plain("Still here."),
  },
  hidden: {
    body:
      para(run("Shown ") + run("secret words", "<w:vanish/>") + run("visible", '<w:vanish w:val="0"/>')) +
      para(run("hidden para", "<w:vanish/>"), "<w:rPr><w:vanish/></w:rPr>") +
      plain("After."),
  },
  headerFooter: {
    headers: [plain("Roe / THE GLASS HARBOR / 1")],
    footers: [plain("Confidential draft")],
    body: plain("Body text."),
  },
  ruby: {
    body: para("<w:r><w:ruby><w:rubyPr><w:rubyAlign w:val=\"center\"/></w:rubyPr><w:rt><w:r><w:t>かんじ</w:t></w:r></w:rt><w:rubyBase><w:r><w:t>漢字</w:t></w:r></w:rubyBase></w:ruby></w:r>" + run("を読む")),
  },
  empty: {
    body: plain("One.") + para("") + para(run("   ")) + para(run("\u00a0\u00a0")) + para('<w:r><w:t xml:space="preserve">\u200b</w:t></w:r>') + plain("Two."),
  },
  core: {
    core: { title: "  The Glass   Harbor ", creator: "Jane Roe" },
    body: plain("x"),
  },
  inlineSdt: {
    body: para(run("Dear ") + '<w:sdt><w:sdtPr><w:alias w:val="Name"/><w:showingPlcHdr/></w:sdtPr><w:sdtContent>' + run("Anna") + "</w:sdtContent></w:sdt>" + run(",")),
  },
  math: {
    body: para(run("Energy ") + '<m:oMath><m:r><m:t>E=mc</m:t></m:r><m:sSup><m:e/><m:sup><m:r><m:t>2</m:t></m:r></m:sup></m:sSup></m:oMath>'),
  },
} satisfies Record<string, DocxFixture>;

describe("docx-read: runs and formatting", () => {
  it("keeps bold/italic/underline/strike/sup/sub/highlight and character styles", async () => {
    const res = await read(F.runs);
    const runs = res.paras[0].runs;
    expect(runs).toEqual([
      { text: "Plain " },
      { text: "bold", bold: true },
      { text: " " },
      { text: "italic", italic: true },
      { text: " " },
      { text: "under", underline: true },
      { text: " " },
      { text: "struck", strike: true },
      { text: " " },
      { text: "double", strike: true },
      { text: " x" },
      { text: "2", sup: true },
      { text: " H" },
      { text: "2", sub: true },
      { text: "O " },
      { text: "marked", highlight: true },
      { text: " " },
      { text: "emph", italic: true },
    ]);
  });

  it("honours every toggle's w:val", async () => {
    const res = await read(F.runs);
    expect(res.paras[1].runs).toEqual([{ text: "not bold not italic not under no mark" }, { text: " on", bold: true }]);
  });

  it("merges runs Word split at proofing marks and rsids", async () => {
    const res = await read(F.runs);
    expect(res.paras[2].runs).toEqual([{ text: "Hello world", italic: true }]);
  });

  it("tabs, line breaks, non-breaking and soft hyphens; ignores lastRenderedPageBreak", async () => {
    const res = await read(F.runs);
    expect(textOf(res.paras[3].runs)).toBe("a\tb\nline two\nthreewell-known cooperate");
    expect(res.paras[3].breakBefore).toBeUndefined();
    expect(res.paras).toHaveLength(4);
  });
});

describe("docx-read: heading levels (outlineLvl → basedOn chain → style NAME, never the id)", () => {
  it("reads levels from styles, names and direct outline levels", async () => {
    const res = await read(F.headings);
    const lv = (t: string) => byText(res, t)?.level;
    expect(lv("Chapter One")).toBe(1);
    expect(lv("Body.")).toBeUndefined();
    expect(lv("Via basedOn")).toBe(1);
    expect(lv("By name only")).toBe(2);
    expect(lv("Direct outline level")).toBe(3);
    expect(lv("Style ID says heading, name says Normal")).toBeUndefined();
    expect(lv("outlineLvl 9 is body text")).toBeUndefined();
    expect(byText(res, "Chapter One").styleName).toBe("heading 1");
  });

  it("an empty heading paragraph is not a heading", async () => {
    const res = await read(F.headings);
    const last = res.paras.slice(-2);
    expect(last.map((p) => [p.empty, p.level])).toEqual([
      [true, undefined],
      [true, undefined],
    ]);
  });

  it("localized style ids (German Word) still read by NAME", async () => {
    const res = await read(F.localized);
    expect(res.paras.map((p) => [textOf(p.runs), p.level, p.role])).toEqual([
      ["Das Buch", undefined, "title"],
      ["Kapitel 1", 1, null],
      ["Es war einmal.", undefined, null],
      ["Szene", 2, null],
    ]);
  });

  it("duplicate styleIds: the first definition wins", async () => {
    const res = await read(F.duplicateStyles);
    expect(res.paras[0].level).toBe(1);
    expect(res.paras[0].styleName).toBe("heading 1");
    expect(res.paras[1].level).toBeUndefined();
  });
});

describe("docx-read: roles", () => {
  it("title, subtitle, TOC and quote styles by name (and through basedOn)", async () => {
    const res = await read(F.roles);
    expect(res.paras.map((p) => p.role)).toEqual(["title", "subtitle", "toc", "toc", "quote", "quote", "quote", "quote", null]);
    expect(byText(res, "Contents").level).toBeUndefined(); // TOC Heading: outlineLvl 9
    // A quote style's italic is the writer's formatting; a Title's bold is presentation.
    expect(byText(res, "Quoted words").runs).toEqual([{ text: "Quoted words", italic: true }]);
    expect(byText(res, "The Glass Harbor").runs).toEqual([{ text: "The Glass Harbor" }]);
  });

  it("a TOC field's result is contents; its instructions never show", async () => {
    const res = await read(F.tocField);
    expect(res.paras.map((p) => [textOf(p.runs), p.role])).toEqual([
      ["Prologue\t1", "toc"],
      ["Chapter One\t5", "toc"],
      ["", "toc"],
      ["Prologue", null],
      ["Real prose.", null],
    ]);
  });

  it("a Table of Contents content control is contents", async () => {
    const res = await read(F.tocSdt);
    expect(res.paras.map((p) => p.role)).toEqual(["toc", "toc", null]);
  });
});

describe("docx-read: alignment", () => {
  it("maps w:jc (direct over style); left is the default and not reported", async () => {
    const res = await read(F.align);
    expect(res.paras.map((p) => p.align)).toEqual(["center", "right", "right", "justify", undefined, "center", "right"]);
  });
});

describe("docx-read: page and section breaks", () => {
  it("places page breaks before the paragraph they start", async () => {
    const res = await read(F.pageBreaks);
    expect(res.paras.map((p) => [textOf(p.runs), p.breakBefore])).toEqual([
      ["End of one.", undefined],
      ["Starts page two.", "page"],
      ["Starts page three.", "page"],
      ["Starts page four.", "page"],
      ["Before the break.", undefined],
      ["After the break.", "page"],
      ["Style break.", "page"],
      ["Not a break.", undefined],
      ["Direct break.", "page"],
      ["Layout cache only. still same page", undefined],
      ["\nColumn break is a line break.", undefined],
    ]);
  });

  it("a sectPr in pPr breaks before the next paragraph unless the next section is continuous", async () => {
    const res = await read(F.sections);
    expect(res.paras.map((p) => p.breakBefore)).toEqual([undefined, "section", undefined, undefined, undefined, "section"]);
    // Section three's start break is taken back by its own sectPr (continuous); four's final sectPr is oddPage.
    expect(res.paras.map((p) => textOf(p.runs))).toEqual([
      "Title page.",
      "Section two starts on a new page.",
      "End of two.",
      "Section three is continuous.",
      "End of three.",
      "Section four.",
    ]);
  });

  it("section four (after a continuous section) breaks when its own type is a page type", async () => {
    const body =
      para(run("A"), '<w:sectPr><w:type w:val="continuous"/></w:sectPr>') + plain("B") + '<w:sectPr><w:type w:val="nextPage"/></w:sectPr>';
    const res = await read({ body });
    expect(res.paras.map((p) => p.breakBefore)).toEqual([undefined, "section"]);
    const cont = await read({ body: para(run("A"), "<w:sectPr/>") + plain("B") + '<w:sectPr><w:type w:val="continuous"/></w:sectPr>' });
    expect(cont.paras.map((p) => p.breakBefore)).toEqual([undefined, undefined]);
  });
});

describe("docx-read: lists and numbering", () => {
  it("numPr makes list items (bullet vs ordered, depth); numId 0 and unknown ids don't", async () => {
    const res = await read(F.lists);
    expect(res.paras.map((p) => p.list)).toEqual([
      { depth: 0, ordered: false },
      { depth: 1, ordered: false },
      { depth: 0, ordered: true },
      { depth: 0, ordered: true },
      undefined,
      { depth: 0, ordered: false },
      undefined,
    ]);
    expect(texts(res)[2]).toBe("first"); // list markers are the renderer's job
  });

  it("auto-numbered headings get their label from numbering.xml lvlText", async () => {
    const res = await read(F.numberedHeadings);
    expect(res.paras.map((p) => [textOf(p.runs), p.level])).toEqual([
      ["Chapter 1", 1],
      ["Prose one.", undefined],
      ["Chapter 2 The Storm", 1],
      ["Prose two.", undefined],
      ["I. Rome", 2],
      ["II. Athens", 2],
      ["CHAPTER One: Words", 1],
      ["Restarted", undefined],
      ["Chapter 3 labelled body paragraph", undefined],
    ]);
    expect(res.paras[7].list).toEqual({ depth: 0, ordered: true });
  });
});

describe("docx-read: tables", () => {
  it("rows and cells; cell paragraphs join with line breaks; nested tables flatten", async () => {
    const res = await read(F.tables);
    const t = res.paras[0];
    expect(t.kind).toBe("table");
    expect(t.empty).toBe(false);
    expect(t.rows?.map((r) => r.map(textOf))).toEqual([
      ["Name", "Age"],
      ["Anna\nKarenina", "in · ner\nx"],
    ]);
    expect(texts(res)[1]).toBe("After the table.");
    expect(res.paras[2]).toMatchObject({ kind: "table", empty: true });
  });
});

describe("docx-read: footnotes and endnotes", () => {
  it("filters separators by w:type (not id), keeps refs and note bodies", async () => {
    const res = await read(F.notes);
    expect(textOf(res.paras[0].runs)).toBe("Claim[^fn0] and more[^fn1] end[^en1]");
    expect([...res.notes.keys()].sort()).toEqual(["en1", "fn0", "fn1"]);
    expect((res.notes.get("fn0") as ImportRun[][]).map(textOf)).toEqual(["A zero-id note."]);
    const fn1 = res.notes.get("fn1") as ImportRun[][];
    expect(fn1.map(textOf)).toEqual(["See the source", "Second paragraph."]);
    expect(fn1[0]).toContainEqual({ text: "the source", href: "https://example.test/source" });
    expect((res.notes.get("en1") as ImportRun[][]).map(textOf)).toEqual(["An endnote."]);
  });
});

describe("docx-read: comments", () => {
  it("anchors comments once (range start or point reference); missing ids are ignored", async () => {
    const res = await read(F.comments);
    expect(textOf(res.paras[0].runs)).toBe("[c0]Some words then a point[c1].");
    expect(res.comments.get("0")).toEqual({ author: "Ed Itor", text: "Tighten this. Really." });
    expect(res.comments.get("1")).toEqual({ text: "Point comment" });
    expect(res.comments.has("7")).toBe(false);
  });
});

describe("docx-read: hyperlinks", () => {
  it("external links, HYPERLINK fields; internal anchors and the Hyperlink style's underline are dropped", async () => {
    const res = await read(F.links);
    expect(res.paras[0].runs).toEqual([
      { text: "Visit " },
      { text: "the site", href: "https://example.test/a?b=1&c=2" },
      { text: " or an internal anchor or " },
      { text: "a field link", href: "https://field.test/" },
      { text: " simple", href: "https://simple.test/" },
    ]);
  });

  it("parses HYPERLINK field codes", () => {
    expect(hyperlinkFieldTarget(' HYPERLINK "https://a.test/" ')).toBe("https://a.test/");
    expect(hyperlinkFieldTarget(' HYPERLINK \\l "_Toc1" ')).toBeUndefined();
    expect(hyperlinkFieldTarget(' HYPERLINK "https://a.test/" \\l "frag" \\o "tip"')).toBe("https://a.test/#frag");
    expect(hyperlinkFieldTarget(" PAGE ")).toBeUndefined();
  });
});

describe("docx-read: images", () => {
  it("copies used images (named, typed by content), flags reused ornaments, reports unsupported ones", async () => {
    const res = await read(F.images);
    expect(res.paras.map((p) => [p.kind, p.rule ?? ""])).toEqual([
      ["image", ""],
      ["para", ""],
      ["rule", "ornament"],
      ["para", ""],
      ["rule", "ornament"],
      ["para", ""],
      ["para", ""],
      ["image", ""],
      ["para", ""],
    ]);
    expect(res.paras[0].runs).toEqual([{ image: "word/media/image1.png", alt: "A map of the harbor" }]);
    expect(textOf(res.paras[5].runs)).toBe("Inline ![](word/media/image1.png) picture.");
    expect(res.paras[6]).toMatchObject({ kind: "para", empty: true, runs: [] }); // EMF only
    expect(res.paras[7].runs).toEqual([{ image: "word/media/photo.jpg", alt: "old style" }]);
    expect([...res.images.keys()]).toEqual(["word/media/image1.png", "word/media/orn.png", "word/media/photo.jpg"]);
    expect(res.images.get("word/media/image1.png")).toMatchObject({ name: "image1.png", mime: "image/png" });
    expect(res.images.get("word/media/photo.jpg")).toMatchObject({ name: "photo.jpg", mime: "image/jpeg" });
    expect(res.images.get("word/media/image1.png")?.data).toEqual(png(10, 5, 1));
    expect(res.omissions.unsupportedImages).toEqual(["word/media/image3.emf", "https://cdn.test/x.png"]);
  });

  it("an image used once as a paragraph's only content is an illustration, not a break", async () => {
    const res = await read({ rels: imageRel("rIdI1", "media/a.png"), media: { "word/media/a.png": png() }, body: para(drawing("rIdI1")) });
    expect(res.paras[0].kind).toBe("image");
  });

  it("two media parts with the same bytes count as one reused ornament", async () => {
    const res = await read({
      rels: imageRel("r1", "media/a.png") + imageRel("r2", "media/b.png"),
      media: { "word/media/a.png": png(2, 2, 9), "word/media/b.png": png(2, 2, 9) },
      body: para(drawing("r1")) + plain("x") + para(drawing("r2")),
    });
    expect(res.paras.map((p) => p.rule)).toEqual(["ornament", undefined, "ornament"]);
  });

  it("gives clashing basenames unique, case-insensitive names", async () => {
    const res = await read({
      rels: imageRel("r1", "media/pic.png") + imageRel("r2", "media2/PIC.png"),
      media: { "word/media/pic.png": png(1, 1, 1), "word/media2/PIC.png": png(1, 1, 2) },
      body: para(drawing("r1")) + para(drawing("r2")),
    });
    expect([...res.images.values()].map((i) => i.name)).toEqual(["pic.png", "PIC-2.png"]);
  });
});

describe("docx-read: rule paragraphs (scene breaks that aren't text)", () => {
  it("border-only, VML horizontal rules and symbol ornaments are rules; text ornaments stay prose", async () => {
    const res = await read(F.rules);
    expect(res.paras.map((p) => [p.kind, p.rule ?? "", p.empty, textOf(p.runs)])).toEqual([
      ["para", "", false, "Before."],
      ["rule", "border", true, ""],
      ["para", "", false, "After border."],
      ["para", "", true, ""],
      ["para", "", false, "Bordered text stays prose"],
      ["rule", "vml", true, ""],
      ["para", "", false, "After vml."],
      ["rule", "sym", false, ""],
      ["para", "", false, "Tick ✓"],
      ["para", "", false, "***"],
      ["para", "", false, "#"],
      ["para", "", false, "oOo"],
    ]);
    expect(res.paras[7].align).toBe("center");
  });
});

describe("docx-read: tracked changes", () => {
  it("accepts insertions and moves, drops deletions, and counts both", async () => {
    const res = await read(F.tracked);
    expect(texts(res)).toEqual(["The new harbor arrived", "Now body text", "Kept."]);
    expect(res.omissions.deletedWords).toBe(6); // "old dusty", "moved away", "Gone paragraph"
    expect(res.omissions.acceptedInsertions).toBe(2);
    expect(byText(res, "Now body text").level).toBeUndefined();
    expect(byText(res, "Now body text").runs).toEqual([{ text: "Now body text" }]);
  });
});

describe("docx-read: Markup Compatibility and text boxes", () => {
  it("reads mc:Choice only: the text box comes out once, after its anchor paragraph", async () => {
    const res = await read(F.textBox);
    expect(texts(res)).toEqual(["Anchor text continues.", "Inside the box.", "Second line.", "Next paragraph."]);
  });
});

describe("docx-read: fields", () => {
  it("keeps results, never instructions (nested too); a broken field can't swallow prose", async () => {
    const res = await read(F.fields);
    expect(texts(res)).toEqual(["Page 7 of 9", "x", "Still here."]);
  });

  it("a nested field inside another field's instruction shows neither (IF … REF …)", async () => {
    // Kept out of the D7 fixtures: the REF's result is w:t text Word never shows.
    const body = para(
      '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> IF </w:instrText></w:r>' +
        '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> REF x </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>' +
        '<w:r><w:t>hidden-in-instruction</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>' +
        '<w:r><w:instrText> = 1 "yes" "no" </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>' +
        '<w:r><w:t>yes</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>'
    );
    expect(texts(await read({ body }))).toEqual(["yes"]);
  });
});

describe("docx-read: hidden text, headers and footers", () => {
  it("counts hidden words and drops them; a hidden paragraph disappears", async () => {
    const res = await read(F.hidden);
    expect(texts(res)).toEqual(["Shown visible", "After."]);
    expect(res.omissions.hiddenWords).toBe(4);
  });

  it("counts header and footer words, never imports them", async () => {
    const res = await read(F.headerFooter);
    expect(texts(res)).toEqual(["Body text."]);
    expect(res.omissions.headerFooterWords).toBe(7);
  });
});

describe("docx-read: odds and ends", () => {
  it("ruby keeps the base and its reading", async () => {
    expect(texts(await read(F.ruby))).toEqual(["漢字（かんじ）を読む"]);
  });

  it("empty paragraphs: whitespace, NBSP and zero-width space are empty", async () => {
    const res = await read(F.empty);
    expect(res.paras.map((p) => p.empty)).toEqual([false, true, true, true, true, false]);
  });

  it("core properties give the title and author", async () => {
    expect((await read(F.core)).meta).toEqual({ title: "The Glass Harbor", creator: "Jane Roe" });
    expect((await read({ body: plain("x") })).meta).toEqual({});
  });

  it("inline content controls and math keep their text", async () => {
    expect(texts(await read(F.inlineSdt))).toEqual(["Dear Anna,"]);
    expect(texts(await read(F.math))).toEqual(["Energy E=mc2"]);
  });

  it("Strict OOXML reads like Transitional", async () => {
    const documentXml =
      `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="${W_STRICT}"><w:body>` +
      `${styled("Heading1", "Chapter One")}${para(run("Bold", "<w:b/>"))}</w:body></w:document>`;
    const styles = `<?xml version="1.0"?><w:styles xmlns:w="${W_STRICT}">${STYLES_EN}</w:styles>`;
    const res = await read({ documentXml, styles });
    expect(res.paras.map((p) => [textOf(p.runs), p.level])).toEqual([
      ["Chapter One", 1],
      ["Bold", undefined],
    ]);
    expect(res.paras[1].runs[0]).toEqual({ text: "Bold", bold: true });
  });

  it("reads a UTF-16 document part", async () => {
    const xml = `<?xml version="1.0" encoding="UTF-16"?><w:document ${NS}><w:body>${plain("Grüße, “friend” 漢字")}</w:body></w:document>`;
    const bytes = new Uint8Array(2 + xml.length * 2);
    bytes.set([0xff, 0xfe]);
    for (let i = 0; i < xml.length; i++) {
      bytes[2 + 2 * i] = xml.charCodeAt(i) & 0xff;
      bytes[3 + 2 * i] = xml.charCodeAt(i) >> 8;
    }
    expect(texts(await read({ documentXml: bytes }))).toEqual(["Grüße, “friend” 漢字"]);
  });

  it("DEFLATE-compressed packages read the same", async () => {
    const a = await read({ ...F.roles, compress: true });
    const b = await read(F.roles);
    expect(a.paras).toEqual(b.paras);
  });

  it("resolves relationship targets against the source part", () => {
    expect(resolvePartPath("word/", "media/a.png")).toBe("word/media/a.png");
    expect(resolvePartPath("word/", "../media/a.png")).toBe("media/a.png");
    expect(resolvePartPath("word/", "/word/./media/a.png")).toBe("word/media/a.png");
    expect(resolvePartPath("", "word/document.xml")).toBe("word/document.xml");
  });
});

describe("docx-read: typed failures", () => {
  const codeOf = async (bytes: Uint8Array) => {
    try {
      await readDocx(bytes, nodeInflate);
      return "ok";
    } catch (e) {
      return e instanceof ImportReadError ? e.code : `raw: ${String(e)}`;
    }
  };

  it("an archive with no Word document", async () => {
    expect(await codeOf(await docxFixture({ noDocument: true }))).toBe("no-document");
    const workbook = rawZip([{ name: "word/document.xml", data: new TextEncoder().encode("<workbook><sheets/></workbook>") }]);
    expect(await codeOf(workbook)).toBe("no-document");
    expect(await codeOf(rawZip([{ name: "word/document.xml", data: new Uint8Array(0), method: 0 }]))).toBe("no-document");
  });

  it("random corruption gives a typed error or a result, never a raw throw", async () => {
    const good = await docxFixture({ ...F.images, compress: true });
    let seed = 1234567;
    const rand = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    for (let i = 0; i < 150; i++) {
      const bad = good.slice();
      const flips = 1 + Math.floor(rand() * 8);
      for (let f = 0; f < flips; f++) bad[Math.floor(rand() * bad.length)] = Math.floor(rand() * 256);
      const cut = rand() < 0.2 ? bad.subarray(0, Math.floor(rand() * bad.length)) : bad;
      const code = await codeOf(cut);
      expect(code.startsWith("raw")).toBe(false);
    }
  });
});

// ---------------------------------------------------------------------------
// The reader half of plan D7: nothing is dropped silently.

/** Every word of the result (paragraphs, table cells, notes, comments). */
function resultWords(res: ReadResult): Map<string, number> {
  const parts: string[] = [];
  const flat = (runs: ImportRun[]) =>
    runs.map((r) => ("text" in r ? r.text : "br" in r ? " " : "")).join("");
  for (const p of res.paras) {
    parts.push(flat(p.runs));
    for (const row of p.rows ?? []) for (const cell of row) parts.push(flat(cell));
  }
  for (const note of res.notes.values()) for (const runs of note) parts.push(flat(runs));
  for (const c of res.comments.values()) parts.push(c.text);
  return countMap(tokenizeWords(parts.join(" ")));
}

function countMap(words: string[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const w of words) m.set(w, (m.get(w) ?? 0) + 1);
  return m;
}

describe("docx-read: never drops prose (D7, reader half)", () => {
  for (const [name, fixture] of Object.entries(F)) {
    it(`every kept w:t word lands in paras, notes or comments: ${name}`, async () => {
      const f = fixture as DocxFixture;
      const res = await read(f);
      const source = [f.body ?? "", f.footnotes ?? "", f.endnotes ?? "", f.comments ?? ""].map(keptWtText).join(" ");
      const expected = countMap(tokenizeWords(source));
      const got = resultWords(res);
      const missing: string[] = [];
      expected.forEach((n, w) => {
        if ((got.get(w) ?? 0) < n) missing.push(`${w} (${got.get(w) ?? 0}/${n})`);
      });
      expect(missing).toEqual([]);
    });
  }
});

// ---------------------------------------------------------------------------
// Inkswell's own export, read back: the free round trip (plan §10).

const MANUSCRIPT = [
  "# Prologue",
  "",
  "The bells rang *twice* before **anyone** moved.",
  "",
  "A <u>marked</u> word and ~~struck~~ text, plus a tab\there.",
  "",
  "# Chapter 1: Salt",
  "",
  "*She* didn't look back.",
  "",
  "* * *",
  "",
  "By noon the harbor was ***empty***.",
  "",
  "> A quotation, set apart.",
  "",
  '<p align="center">Centered line</p>',
  "",
  "## A scene heading",
  "",
  "Line one  ",
  "line two.",
  "",
  "# Chapter 2",
  "",
  "The end of it.",
].join("\n");

function blockText(runs: Run[]): string {
  return runs.map((r) => ("br" in r ? "\n" : r.text)).join("");
}
const fmt = (runs: (Run | ImportRun)[]) =>
  runs
    .filter((r) => "text" in r)
    .map((r) => {
      const t = r as { text: string; bold?: boolean; italic?: boolean; underline?: boolean; strike?: boolean };
      return [t.text, !!t.bold, !!t.italic, !!t.underline, !!t.strike];
    });

describe("docx-read: Inkswell's own .docx export round trip", () => {
  it("buildDocx → readDocx gives back the headings, paragraphs and formatting", async () => {
    const opts = resolveManuscriptOptions(undefined, { name: "Jane Roe", contact: "jane@example.test" }, "The Glass Harbor", 120);
    const { bytes } = await buildDocx(MANUSCRIPT, opts, 120, undefined, new Date(2026, 0, 1), true);
    const res = await readDocx(bytes, nodeInflate);

    expect(res.meta).toEqual({ title: "The Glass Harbor", creator: "Jane Roe" });
    expect(res.omissions.headerFooterWords).toBeGreaterThan(0);
    const title = res.paras.find((p) => p.role === "title") as SourcePara;
    expect(textOf(title.runs)).toBe("The Glass Harbor");

    // Body = everything after the title page section, minus the END marker.
    const start = res.paras.findIndex((p) => p.breakBefore === "section");
    const body = res.paras.slice(start, -1);
    expect(textOf(res.paras[res.paras.length - 1].runs)).toBe("END");

    const blocks: Block[] = parseManuscript(MANUSCRIPT).blocks;
    expect(body).toHaveLength(blocks.length);
    blocks.forEach((b, i) => {
      const p = body[i];
      if (b.kind === "heading") {
        expect([textOf(p.runs), p.level]).toEqual([blockText(b.runs), b.level]);
      } else if (b.kind === "sceneBreak") {
        expect(textOf(p.runs)).toBe("#");
      } else if (b.kind === "para") {
        expect(textOf(p.runs)).toBe(blockText(b.runs));
        expect(fmt(p.runs)).toEqual(fmt(b.runs));
        if (b.quote) expect(p.role).toBe("quote");
        if (b.align) expect(p.align).toBe(b.align);
      }
    });

    // Chapters after the first break the page (the heading style's pageBreakBefore);
    // the first one's is switched off with w:val="0" and the section break carries it.
    const h1 = body.filter((p) => p.level === 1);
    expect(h1.map((p) => p.breakBefore)).toEqual(["section", "page", "page"]);
  });
});

// ---------------------------------------------------------------------------
// Scale (plan §10): a 200k-word, 1,500-chapter manuscript, built in-test.

function bigDocument(chapters: number, wordsPerChapter: number): string {
  const words = "the harbor bells rang twice before anyone moved and salt wind came off the gray water".split(" ");
  const parts: string[] = [];
  let w = 0;
  let p = 0;
  for (let c = 1; c <= chapters; c++) {
    parts.push(`<w:p w:rsidR="00A1B2C3"><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Chapter ${c}</w:t></w:r></w:p>`);
    let left = wordsPerChapter;
    while (left > 0) {
      const n = Math.min(left, 45);
      const sentence: string[] = [];
      for (let k = 0; k < n; k++) sentence.push(words[w++ % words.length]);
      const half = Math.floor(n / 2);
      parts.push(
        `<w:p w:rsidR="00D4E5F6" w:rsidRDefault="00A1B2C3"><w:r w:rsidR="00123456"><w:rPr><w:rFonts w:ascii="Times New Roman"/><w:lang w:val="en-US"/></w:rPr>` +
          `<w:t xml:space="preserve">${sentence.slice(0, half).join(" ")} </w:t></w:r><w:proofErr w:type="spellStart"/>` +
          `<w:r w:rsidR="00654321"><w:rPr><w:i/><w:lang w:val="en-US"/></w:rPr><w:t>${esc(sentence.slice(half).join(" "))}</w:t></w:r></w:p>`
      );
      left -= n;
      if (++p % 5 === 0 && left > 0) parts.push(`<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6"/></w:pBdr></w:pPr></w:p>`);
    }
  }
  return parts.join("");
}

describe("docx-read: scale", () => {
  it("reads a 200k-word / 1,500-chapter manuscript in well under 5 s", async () => {
    const bytes = await docxFixture({ styles: STYLES_EN, body: bigDocument(1500, 134), compress: true });
    const t0 = performance.now();
    const res = await readDocx(bytes, nodeInflate);
    const ms = performance.now() - t0;
    expect(res.paras.filter((p) => p.level === 1)).toHaveLength(1500);
    expect(res.paras.filter((p) => p.rule === "border").length).toBeGreaterThan(0);
    const words = res.paras.reduce((n, p) => n + tokenizeWords(textOf(p.runs)).length, 0);
    expect(words).toBeGreaterThanOrEqual(200_000);
    expect(ms).toBeLessThan(5000);
  });
});
