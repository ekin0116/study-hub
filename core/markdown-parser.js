/**
 * Standard Markdown (.md) Lesson Parser & Pre-Upload Validator
 * Compatible with Obsidian, Notion, and NotebookLM workflows.
 */

import { resolveTestType, buildTypeRegistry } from "./test-types.js";

export const DEFAULT_READING_ALIASES = Object.freeze([
  "full text",
  "full lesson",
  "full lesson text",
  "full story",
  "pagbasa"
]);

export const DEFAULT_READING_TAB_LABELS = Object.freeze({
  pagbasa: "Pagbasa",
  story: "Full Story",
  lesson: "Full Lesson",
  grammar: "Full Lesson",
  wika: "Full Lesson",
  math: "Full Lesson",
  default: "Full Text"
});

function buildReadingAliasSet(config) {
  const list = Array.isArray(config?.readingAliases) && config.readingAliases.length > 0
    ? config.readingAliases
    : DEFAULT_READING_ALIASES;
  return new Set(
    list.map((item) => String(item || "").trim().toLowerCase()).filter(Boolean)
  );
}

function resolveReadingTabLabel(contentKind, config) {
  const kind = String(contentKind || "").trim().toLowerCase();
  const map = {
    ...DEFAULT_READING_TAB_LABELS,
    ...(config?.readingTabLabels || {})
  };
  return map[kind] || map.default || "Full Text";
}

