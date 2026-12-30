/**
 * What each review dimension means, read out of the rubric.
 *
 * A reviewer meets a dimension as a bare key ("grouping") beside four
 * buttons. The rubric already says what it means, in one of the two shapes
 * this repository's rubrics use:
 *
 *   1. **Grouping** — each PR sits in the right section.
 *   ## grouping
 *
 * so the page can say it where the choice is made, under the name the rubric
 * writes. A rubric in the reviewer's own language keeps the key in brackets:
 *
 *   1. **分类正确（grouping）** — 每项改动都放在该放的栏目里。
 *
 * A dimension the rubric does not name gets no entry: a wrong explanation is
 * worse than none.
 *
 * Pure, no node imports: the server and the preflight both call it.
 */

const HEADING = /^#{1,6}\s+(.+?)\s*#*\s*$/;
const ITEM = /^\s{0,3}(?:\d+[.)]|[-*])\s+\*\*(.+?)\*\*\s*(.*)$/;
const BULLET = /^\s*[-*]\s+(.*)$/;
const CJK_END = /[\u3000-\u9fff\uff00-\uffef]$/;
const CJK_START = /^[\u3000-\u9fff\uff00-\uffef]/;

/** "Flags ambiguity" and "flags-ambiguity" are one dimension. */
const keyOf = (name: string): string =>
  name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "");

/** "分类正确（grouping）" is the dimension `grouping`, shown as "分类正确". */
const BRACKETED = /^(.+?)\s*[(（]([^()（）]+)[)）]$/;

export interface DimensionGuide {
  /** What the page calls it. */
  name: string;
  text: string;
}

interface Section {
  key: string;
  name: string;
  kind: "heading" | "item";
  lines: string[];
}

/** A section's name and the dimension it is about: the bracketed key when that is a wanted one. */
function named(raw: string, wanted: ReadonlySet<string>): Pick<Section, "key" | "name"> {
  const bracketed = BRACKETED.exec(raw.trim());
  return bracketed && wanted.has(keyOf(bracketed[2]))
    ? { key: keyOf(bracketed[2]), name: bracketed[1] }
    : { key: keyOf(raw), name: raw.trim() };
}

/** The rubric cut at its headings and bold list items, in order. */
function sectionsOf(rubric: string, wanted: ReadonlySet<string>): Section[] {
  const out: Section[] = [];
  let open: Section | null = null;
  let afterBlank = false;
  for (const line of rubric.split(/\r?\n/)) {
    const heading = HEADING.exec(line);
    const item = ITEM.exec(line);
    // Inside a "## dimension" section, a bold item is that section's text
    // unless it names a dimension itself.
    const startsItem = item !== null && (open?.kind !== "heading" || wanted.has(named(item[1], wanted).key));
    if (heading) {
      open = { ...named(heading[1], wanted), kind: "heading", lines: [] };
      out.push(open);
    } else if (startsItem) {
      open = { ...named(item[1], wanted), kind: "item", lines: [item[2].replace(/^[—–:：-]\s*/, "")] };
      out.push(open);
    } else if (open?.kind === "item" && afterBlank && /^\S/.test(line)) {
      open = null; // a new paragraph after the list belongs to no item
    } else {
      open?.lines.push(line);
    }
    afterBlank = line.trim() === "";
  }
  return out;
}

/** Undo the file's hard wrapping: one line per paragraph or bullet. */
function unwrap(lines: readonly string[]): string {
  const out: string[] = [];
  let fresh = true;
  for (const raw of lines) {
    const text = raw.trim().replaceAll("**", "");
    const bullet = BULLET.exec(text);
    if (text === "") {
      fresh = true;
    } else if (bullet || fresh) {
      out.push(bullet ? `• ${bullet[1]}` : text);
      fresh = false;
    } else {
      const prev = out[out.length - 1];
      out[out.length - 1] = prev + (CJK_END.test(prev) && CJK_START.test(text) ? "" : " ") + text;
    }
  }
  return out.join("\n");
}

/** Dimension → its name and explanation in the rubric; dimensions it does not explain are left out. */
export function dimensionGuides(rubric: string, dimensions: readonly string[]): Record<string, DimensionGuide> {
  const sections = sectionsOf(rubric, new Set(dimensions.map(keyOf)));
  return Object.fromEntries(
    dimensions.flatMap((dim) => {
      const section = sections.find((s) => s.key === keyOf(dim));
      const text = unwrap(section?.lines ?? []);
      return section && text !== "" ? [[dim, { name: section.name, text }]] : [];
    }),
  );
}
