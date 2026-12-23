import { describe, expect, it } from "vitest";
import { OoxmlScanner, XmlScanner, decodeEntities, decodeXmlBytes } from "../src/import/xml-scan";

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const W_STRICT = "http://purl.oclc.org/ooxml/wordprocessingml/main";

type Tok = string;
/** Tokens as compact strings: "<w:p", "</w:p", "<w:br/", "'text'". */
function tokens(xml: string, Scanner: typeof XmlScanner = XmlScanner): Tok[] {
  const sc = new Scanner(xml);
  const out: Tok[] = [];
  for (let k = sc.next(); k !== "end"; k = sc.next()) {
    if (k === "open") out.push(`<${sc.name}${sc.selfClosing ? "/" : ""}`);
    else if (k === "close") out.push(`</${sc.name}`);
    else out.push(`'${sc.text}'`);
  }
  return out;
}

describe("xml-scan: tokens", () => {
  it("reads open, close, self-closing tags and text", () => {
    expect(tokens('<a><b x="1"/>hi<c>there</c></a>')).toEqual(["<a", "<b/", "'hi'", "<c", "'there'", "</c", "</a"]);
  });

  it("decodes named and numeric entities, leaves unknown ones as written", () => {
    expect(decodeEntities("a &amp; b &lt;c&gt; &quot;d&quot; &apos;e&apos;")).toBe(`a & b <c> "d" 'e'`);
    expect(decodeEntities("it&#x2019;s &#8217;quoted&#8217; &#X1F600;")).toBe("it’s ’quoted’ 😀");
    expect(decodeEntities("&nbsp; &bogus; & alone")).toBe("&nbsp; &bogus; & alone");
    expect(decodeEntities("&#xD800; &#0;")).toBe("\ufffd \ufffd");
    expect(tokens("<t>Tom &amp; Jerry&#x2026;</t>")).toEqual(["<t", "'Tom & Jerry…'", "</t"]);
  });

  it("keeps a > inside attribute values, and reads both quote styles", () => {
    const sc = new XmlScanner(`<w:instr a="x > y" b='it"s' c = "spaced"/>after`);
    expect(sc.next()).toBe("open");
    expect(sc.attr("a")).toBe("x > y");
    expect(sc.attr("b")).toBe('it"s');
    expect(sc.attr("c")).toBe("spaced");
    expect(sc.attr("missing")).toBeNull();
    expect(sc.selfClosing).toBe(true);
    expect(sc.next()).toBe("text");
    expect(sc.text).toBe("after");
  });

  it("finds tag ends correctly when quotes and > sit in text between tags", () => {
    const xml = `<a x='1'>it's "so" > that</a><b y="2>3" z='4'/>don't<c q="'"/><d r='"'>"</d>`;
    expect(tokens(xml)).toEqual(["<a", `'it's "so" > that'`, "</a", "<b/", "'don't'", "<c/", "<d", `'"'`, "</d"]);
    const sc = new XmlScanner(xml);
    sc.next();
    expect(sc.attr("x")).toBe("1");
    for (let k = sc.next(); k !== "end"; k = sc.next()) {
      if (k === "open" && sc.name === "b") expect([sc.attr("y"), sc.attr("z")]).toEqual(["2>3", "4"]);
      if (k === "open" && sc.name === "d") expect(sc.attr("r")).toBe('"');
    }
  });

  it("decodes entities in attribute values", () => {
    const sc = new XmlScanner('<f w:instr="HYPERLINK &quot;https://x.test/?a=1&amp;b=2&quot;"/>');
    sc.next();
    expect(sc.attr("w:instr")).toBe('HYPERLINK "https://x.test/?a=1&b=2"');
  });

  it("skips comments, processing instructions and a DOCTYPE; reads CDATA verbatim", () => {
    const xml = '<?xml version="1.0"?><!DOCTYPE x [<!ENTITY e "boom">]><!-- <a>not</a> --><r><![CDATA[1 < 2 &amp;]]></r>';
    expect(tokens(xml)).toEqual(["<r", "'1 < 2 &amp;'", "</r"]);
  });

  it("never throws on malformed input", () => {
    for (const bad of ["<a", '<a b="x', "<a><b></a>", "</x></y>", "<!--", "<![CDATA[x", "<?pi", "&#xZZ;", ""]) {
      expect(() => tokens(bad)).not.toThrow();
    }
  });

  it("skip() consumes an element and textContent() concatenates its text", () => {
    const sc = new XmlScanner("<a><b><c>x</c><b>y</b></b><d>1<e>2</e>3</d><f/></a>");
    sc.next(); // <a
    sc.next(); // <b
    sc.skip();
    expect(sc.next()).toBe("open");
    expect(sc.name).toBe("d");
    expect(sc.textContent()).toBe("123");
    expect(sc.next()).toBe("open");
    expect(sc.name).toBe("f");
    sc.skip(); // self-closing: no-op
    expect(sc.next()).toBe("close");
    expect(sc.name).toBe("a");
  });

  it("reports whitespace-only text as blank", () => {
    const sc = new XmlScanner("<a> \n\t<b/>x</a>");
    sc.next();
    sc.next();
    expect(sc.blank).toBe(true);
    sc.next();
    sc.next();
    expect(sc.blank).toBe(false);
  });
});