function parseYamlScalar(val) {
  const trimmed = String(val || "").trim();
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
  return trimmed.replace(/^["']|["']$/g, "");
}

function parseFrontmatter(mdText) {
  const text = String(mdText || "").normalize("NFC").replace(/\r\n/g, "\n");
  const match = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!match) {
    return { meta: {}, body: text };
  }
  const meta = {};
  for (const line of match[1].split("\n")) {
    const kv = line.match(/^([a-zA-Z0-9_-]+):\s*(.*)$/);
    if (kv) {
      meta[kv[1].trim()] = parseYamlScalar(kv[2]);
    }
  }
  return { meta, body: match[2] };
}

function parseMarkdownTable(lines) {
  const tableLines = lines.filter((l) => l.trim().startsWith("|"));
  if (tableLines.length < 2) return null;

  const splitRow = (line) =>
    line
      .trim()
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .split("|")
      .map((cell) => cell.trim());

  const headers = splitRow(tableLines[0]);
  const rows = [];
  for (let i = 1; i < tableLines.length; i += 1) {
    const raw = tableLines[i].trim();
    if (/^\|?[\s:-]+(\|[\s:-]+)+\|?$/.test(raw)) continue;
    rows.push(splitRow(raw));
  }
  return { headers, rows };
}

function extractStudyGuides(sections, aliasSet = buildReadingAliasSet()) {
  const guides = {
    summary: "",
    notes: [],
    affixTables: [],
    timelines: [],
    comparisonTables: [],
    mapClueTables: []
  };

  for (const sec of sections) {
    const titleLower = sec.heading.trim().toLowerCase();
    if (
      titleLower === "questions" ||
      titleLower === "quiz" ||
      titleLower === "items" ||
      titleLower === "问题" ||
      titleLower === "問題" ||
      aliasSet.has(titleLower)
    ) {
      continue;
    }

    const lines = sec.content.split("\n");
    const table = parseMarkdownTable(lines);
    const prose = lines
      .filter((l) => !l.trim().startsWith("|"))
      .join("\n")
      .trim();

    if (titleLower.includes("story") || titleLower.includes("summary") || titleLower.includes("buod")) {
      guides.summary = [guides.summary, prose].filter(Boolean).join("\n\n");
    } else if (titleLower.includes("affix") || titleLower.includes("panlapi")) {
      if (table) guides.affixTables.push({ title: sec.heading, ...table });
    } else if (titleLower.includes("timeline") || titleLower.includes("kronolohiya")) {
      if (table) guides.timelines.push({ title: sec.heading, ...table });
    } else if (titleLower.includes("comparison") || titleLower.includes("treaty") || titleLower.includes("law")) {
      if (table) guides.comparisonTables.push({ title: sec.heading, ...table });
    } else if (titleLower.includes("map")) {
      if (table) guides.mapClueTables.push({ title: sec.heading, ...table });
    } else {
      guides.notes.push({
        title: sec.heading,
        prose,
        table
      });
    }
  }

  return guides;
}

function normalizeDifficulty(raw) {
  const d = String(raw || "").trim().toLowerCase();
  if (d === "easy" || d === "1") return "easy";
  if (d === "average" || d === "medium" || d === "2") return "average";
  if (d === "difficult" || d === "hard" || d === "3") return "difficult";
  return "easy";
}

function parseSingleQuestionBlock(headingLine, blockText, fallbackIndex, customTypes) {
  const headerMatch = headingLine.match(/^###\s*(?:Q?\s*(\d+)[.:]?)?\s*(?:\[([^\]]+)\])?\s*(.*)$/i);
  const itemNumber = headerMatch && headerMatch[1] ? Number(headerMatch[1]) : fallbackIndex;
  let declaredType = headerMatch && headerMatch[2] ? headerMatch[2].trim() : "";
  const headerTail = headerMatch && headerMatch[3] ? headerMatch[3].trim() : "";

  const lines = blockText.split("\n");
  const promptLines = [];
  if (headerTail) promptLines.push(headerTail);

  const choices = [];
  const pairs = [];
  const rubric = [];
  let answer = "";
  let replacement = "";
  let targetWord = "";
  let pinyin = "";
  let note = "";
  let source = "";
  let difficulty = "easy";
  let tianZiGe = false;
  let sampleAnswer = "";
  let inPairsBlock = false;
  let inRubricBlock = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      inPairsBlock = false;
      inRubricBlock = false;
      continue;
    }

    const metaField = line.match(/^(?:-\s*)?\*\*([A-Za-z /-]+):\*\*\s*(.*)$/);
    if (metaField) {
      const key = metaField[1].trim().toLowerCase();
      const val = metaField[2].trim();
      inPairsBlock = false;
      inRubricBlock = false;

      if (key === "type") {
        declaredType = val;
      } else if (key === "answer" || key === "key") {
        answer = val;
      } else if (key === "replacement" || key === "correction") {
        replacement = val;
      } else if (key === "target" || key === "underlined" || key === "bolded") {
        targetWord = val;
      } else if (key === "pinyin") {
        pinyin = val;
      } else if (key === "note" || key === "explanation") {
        note = val;
      } else if (key === "source") {
        source = val;
      } else if (key === "difficulty") {
        difficulty = normalizeDifficulty(val);
      } else if (key === "sample answer" || key === "sample") {
        sampleAnswer = val;
      } else if (key === "tian zi ge" || key === "tianzige") {
        tianZiGe = val.toLowerCase() === "true" || val.toLowerCase() === "yes";
      } else if (key === "pairs" || key === "matching") {
        inPairsBlock = true;
        if (val) {
          for (const seg of val.split(";")) {
            const arrow = seg.split(/->|=>|::/);
            if (arrow.length === 2) {
              pairs.push({ left: arrow[0].trim(), right: arrow[1].trim() });
            }
          }
        }
      } else if (key === "rubric") {
        inRubricBlock = true;
        if (val) rubric.push(val);
      }
      continue;
    }

    if (inPairsBlock) {
      const pairMatch = line.match(/^(?:-\s*)?(.+?)\s*(?:->|=>|::|\|)\s*(.+)$/);
      if (pairMatch) {
        pairs.push({ left: pairMatch[1].trim(), right: pairMatch[2].trim() });
        continue;
      }
    }

    if (inRubricBlock) {
      const rubMatch = line.match(/^(?:-\s*(?:\[[ xX]\]\s*)?)?(.+)$/);
      if (rubMatch) {
        rubric.push(rubMatch[1].trim());
        continue;
      }
    }

    const choiceMatch = line.match(/^(?:-\s*)?([A-Za-z])[).]\s+(.+)$/);
    if (choiceMatch) {
      choices.push({
        label: choiceMatch[1].toUpperCase(),
        text: choiceMatch[2].trim()
      });
      continue;
    }

    promptLines.push(rawLine.trim());
  }

  // Extract inline ==target== or <u>target</u> or **target** if targetWord wasn't explicitly set
  let prompt = promptLines.join(" ").trim();
  if (!targetWord) {
    const inlineHighlight = prompt.match(/==([^=]+)==|<u>([^<]+)<\/u>|\*\*([^*]+)\*\*/);
    if (inlineHighlight) {
      targetWord = (inlineHighlight[1] || inlineHighlight[2] || inlineHighlight[3] || "").trim();
    }
  }

  const resolvedType = resolveTestType(declaredType || (choices.length > 0 ? "multiple-choice" : pairs.length > 0 ? "matching" : "identification"), customTypes);

  return {
    itemNumber,
    typeId: resolvedType.id,
    pattern: resolvedType.pattern,
    printLayout: resolvedType.printLayout,
    prompt,
    choices,
    pairs,
    answer,
    replacement,
    targetWord,
    pinyin,
    note,
    source,
    difficulty,
    tianZiGe,
    sampleAnswer: sampleAnswer || answer,
    rubric
  };
}

