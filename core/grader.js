/**
 * Multilingual & Pattern-Aware Grading Engine
 * Supports:
 * - Case-insensitive default + per-lesson Case-Sensitive override
 * - Extra space & trailing punctuation stripping
 * - Slash-separated answer variants (including Simplified/Traditional Chinese)
 * - Numeric equivalence (1,000 == 1000, 2.5 == 2.50, .5 == 0.5)
 * - Filipino / AP optional accent & hyphen tolerance
 * - Chinese Pinyin tone-mark or tone-number input (v accepted for ü), IME space & full/half-width normalization
 * - Modified True or False standard (with replacement) & one-tap plain True or False mode
 */

const TONE_MAP = {
  ā: "a1", á: "a2", ǎ: "a3", à: "a4",
  ē: "e1", é: "e2", ě: "e3", è: "e4",
  ī: "i1", í: "i2", ǐ: "i3", ì: "i4",
  ō: "o1", ó: "o2", ǒ: "o3", ò: "o4",
  ū: "u1", ú: "u2", ǔ: "u3", ù: "u4",
  ǖ: "v1", ǘ: "v2", ǚ: "v3", ǜ: "v4",
  ü: "v"
};

function toHalfWidth(str) {
  return str.replace(/[\uFF01-\uFF5E]/g, (ch) =>
    String.fromCharCode(ch.charCodeAt(0) - 0xfee0)
  ).replace(/\u3000/g, " ");
}