describe("xml-scan: namespaces", () => {
  it("canonicalizes a non-w prefix bound to WordprocessingML", () => {
    const xml = `<x:document xmlns:x="${W}"><x:body><x:p><x:pPr><x:jc x:val="center"/></x:pPr></x:p></x:body></x:document>`;
    expect(tokens(xml)).toEqual(["<w:document", "<w:body", "<w:p", "<w:pPr", "<w:jc/", "</w:pPr", "</w:p", "</w:body", "</w:document"]);
    const sc = new XmlScanner(xml);
    while (sc.next() !== "end") if (sc.name === "w:jc" && sc.kind === "open") expect(sc.attr("w:val")).toBe("center");
  });

  it("reads Strict OOXML (purl.oclc.org) like Transitional", () => {
    const xml = `<w:document xmlns:w="${W_STRICT}"><w:body><w:p/></w:body></w:document>`;
    expect(tokens(xml)).toEqual(["<w:document", "<w:body", "<w:p/", "</w:body", "</w:document"]);
  });

  it("puts default-namespace elements in their namespace; unprefixed attributes stay bare", () => {
    const xml = `<document xmlns="${W}"><p val="x"/></document>`;
    const sc = new XmlScanner(xml);
    sc.next();
    expect(sc.name).toBe("w:document");
    sc.next();
    expect(sc.name).toBe("w:p");
    expect(sc.attr("val")).toBe("x");
    expect(sc.attr("w:val")).toBeNull();
  });

  it("scopes a declaration to its element (and a self-closing one to itself)", () => {
    const xml = `<root><a xmlns:q="${W}"><q:p/></a><q:p/><b xmlns:z="${W}" z:val="1"/><z:p/></root>`;
    const sc = new XmlScanner(xml);
    const seen: string[] = [];
    for (let k = sc.next(); k !== "end"; k = sc.next()) {
      if (k === "open") seen.push(sc.name + (sc.name === "b" ? `:${sc.attr("w:val")}` : ""));
    }
    expect(seen).toEqual(["root", "a", "w:p", "q:p", "b:1", "z:p"]);
  });

  it("an unknown namespace can't pose as a known prefix; undeclared prefixes are kept", () => {
    const xml = `<r xmlns:w="urn:not-word" xmlns:k="${W}"><w:p/><k:p/><zz:p/></r>`;
    expect(tokens(xml)).toEqual(["<r", "<~w:p/", "<w:p/", "<zz:p/", "</r"]);
  });

  it("an unknown default namespace (Google Docs' root) changes nothing", () => {
    const xml = `<w:document xmlns:w="${W}" xmlns="http://schemas.microsoft.com/office/tasks/2019/documenttasks"><w:body/></w:document>`;
    expect(tokens(xml)).toEqual(["<w:document", "<w:body/", "</w:document"]);
  });
});

describe("xml-scan: encodings", () => {
  const xml = `<w:t xmlns:w="${W}">Café “quoted” 漢字</w:t>`;
  const textOf = (s: string) => {
    const sc = new XmlScanner(s);
    sc.next();
    return sc.textContent();
  };

  it("decodes UTF-8 with and without a BOM", () => {
    const utf8 = new TextEncoder().encode(xml);
    expect(textOf(decodeXmlBytes(utf8))).toBe("Café “quoted” 漢字");
    const bom = new Uint8Array([0xef, 0xbb, 0xbf, ...utf8]);
    expect(decodeXmlBytes(bom).charCodeAt(0)).toBe(0x3c);
  });

  it("sniffs UTF-16LE and UTF-16BE by BOM, and BOM-less UTF-16LE", () => {
    const le = new Uint8Array(xml.length * 2);
    const be = new Uint8Array(xml.length * 2);
    for (let i = 0; i < xml.length; i++) {
      const c = xml.charCodeAt(i);
      le[2 * i] = c & 0xff;
      le[2 * i + 1] = c >> 8;
      be[2 * i] = c >> 8;
      be[2 * i + 1] = c & 0xff;
    }
    expect(textOf(decodeXmlBytes(new Uint8Array([0xff, 0xfe, ...le])))).toBe("Café “quoted” 漢字");
    expect(textOf(decodeXmlBytes(new Uint8Array([0xfe, 0xff, ...be])))).toBe("Café “quoted” 漢字");
    expect(textOf(decodeXmlBytes(le))).toBe("Café “quoted” 漢字");
  });
});

describe("xml-scan: Markup Compatibility (OoxmlScanner)", () => {
  it("reads the first mc:Choice only and skips every mc:Fallback", () => {
    const xml =
      "<r><mc:AlternateContent>" +
      "<mc:Choice Requires=\"wps\"><a>one</a></mc:Choice>" +
      "<mc:Choice Requires=\"w14\"><a>two</a></mc:Choice>" +
      "<mc:Fallback><a>three</a></mc:Fallback>" +
      "</mc:AlternateContent><b/></r>";
    expect(tokens(xml, OoxmlScanner)).toEqual(["<r", "<a", "'one'", "</a", "<b/", "</r"]);
  });

  it("handles nested alternate content and resolves mc by URI", () => {
    const MC = "http://schemas.openxmlformats.org/markup-compatibility/2006";
    const xml =
      `<r xmlns:x="${MC}"><x:AlternateContent><x:Choice><o>` +
      "<x:AlternateContent><x:Choice><i>in</i></x:Choice><x:Fallback><i>dup</i></x:Fallback></x:AlternateContent>" +
      "</o></x:Choice><x:Fallback><o>dup</o></x:Fallback></x:AlternateContent></r>";
    expect(tokens(xml, OoxmlScanner)).toEqual(["<r", "<o", "<i", "'in'", "</i", "</o", "</r"]);
  });
});