/**
 * Parses a standard Study Hub Markdown file into structured metadata, study guide tables, and quiz items.
 */
export function parseLessonMarkdown(mdText, customTypes = [], fallbackMeta = {}) {
  const { meta, body } = parseFrontmatter(mdText);

  const h1Match = body.match(/^#\s+(.+)$/m);
  const title = String(meta.title || fallbackMeta.title || (h1Match ? h1Match[1].trim() : "Untitled Lesson"));

  const lines = body.split("\n");
  const sections = [];
  let currentSection = null;

  for (const line of lines) {
    const h2 = line.match(/^##\s+(.+)$/);
    if (h2) {
      if (currentSection) sections.push(currentSection);
      currentSection = { heading: h2[1].trim(), lines: [] };
    } else if (currentSection) {
      currentSection.lines.push(line);
    }
  }
  if (currentSection) sections.push(currentSection);

  const finalizedSections = sections.map((s) => ({
    heading: s.heading,
    content: s.lines.join("\n").trim()
  }));

  const readingConfig = fallbackMeta.readingConfig || null;
  const aliasSet = buildReadingAliasSet(readingConfig);
  const studyGuides = extractStudyGuides(finalizedSections, aliasSet);

  const readingSections = finalizedSections.filter((s) =>
    aliasSet.has(s.heading.trim().toLowerCase())
  );
  const fullReadingText = readingSections
    .map((s) => s.content)
    .filter(Boolean)
    .join("\n\n")
    .trim();

  const questionSection = finalizedSections.find((s) => {
    const low = s.heading.trim().toLowerCase();
    return (
      low === "questions" ||
      low === "quiz" ||
      low === "items" ||
      low === "问题" ||
      low === "問題"
    );
  });

  const items = [];
  if (questionSection) {
    const qLines = questionSection.content.split("\n");
    let currentQHeading = "";
    let currentQLines = [];
    let seq = 1;

    for (const line of qLines) {
      if (/^###\s+/.test(line)) {
        if (currentQHeading) {
          items.push(
            parseSingleQuestionBlock(
              currentQHeading,
              currentQLines.join("\n"),
              seq,
              customTypes
            )
          );
          seq += 1;
        }
        currentQHeading = line;
        currentQLines = [];
      } else if (currentQHeading) {
        currentQLines.push(line);
      }
    }
    if (currentQHeading) {
      items.push(
        parseSingleQuestionBlock(
          currentQHeading,
          currentQLines.join("\n"),
          seq,
          customTypes
        )
      );
    }
  }

  const contentKind = String(meta.content_kind || fallbackMeta.contentKind || "")
    .trim()
    .toLowerCase();
  const readingTabLabel = resolveReadingTabLabel(contentKind, readingConfig);

  const lessonMeta = {
    lessonId: String(meta.id || fallbackMeta.lessonId || title.toLowerCase().replace(/[^a-z0-9]+/g, "-")),
    lessonTitle: title,
    level: String(meta.level || fallbackMeta.level || ""),
    levelId: String(meta.level_id || fallbackMeta.levelId || ""),
    subject: String(meta.subject || fallbackMeta.subject || ""),
    subjectId: String(meta.subject_id || fallbackMeta.subjectId || ""),
    book: String(meta.book || meta.module || fallbackMeta.book || ""),
    bookId: String(meta.book_id || fallbackMeta.bookId || ""),
    term: String(meta.term || fallbackMeta.term || ""),
    language: String(meta.language || fallbackMeta.language || "en"),
    contentKind,
    readingTabLabel,
    caseSensitive: Boolean(meta.case_sensitive),
    accentTolerance: meta.accent_tolerance !== undefined ? Boolean(meta.accent_tolerance) : true,
    defaultSource: String(meta.source || ""),
    tianZiGeDefault: Boolean(meta.tian_zi_ge)
  };

  return {
    meta: lessonMeta,
    studyGuides,
    fullReadingText,
    readingTabLabel,
    items: items.map((it) => ({
      ...it,
      source: it.source || lessonMeta.defaultSource,
      tianZiGe: it.tianZiGe || lessonMeta.tianZiGeDefault,
      lessonMeta
    }))
  };
}

/**
 * Pre-Upload Item & Answer-Key Validator for the Parent/Admin page.
 */
export function validateLessonMarkdown(mdText, customTypes = [], readingConfig = null) {
  const issues = [];
  const raw = String(mdText || "").trim();
  if (!raw) {
    return { valid: false, itemCount: 0, issues: ["Markdown content is empty."] };
  }

  const fmMatch = raw.replace(/\r\n/g, "\n").match(/^---\n([\s\S]*?)\n---/);
  let fixedMarkdown = raw;
  if (fmMatch) {
    const fmLines = fmMatch[1].split("\n");
    const fixedFmLines = fmLines.map((line, idx) => {
      const kv = line.match(/^([a-zA-Z0-9_-]+):\s*(.+)$/);
      if (!kv) return line;
      const key = kv[1].trim();
      const val = kv[2].trim();
      const isQuoted =
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"));
      if (!isQuoted && /:\s/.test(val)) {
        issues.push(
          `Frontmatter line ${idx + 1} (\`${key}:\`): Unquoted ": " in value — wrap in double quotes.`
        );
        const escaped = val.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
        return `${key}: "${escaped}"`;
      }
      return line;
    });
    if (fixedFmLines.join("\n") !== fmMatch[1]) {
      fixedMarkdown = raw
        .replace(/\r\n/g, "\n")
        .replace(/^---\n[\s\S]*?\n---/, `---\n${fixedFmLines.join("\n")}\n---`);
    }
  }

  const parsed = parseLessonMarkdown(fixedMarkdown, customTypes, { readingConfig });
  if (!parsed.meta.lessonTitle || parsed.meta.lessonTitle === "Untitled Lesson") {
    issues.push("Lesson title is missing (add `title:` in YAML frontmatter or a `# Heading`).");
  }

  if (parsed.items.length === 0) {
    issues.push("No quiz items found under a `## Questions` section with `### 1. [type]` headings.");
  }

  const registry = buildTypeRegistry(customTypes);
  const seenNumbers = new Set();

  for (const item of parsed.items) {
    const label = `Item #${item.itemNumber}`;
    if (seenNumbers.has(item.itemNumber)) {
      issues.push(`${label}: Duplicate item number.`);
    }
    seenNumbers.add(item.itemNumber);

    if (!item.prompt) {
      issues.push(`${label}: Question prompt text is empty.`);
    }

    const typeExists = registry.some((t) => t.id === item.typeId);
    if (!typeExists) {
      issues.push(`${label}: Unknown test type "${item.typeId}".`);
    }

    if (item.pattern === "single-choice") {
      if (item.choices.length < 2) {
        issues.push(`${label}: Multiple choice item requires at least 2 options (A, B, ...).`);
      }
      if (!item.answer) {
        issues.push(`${label}: Missing **Answer:** letter.`);
      } else {
        const cleanAns = item.answer.trim().toUpperCase();
        const hasOption = item.choices.some((c) => c.label === cleanAns);
        if (!hasOption) {
          issues.push(`${label}: Answer "${item.answer}" does not match any choice label.`);
        }
      }
    } else if (item.pattern === "binary-choice" || item.pattern === "binary-correction") {
      const low = item.answer.normalize("NFC").trim().toLowerCase();
      const trueTokens = new Set(["true", "t", "yes", "tama", "是", "对", "對"]);
      const falseTokens = new Set(["false", "f", "no", "mali", "非", "错", "錯"]);
      if (!trueTokens.has(low) && !falseTokens.has(low)) {
        issues.push(
          `${label}: ${item.pattern === "binary-correction" ? "Modified True or False" : "True or False"} answer must be True or False.`
        );
      }
      if (item.pattern === "binary-correction" && falseTokens.has(low) && !item.replacement) {
        issues.push(`${label}: Modified True or False item is False and requires **Replacement:**.`);
      }
    } else if (item.pattern === "pair-matching") {
      if (item.pairs.length < 2) {
        issues.push(`${label}: Matching item requires at least 2 pairs under **Pairs:**.`);
      }
    } else if (item.pattern === "open-ended") {
      if (!item.sampleAnswer && item.rubric.length === 0) {
        issues.push(`${label}: Open-ended item needs **Sample Answer:** or **Rubric:** criteria.`);
      }
    } else if (!item.answer) {
      issues.push(`${label}: Missing **Answer:** key.`);
    }
  }

  return {
    valid: issues.length === 0,
    itemCount: parsed.items.length,
    parsed,
    fixedMarkdown,
    issues
  };
}