function stripTrailingPunctuation(str) {
  return str.replace(/[.,;!?。，；！？、'"”’`~]+$/g, "").trim();
}

function stripFilipinoAccentsAndHyphens(str) {
  const noMarks = str.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  return noMarks.replace(/-/g, " ").replace(/\s+/g, " ").trim();
}

function normalizePinyinSyllable(syllable) {
  let s = toHalfWidth(syllable).toLowerCase().trim();
  s = s.replace(/ü/g, "v");
  let detectedTone = "";
  let out = "";
  for (const ch of s) {
    if (TONE_MAP[ch]) {
      const mapped = TONE_MAP[ch];
      out += mapped[0];
      if (mapped.length > 1) detectedTone = mapped[1];
    } else {
      out += ch;
    }
  }
  if (detectedTone && !/[1-5]$/.test(out)) {
    out += detectedTone;
  }
  return out;
}

function normalizeChineseOrPinyin(str) {
  const half = toHalfWidth(str).trim();
  const hasCjk = /[\u4e00-\u9fff]/.test(half);
  if (hasCjk) {
    // Remove IME insertion spaces around CJK characters
    return stripTrailingPunctuation(half.replace(/\s+/g, ""));
  }
  // Treat as Pinyin phrase
  const tokens = stripTrailingPunctuation(half)
    .split(/\s+/)
    .filter(Boolean)
    .map(normalizePinyinSyllable);
  return tokens.join("");
}

function tryNormalizeNumeric(str) {
  const clean = str.replace(/,/g, "").trim();
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(clean)) {
    return null;
  }
  const num = Number(clean);
  if (!Number.isFinite(num)) return null;
  return String(num);
}

export function normalizeSingleAnswer(raw, options = {}) {
  const {
    caseSensitive = false,
    accentTolerance = true,
    lessonLanguage = "en"
  } = options;

  let text = toHalfWidth(String(raw ?? "").normalize("NFC"));
  text = text.replace(/\s+/g, " ").trim();
  text = stripTrailingPunctuation(text);

  if (!caseSensitive) {
    text = text.toLowerCase();
  }

  const numericForm = tryNormalizeNumeric(text);
  if (numericForm !== null) {
    return numericForm;
  }

  if (lessonLanguage === "zh" || lessonLanguage === "zh-en") {
    const zhNorm = normalizeChineseOrPinyin(text);
    return caseSensitive ? zhNorm : zhNorm.toLowerCase();
  }

  if (
    accentTolerance &&
    (lessonLanguage === "fil" || lessonLanguage === "ap" || lessonLanguage === "en-fil")
  ) {
    text = stripFilipinoAccentsAndHyphens(text);
    if (!caseSensitive) text = text.toLowerCase();
  }

  return text;
}

function splitSlashVariants(answerKey) {
  return String(answerKey || "")
    .split("/")
    .map((v) => v.trim())
    .filter(Boolean);
}

function normalizeBinary(val) {
  const low = String(val || "").normalize("NFC").trim().toLowerCase();
  if (
    low === "true" ||
    low === "t" ||
    low === "yes" ||
    low === "tama" ||
    low === "是" ||
    low === "对" ||
    low === "對"
  ) {
    return "true";
  }
  if (
    low === "false" ||
    low === "f" ||
    low === "no" ||
    low === "mali" ||
    low === "非" ||
    low === "错" ||
    low === "錯"
  ) {
    return "false";
  }
  return "";
}

/**
 * Grades a single quiz item against a student response.
 * response shape depends on pattern:
 * - single-choice / binary-choice / short-typed / ordered-sequence: { value: string }
 * - binary-correction: { value: "true" | "false", replacement: string }
 * - pair-matching: { matches: Record<string, string> } (left text -> selected right text)
 * - open-ended: { value: string, parentVerdict?: "correct" | "missed" | "pending" }
 */
export function gradeQuizItem(item, response = {}, config = {}) {
  const options = {
    caseSensitive: config.caseSensitive ?? item.lessonMeta?.caseSensitive ?? false,
    accentTolerance: config.accentTolerance ?? item.lessonMeta?.accentTolerance ?? true,
    lessonLanguage: item.lessonMeta?.language || "en"
  };

  const runMtfAsPlainTf = Boolean(config.runMtfAsPlainTf);
  const pattern = item.pattern;

  if (pattern === "single-choice") {
    const studentVal = String(response.value || "").trim();
    const expectedKey = String(item.answer || "").trim();
    const ok =
      Boolean(studentVal) &&
      normalizeSingleAnswer(studentVal, { ...options, caseSensitive: options.caseSensitive }) ===
        normalizeSingleAnswer(expectedKey, { ...options, caseSensitive: options.caseSensitive });

    return {
      status: ok ? "correct" : "missed",
      studentDisplay: studentVal || "",
      correctDisplay: expectedKey,
      replacementDisplay: ""
    };
  }

  if (pattern === "binary-choice" || (pattern === "binary-correction" && runMtfAsPlainTf)) {
    const studentBin = normalizeBinary(response.value);
    const expectedBin = normalizeBinary(item.answer);
    const ok = Boolean(studentBin) && studentBin === expectedBin;
    return {
      status: ok ? "correct" : "missed",
      studentDisplay: studentBin ? (studentBin === "true" ? "True" : "False") : "",
      correctDisplay: expectedBin === "true" ? "True" : "False",
      replacementDisplay: ""
    };
  }

  if (pattern === "binary-correction") {
    const studentBin = normalizeBinary(response.value);
    const expectedBin = normalizeBinary(item.answer);
    const studentRep = String(response.replacement || "").trim();

    let ok = Boolean(studentBin) && studentBin === expectedBin;
    if (ok && expectedBin === "false") {
      const variants = splitSlashVariants(item.replacement);
      const normStudentRep = normalizeSingleAnswer(studentRep, options);
      ok =
        Boolean(normStudentRep) &&
        variants.some((v) => normalizeSingleAnswer(v, options) === normStudentRep);
    }

    const studentDisp = studentBin
      ? `${studentBin === "true" ? "True" : "False"}${
          studentBin === "false" && studentRep ? ` (${studentRep})` : ""
        }`
      : "";
    const correctDisp = `${expectedBin === "true" ? "True" : "False"}${
      expectedBin === "false" && item.replacement ? ` (${item.replacement})` : ""
    }`;

    return {
      status: ok ? "correct" : "missed",
      studentDisplay: studentDisp,
      correctDisplay: correctDisp,
      replacementDisplay: expectedBin === "false" ? item.replacement : ""
    };
  }

  if (pattern === "pair-matching") {
    const matches = response.matches && typeof response.matches === "object" ? response.matches : {};
    const pairs = Array.isArray(item.pairs) ? item.pairs : [];
    let matchedCount = 0;

    const studentPairsSummary = [];
    const correctPairsSummary = [];
    const pairResults = [];

    for (let i = 0; i < pairs.length; i += 1) {
      const pair = pairs[i];
      const chosen = String(matches[pair.left] || "").trim();
      const normChosen = normalizeSingleAnswer(chosen, options);
      const normTarget = normalizeSingleAnswer(pair.right, options);
      const rowOk = Boolean(normChosen) && normChosen === normTarget;
      if (rowOk) matchedCount += 1;
      pairResults.push({
        left: pair.left,
        selected: chosen,
        expected: pair.right,
        ok: rowOk
      });
      studentPairsSummary.push(`${i + 1}: ${chosen || "-"}`);
      correctPairsSummary.push(`${i + 1}: ${pair.right}`);
    }

    const allMatched = pairs.length > 0 && matchedCount === pairs.length;

    return {
      status: allMatched ? "correct" : "missed",
      studentDisplay: studentPairsSummary.join(" | "),
      correctDisplay: correctPairsSummary.join(" | "),
      replacementDisplay: "",
      pairResults,
      pairMatchedCount: matchedCount,
      pairTotalCount: pairs.length
    };
  }

  if (pattern === "ordered-sequence") {
    const studentVal = String(response.value || "").trim();
    const normStudent = studentVal
      .split(/[,>|;]+/)
      .map((s) => normalizeSingleAnswer(s, options))
      .filter(Boolean)
      .join(",");
    const normExpected = String(item.answer || "")
      .split(/[,>|;]+/)
      .map((s) => normalizeSingleAnswer(s, options))
      .filter(Boolean)
      .join(",");

    const ok = Boolean(normStudent) && normStudent === normExpected;
    return {
      status: ok ? "correct" : "missed",
      studentDisplay: studentVal,
      correctDisplay: item.answer,
      replacementDisplay: ""
    };
  }

  if (pattern === "open-ended") {
    const verdict = response.parentVerdict;
    const status = verdict === "correct" ? "correct" : verdict === "missed" ? "missed" : "pending";
    return {
      status,
      studentDisplay: String(response.value || "").trim(),
      correctDisplay: item.sampleAnswer || item.answer || "",
      replacementDisplay: ""
    };
  }

  // Default: short-typed (Identification / Fill in the Blanks / Custom short-typed)
  const studentVal = String(response.value || "").trim();
  const variants = splitSlashVariants(item.answer);
  const isWordBuilding = /组词|組詞|组\s*\d+\s*(?:到|-|~|至)\s*\d+\s*个词/.test(String(item.prompt || ""));

  if (isWordBuilding && variants.length >= 2) {
    const refSet = new Set(
      variants.map((v) => normalizeSingleAnswer(v, options)).filter(Boolean)
    );
    const studentTokens = studentVal
      .split(/[/／、，,;；\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const uniqueStudent = new Set();
    let hitCount = 0;
    for (const tok of studentTokens) {
      const normTok = normalizeSingleAnswer(tok, options);
      if (!normTok || uniqueStudent.has(normTok)) continue;
      uniqueStudent.add(normTok);
      if (refSet.has(normTok)) hitCount += 1;
    }
    const targetWords = Math.max(1, Number(config.wordBuildCount) || 2);
    const needed = Math.min(targetWords, refSet.size);
    const status = hitCount >= needed ? "correct" : "pending";
    return {
      status,
      studentDisplay: studentVal,
      correctDisplay: `${item.answer} (命中 ${hitCount}/${needed})`,
      replacementDisplay: "",
      pairMatchedCount: Math.min(hitCount, needed),
      pairTotalCount: needed
    };
  }

  const isRadicalGrouping = /偏旁|部首/.test(String(item.prompt || ""));
  if (isRadicalGrouping && variants.length >= 1) {
    const extractChars = (txt) => {
      const cleaned = toHalfWidth(String(txt || ""))
        .replace(/[/／、，,;；.\s]+/g, "")
        .trim();
      return Array.from(new Set(Array.from(cleaned)));
    };
    const studentSet = new Set(extractChars(studentVal));
    let bestRef = extractChars(variants[0]);
    let bestHits = 0;

    for (const v of variants) {
      const refChars = extractChars(v);
      let hits = 0;
      for (const ch of refChars) {
        if (studentSet.has(ch)) hits += 1;
      }
      if (hits > bestHits || (hits === bestHits && refChars.length < bestRef.length)) {
        bestHits = hits;
        bestRef = refChars;
      }
    }

    const total = bestRef.length;
    const missing = bestRef.filter((ch) => !studentSet.has(ch));
    const ok = total > 0 && bestHits === total && studentSet.size === total;
    const displayBase = variants[0] || item.answer;
    const detail = missing.length > 0 ? `（缺：${missing.join("、")}）` : "";

    return {
      status: ok ? "correct" : "missed",
      studentDisplay: studentVal,
      correctDisplay: `${displayBase}${detail}`,
      replacementDisplay: "",
      pairMatchedCount: bestHits,
      pairTotalCount: total
    };
  }

  const expectedSlots = String(item.answer || "")
    .split(/[;；]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (expectedSlots.length >= 2) {
    const studentSlots = toHalfWidth(studentVal)
      .split(/[/／;；、，,\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    let slotHits = 0;
    const slotDetail = [];

    for (let i = 0; i < expectedSlots.length; i += 1) {
      const slotVariants = splitSlashVariants(expectedSlots[i]);
      const chosen = studentSlots[i] || "";
      const normChosen = normalizeSingleAnswer(chosen, options);
      const slotOk =
        Boolean(normChosen) &&
        slotVariants.some((v) => normalizeSingleAnswer(v, options) === normChosen);
      if (slotOk) slotHits += 1;
      slotDetail.push(`${i + 1}: ${slotOk ? "✓" : "✗"} ${expectedSlots[i]}`);
    }

    const allSlotsOk = slotHits === expectedSlots.length;
    return {
      status: allSlotsOk ? "correct" : "missed",
      studentDisplay: studentVal,
      correctDisplay: slotDetail.join(" | "),
      replacementDisplay: "",
      pairMatchedCount: slotHits,
      pairTotalCount: expectedSlots.length
    };
  }

  const normStudent = normalizeSingleAnswer(studentVal, options);
  const ok =
    Boolean(normStudent) &&
    variants.some((v) => normalizeSingleAnswer(v, options) === normStudent);

  return {
    status: ok ? "correct" : "missed",
    studentDisplay: studentVal,
    correctDisplay: item.answer,
    replacementDisplay: ""
  };
}
