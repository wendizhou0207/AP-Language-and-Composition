/**
 * AP English Language & Composition — Instant AI AP Reader Grader
 * Single-File Cloudflare Worker (ES Module, zero npm dependencies)
 *
 * Paste directly into the Cloudflare Workers web editor and configure Secrets:
 *   - GEMINI_API_KEY   (Required) Google AI Studio API Key
 *   - ACCESS_PASSCODE  (Recommended) Shared student/teacher passcode
 *   - GEMINI_MODEL     (Optional) Defaults to "gemini-3.5-flash-lite"
 *   - KB_BASE_URL      (Optional) Defaults to GitHub Pages grader/kb URL
 */

const DEFAULT_MODEL = "gemini-3.5-flash-lite";
const FALLBACK_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-2.5-flash-lite",
  "gemini-2.5-flash",
];
const DEFAULT_KB_BASE =
  "https://wendizhou0207.github.io/AP-Language-and-Composition/grader/kb";
const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta";

const RUBRIC_MARKERS = {
  Q1: "Scoring Rubric for Question 1: Synthesis Essay",
  Q2: "Scoring Rubric for Question 2: Rhetorical Analysis",
  Q3: "Scoring Rubric for Question 3: Argument Essay",
};

const FALLBACK_RUBRIC_SUMMARY = {
  Q1: [
    "Official AP Lang Q1 Synthesis Rubric (6 pts):",
    "- Row A (Thesis, 0-1): 1 pt for a defensible position responding to the prompt (not merely restating prompt or listing pros/cons).",
    "- Row B (Evidence & Commentary, 0-4): 0 pts = <2 sources or restates thesis; 1 pt = >=2 sources with summary only; 2 pts = >=3 sources with simplistic/faulty line of reasoning; 3 pts = >=3 sources with specific evidence supporting all claims and commentary explaining some links; 4 pts = >=3 sources with specific evidence supporting all claims and consistent commentary linking all evidence to a line of reasoning.",
    "- Row C (Sophistication, 0-1): 1 pt for consistently exploring complexities/tensions among sources, situating the argument in a broader context, or writing in a consistently vivid and persuasive style.",
  ].join("\n"),
  Q2: [
    "Official AP Lang Q2 Rhetorical Analysis Rubric (6 pts):",
    "- Row A (Thesis, 0-1): 1 pt for a defensible thesis analyzing the writer's rhetorical choices.",
    "- Row B (Evidence & Commentary, 0-4): 0 pts = restates thesis or summarizes without analysis; 1 pt = mostly general evidence/summary; 2 pts = some specific evidence with simplistic/uneven commentary or faulty line of reasoning; 3 pts = specific evidence for all claims in a line of reasoning, explaining how some rhetorical choices contribute to argument/purpose/message; 4 pts = specific evidence for all claims and consistent explanation of how rhetorical choices advance the writer's argument/purpose/message.",
    "- Row C (Sophistication, 0-1): 1 pt for explaining the significance/relevance of the rhetorical choices within the rhetorical situation, explaining the purpose/function of complexities or tensions in the passage, or employing a consistently vivid and persuasive style.",
  ].join("\n"),
  Q3: [
    "Official AP Lang Q3 Argument Rubric (6 pts):",
    "- Row A (Thesis, 0-1): 1 pt for a defensible position responding to the prompt.",
    "- Row B (Evidence & Commentary, 0-4): 0 pts = restates thesis or off-topic; 1 pt = mostly generalities/summary; 2 pts = some specific relevant evidence with simplistic/repetitive commentary or faulty line of reasoning; 3 pts = specific evidence supporting all claims in a line of reasoning, explaining how some evidence supports the line of reasoning; 4 pts = specific evidence supporting all claims and consistent commentary explaining how all evidence supports a line of reasoning.",
    "- Row C (Sophistication, 0-1): 1 pt for crafting a nuanced argument exploring complexities/tensions, situating the argument in a broader context with implications/limitations, making effective rhetorical choices that strengthen the argument, or employing a consistently vivid and persuasive style.",
  ].join("\n"),
};

const FALLBACK_PLAYBOOK_SUMMARY = [
  "Core AP Lang Official Calibration Rules (2023-2025, 54 Official Samples):",
  "- Never deduct Row B 4 or Row C 1 solely for minor spelling slips if communication remains clear.",
  "- Cap Row B at <=3 if grammatical/mechanical errors interfere with clarity OR if even one key claim lacks commentary explicitly tying evidence back to the thesis.",
  "- Row C requires sustained exploration of tensions/complexities, meaningful broader context, or consistently vivid/persuasive prose—NOT a single concession sentence or advanced vocabulary list.",
].join("\n");

// ---------------------------------------------------------------------------
// CORS & HTTP Helpers
// ---------------------------------------------------------------------------

function isAllowedOrigin(origin, env) {
  if (!origin) return true;
  if (origin === "null") return true;
  if (origin === "https://wendizhou0207.github.io") return true;
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) return true;

  const extra = (env && env.ALLOWED_ORIGINS ? String(env.ALLOWED_ORIGINS) : "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (extra.includes(origin) || extra.includes("*")) return true;

  return false;
}

function buildCorsHeaders(request, env) {
  const origin = request.headers.get("Origin");
  const headers = {
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-Passcode",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };

  if (!origin) {
    headers["Access-Control-Allow-Origin"] = "*";
  } else if (isAllowedOrigin(origin, env)) {
    headers["Access-Control-Allow-Origin"] = origin;
  } else {
    headers["Access-Control-Allow-Origin"] = "https://wendizhou0207.github.io";
  }

  return headers;
}

function jsonResponse(data, status, request, env) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...buildCorsHeaders(request, env),
    },
  });
}

function constantTimeEqual(a, b) {
  const strA = String(a || "");
  const strB = String(b || "");
  if (strA.length !== strB.length) return false;
  let diff = 0;
  for (let i = 0; i < strA.length; i++) {
    diff |= strA.charCodeAt(i) ^ strB.charCodeAt(i);
  }
  return diff === 0;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ---------------------------------------------------------------------------
// Input Normalization Helpers
// ---------------------------------------------------------------------------

function normalizeExamId(rawId) {
  const val = String(rawId || "").trim();
  if (!val) return "mock_exam_01";
  const low = val
    .toLowerCase()
    .replace(/[-\s]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "");
  if (["mock_exam_01", "mock_1", "mock1", "full_mock_exam_1"].includes(low)) {
    return "mock_exam_01";
  }
  const mSet = low.match(/(202[3-5])[^a-z0-9]*set[^a-z0-9]*([12])/);
  if (mSet) return `${mSet[1]}_set${mSet[2]}`;
  if (low.includes("2018")) return "2018_practice_exam";
  if (low.includes("2020")) return "2020_practice_exam_2";
  const mYr = low.match(/\b(2019|2021|2022|2026)\b/);
  if (mYr) return mYr[1];
  return low || val;
}

function normalizeQuestion(rawQ) {
  const val = String(rawQ || "").trim().toUpperCase();
  if (val === "Q1" || val === "Q2" || val === "Q3") return val;
  return "";
}

function normalizeScope(rawScope) {
  const val = String(rawScope || "").trim();
  if (!val) return "Full Essay";
  const low = val.toLowerCase();
  if (
    low.includes("bp1") ||
    low.includes("intro") ||
    low.includes("partial") ||
    val.includes("首段")
  ) {
    return "Intro + BP1";
  }
  return "Full Essay";
}

function countWords(text) {
  const matches = String(text || "").match(/\b[\w'-]+\b/g);
  return matches ? matches.length : 0;
}

function countParagraphs(text) {
  return String(text || "")
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean).length;
}

function formatPromptContext(rawContext) {
  if (!rawContext) return "(No prompt context supplied by client.)";
  let text = "";
  if (typeof rawContext === "string") {
    text = rawContext.trim();
  } else if (typeof rawContext === "object") {
    try {
      text = JSON.stringify(rawContext, null, 2);
    } catch {
      text = String(rawContext);
    }
  } else {
    text = String(rawContext).trim();
  }
  const MAX_LEN = 24000;
  if (text.length > MAX_LEN) {
    return (
      text.slice(0, MAX_LEN) +
      "\n\n[Prompt context truncated at 24,000 characters for token efficiency.]"
    );
  }
  return text || "(No prompt context supplied by client.)";
}

// ---------------------------------------------------------------------------
// Knowledge Base Fetching & Anchor Selection
// ---------------------------------------------------------------------------

function extractRubricSection(fullText, question) {
  if (!fullText) return FALLBACK_RUBRIC_SUMMARY[question] || "";
  const startMarker = RUBRIC_MARKERS[question];
  if (!startMarker) return fullText;
  const startIdx = fullText.indexOf(startMarker);
  if (startIdx === -1) return fullText;

  const nextPositions = Object.entries(RUBRIC_MARKERS)
    .filter(([qk]) => qk !== question)
    .map(([, marker]) => fullText.indexOf(marker))
    .filter((pos) => pos > startIdx);

  const endIdx = nextPositions.length ? Math.min(...nextPositions) : fullText.length;
  return fullText.slice(startIdx, endIdx).trim();
}

function selectOfficialAnchors(indexData, examId, question) {
  const allSamples = Array.isArray(indexData && indexData.samples)
    ? indexData.samples
    : [];
  const sameQ = allSamples.filter(
    (s) => String(s && s.question ? s.question : "").toUpperCase() === question
  );
  if (!sameQ.length) {
    return { anchors: [], mode: "fallback (no index samples available)" };
  }

  const selected = [];
  const seenIds = new Set();
  let mode = "cross-year same-type anchors";

  // Same-prompt match for 2023-2025 Set 1 / Set 2
  const m = String(examId || "").match(/^(202[3-5])_(set[12])$/);
  if (m) {
    const yr = Number(m[1]);
    const st = m[2];
    const exact = sameQ
      .filter((s) => Number(s.year) === yr && String(s.set) === st)
      .sort((a, b) => {
        const diff = Number(b.total || 0) - Number(a.total || 0);
        return diff !== 0 ? diff : String(a.id || "").localeCompare(String(b.id || ""));
      });
    if (exact.length) {
      mode = `same-prompt (${examId} ${question}) + cross-year boundary anchors`;
      for (const s of exact) {
        selected.push(s);
        seenIds.add(s.id);
      }
    }
  }

  // Ensure score-tier boundary coverage (newest years first)
  const targetTiers = ["1-4-1", "1-4-0", "1-3-1", "1-3-0", "1-2-0", "1-1-0"];
  const coveredTiers = new Set(selected.map((s) => s.score_str));
  const sortedPool = [...sameQ].sort((a, b) => {
    const yrDiff = Number(b.year || 0) - Number(a.year || 0);
    if (yrDiff !== 0) return yrDiff;
    const extA = a.essay_text_extracted ? 0 : 1;
    const extB = b.essay_text_extracted ? 0 : 1;
    if (extA !== extB) return extA - extB;
    return String(a.id || "").localeCompare(String(b.id || ""));
  });

  for (const tier of targetTiers) {
    if (coveredTiers.has(tier)) continue;
    const cand = sortedPool.find(
      (s) => !seenIds.has(s.id) && s.score_str === tier
    );
    if (cand) {
      selected.push(cand);
      seenIds.add(cand.id);
      coveredTiers.add(tier);
    }
  }

  return { anchors: selected.slice(0, 6), mode };
}

function formatAnchorsForPrompt(anchors) {
  if (!anchors.length) {
    return "(Official sample index unavailable; calibrate strictly against the College Board 6-point rubric.)";
  }
  return anchors
    .map((a) => {
      const aComm = String(a.commentary_A || "").trim();
      const bComm = String(a.commentary_B || "").trim();
      const cComm = String(a.commentary_C || "").trim();
      return [
        `- **${a.id}** | Score: \`${a.score_str}\` (${a.total}/6) | Words: ${a.word_count ?? "N/A"} | Topic: ${a.prompt_topic || ""}`,
        `  - Row A: ${aComm}`,
        `  - Row B: ${bComm}`,
        `  - Row C: ${cComm}`,
      ].join("\n");
    })
    .join("\n\n");
}

async function fetchKbAsset(url, parseAsJson = false) {
  const res = await fetch(url, { cf: { cacheTtl: 3600 } });
  if (!res.ok) {
    throw new Error(`KB fetch failed (${res.status}) for ${url}`);
  }
  return parseAsJson ? res.json() : res.text();
}

async function loadKnowledgeBase(env, examId, question) {
  const kbBase = String(env.KB_BASE_URL || DEFAULT_KB_BASE).replace(/\/+$/, "");

  const [rubricRes, playbookRes, indexRes] = await Promise.allSettled([
    fetchKbAsset(`${kbBase}/official_rubrics_Q1_Q2_Q3.txt`, false),
    fetchKbAsset(`${kbBase}/official_sample_calibration_playbook.md`, false),
    fetchKbAsset(`${kbBase}/sample_calibration_index.json`, true),
  ]);

  const rubricText =
    rubricRes.status === "fulfilled" && rubricRes.value
      ? extractRubricSection(rubricRes.value, question)
      : FALLBACK_RUBRIC_SUMMARY[question] || FALLBACK_RUBRIC_SUMMARY.Q1;

  const playbookText =
    playbookRes.status === "fulfilled" && playbookRes.value
      ? playbookRes.value
      : FALLBACK_PLAYBOOK_SUMMARY;

  let anchors = [];
  let anchorMode = "rubric-only fallback";
  if (indexRes.status === "fulfilled" && indexRes.value) {
    const picked = selectOfficialAnchors(indexRes.value, examId, question);
    anchors = picked.anchors;
    anchorMode = picked.mode;
  }

  return { rubricText, playbookText, anchors, anchorMode };
}

// ---------------------------------------------------------------------------
// AP Reader Prompt Builder
// ---------------------------------------------------------------------------

function buildGradingPrompts({
  examId,
  examTitle,
  question,
  scope,
  selfScore,
  essay,
  wordCount,
  paragraphCount,
  promptContext,
  rubricText,
  playbookText,
  anchors,
  anchorMode,
}) {
  const isPartial = scope === "Intro + BP1";
  const partialRule = isPartial
    ? `
CRITICAL PARTIAL-ESSAY SCOPE RULE (scope = "Intro + BP1"):
- The student intentionally submitted ONLY an Introduction + Body Paragraph 1 (partial-essay drill).
- Evaluate Row A (0-1) normally on the thesis presented.
- Evaluate Row B (0-4) and Row C (0-1) as a **Trajectory Score (Intro + BP1)**: judge the quality of evidence integration, analytical commentary, line of reasoning, and sophistication demonstrated SO FAR without penalizing missing BP2/BP3/Conclusion (and for Q1, do NOT automatically cap Row B at 0-1 solely because only 1-2 sources appear in BP1).
- Explicitly state in \`ap_band\` (e.g., "Trajectory 4/6 · AP 4 Track (Intro + BP1)") and \`summary_zh\` that this is a **首段+BP1 轨迹估分**, and specify what BP2/BP3 must sustain to lock in that score on a full timed essay.`
    : `
FULL ESSAY SCOPE RULE (scope = "Full Essay"):
- Apply the official College Board 6-point rubric strictly with zero score inflation.
- For Q1 Synthesis, strictly enforce official source-count caps (0-1 sources -> Row B 0; 2 sources -> Row B max 1; >=3 sources required for Row B 2-4).`;

  const systemInstruction = `You are a veteran Chief AP English Language & Composition Reader and bilingual (English + 中文) AP Writing Coach.
Your job is to grade a student's FRQ response with strict College Board calibration, quoting the student's essay verbatim and anchoring every boundary decision to the provided Official College Board Student Samples.

MANDATORY 3-PASS CALIBRATION PROTOCOL:
- Pass 1 (Rubric Audit): Score Row A (0-1), Row B (0-4), Row C (0-1) strictly against the Official College Board Scoring Rubric.
- Pass 2 (Official Sample Anchoring): Compare the student's response against the provided Official Student Samples. Cite exact official sample IDs and scores (e.g., "2025_set1_Q1_1A [1-4-1]", "2024_set2_Q1_1C [1-2-0]") to justify why the student sits at or between those anchors.
- Pass 3 (Boundary & Integrity Check):
  - Never deduct Row B 4 or Row C 1 solely for minor spelling slips if communication remains clear (per official anchors 2024_set2_Q1_1A and 2023_set1_Q2_2A).
  - Cap Row B at <=3 if errors interfere with clarity OR if even one key claim lacks commentary tying evidence back to the thesis.
  - NEVER rewrite the student's full essay. Provide AT MOST 3 surgical sentence-level rewrites that preserve the student's exact idea while elevating precision, reasoning, or rhetorical analysis.
  - Quote the student's essay verbatim in row_reasoning, paragraph_feedback, mechanics_table, and rewrites.
  - Provide crisp, high-value bilingual guidance (English + 中文要点).
${partialRule}

OUTPUT FORMAT:
Return ONLY a single valid JSON object (no markdown fences, no prose outside JSON) matching this EXACT schema:
{
  "passes": [
    {"A": 0 or 1, "B": 0 to 4, "C": 0 or 1},
    {"A": 0 or 1, "B": 0 to 4, "C": 0 or 1},
    {"A": 0 or 1, "B": 0 to 4, "C": 0 or 1}
  ],
  "final": {"A": 0 or 1, "B": 0 to 4, "C": 0 or 1, "total": 0 to 6},
  "ap_band": "e.g. '4/6 · Solid AP 4 Track' or 'Trajectory 4/6 · AP 4 Track (Intro + BP1)'",
  "summary_zh": "2-3句精准中文核心诊断，直指得分点、失分瓶颈与提分方向（若为 Intro + BP1 请注明轨迹估分及后续段落要求）。",
  "row_reasoning": {
    "A": {
      "score": 0 or 1,
      "quote": "verbatim thesis quote from student essay (or 'None found')",
      "rule": "short official College Board Row A rule applied",
      "explanation_en": "Strict AP Reader justification in English.",
      "explanation_zh": "精准中文评语要点。"
    },
    "B": {
      "score": 0 to 4,
      "quote": "verbatim quote(s) from student essay illustrating evidence/commentary strength or gap",
      "rule": "short official College Board Row B rule applied (including source count / line of reasoning check)",
      "explanation_en": "Strict AP Reader justification in English.",
      "explanation_zh": "精准中文评语要点。"
    },
    "C": {
      "score": 0 or 1,
      "quote": "verbatim quote showing attempted or earned sophistication (or 'None found')",
      "rule": "short official College Board Row C pathway evaluated (Tension/Complexity | Broader Context | Vivid/Persuasive Style | Not Earned)",
      "explanation_en": "Strict AP Reader justification in English.",
      "explanation_zh": "精准中文评语要点。"
    }
  },
  "paragraph_feedback": [
    {
      "paragraph": "Intro / BP1 / BP2 / Conclusion",
      "strengths": "What works in this paragraph (with short verbatim quote).",
      "improvements": "Specific analytical or structural gap + actionable 中文建议."
    }
  ],
  "mechanics_table": [
    {
      "original": "verbatim excerpt containing grammar/syntax/diction/citation/spelling issue",
      "correction": "clean corrected phrase",
      "rule": "issue type + AP impact (e.g. 'Syntax — Moderate: obscures reasoning' or 'Spelling — Minor: does not block Row B 4')"
    }
  ],
  "rewrites": [
    {
      "label": "e.g. 'Thesis Precision' or 'BP1 Commentary Link' (MAX 3 ITEMS TOTAL)",
      "original": "verbatim sentence from student essay",
      "improved": "upgraded sentence preserving the student's exact idea",
      "why_zh": "中文解析：为什么这样改更能打通推理链条或贴合官方高分标准。"
    }
  ],
  "top_fixes": [
    {
      "title": "High-ROI fix title (MAX 3 ITEMS)",
      "impact": "e.g. 'Row B 2 → 3 (+1 pt)'",
      "detail_en": "Actionable English instruction.",
      "detail_zh": "中文执行要点。"
    }
  ],
  "gap_vs_official_sample": {
    "anchors": ["exact anchor IDs with scores, e.g. '2025_set1_Q1_1C [1-2-0]'"],
    "comparison_en": "Concrete comparison citing exact official sample IDs and what separates the student from the next score tier.",
    "comparison_zh": "中文要点：对比官方范文锚点，说明迈向下一档的关键差距。"
  },
  "next_practice_focus": {
    "en": "Specific next drill (e.g., 15-min Q1 BP1 source-tension drill or Q2 3-sentence rhetorical effect chain).",
    "zh": "下次练习建议（具体可执行，含时长与目标）。"
  }
}`;

  const userPrompt = `=== SUBMISSION METADATA ===
- Exam ID: ${examId} (${examTitle || examId})
- Question: ${question}
- Grading Scope: ${scope}
- Student Self-Score: ${selfScore || "N/A"}
- Word Count: ${wordCount} words across ${paragraphCount} paragraph(s)

=== OFFICIAL PROMPT & MATERIALS ===
${promptContext}

=== OFFICIAL COLLEGE BOARD RUBRIC (${question}) ===
${rubricText}

=== OFFICIAL SAMPLE CALIBRATION PLAYBOOK ===
${playbookText}

=== OFFICIAL COLLEGE BOARD ANCHOR SAMPLES (${anchorMode}) ===
${formatAnchorsForPrompt(anchors)}

=== STUDENT ESSAY (VERBATIM) ===
${essay}

Grade this student essay strictly following the 3-pass calibration protocol and return ONLY the valid JSON object.`;

  return { systemInstruction, userPrompt };
}

// ---------------------------------------------------------------------------
// Gemini REST API Client (404 Model Fallback + Discovery + 429/503 Retry)
// ---------------------------------------------------------------------------

function parseJsonResponse(rawText) {
  let txt = String(rawText || "").trim();
  if (txt.startsWith("```")) {
    txt = txt.replace(/^```(?:json)?\s*\n?/i, "").replace(/\n?```\s*$/, "").trim();
  }
  try {
    return JSON.parse(txt);
  } catch (err) {
    const start = txt.indexOf("{");
    const end = txt.lastIndexOf("}");
    if (start !== -1 && end !== -1 && end > start) {
      return JSON.parse(txt.slice(start, end + 1));
    }
    throw err;
  }
}

async function discoverAvailableGeminiModels(apiKey) {
  try {
    const url = `${GEMINI_API_BASE}/models?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url);
    if (!res.ok) return [];
    const data = await res.json();
    const models = Array.isArray(data && data.models) ? data.models : [];
    const discovered = [];
    for (const m of models) {
      let name = String(m && m.name ? m.name : "");
      if (name.startsWith("models/")) name = name.slice("models/".length);
      const methods = Array.isArray(m && m.supportedGenerationMethods)
        ? m.supportedGenerationMethods
        : [];
      if (
        name.toLowerCase().includes("gemini") &&
        (!methods.length || methods.includes("generateContent"))
      ) {
        discovered.push(name);
      }
    }
    discovered.sort((a, b) => {
      const aFlash = a.toLowerCase().includes("flash") ? 0 : 1;
      const bFlash = b.toLowerCase().includes("flash") ? 0 : 1;
      if (aFlash !== bFlash) return aFlash - bFlash;
      return a.localeCompare(b);
    });
    return discovered;
  } catch {
    return [];
  }
}

async function callGeminiWithFallback({
  apiKey,
  defaultModel,
  systemInstruction,
  userPrompt,
}) {
  const candidates = [];
  for (const m of [defaultModel, ...FALLBACK_MODELS]) {
    const clean = String(m || "").trim();
    if (clean && !candidates.includes(clean)) {
      candidates.push(clean);
    }
  }

  const tried = new Set();
  const retryDelaysMs = [1200, 2600];
  let discoveredLoaded = false;
  let lastError = null;
  let idx = 0;

  while (idx < candidates.length) {
    const model = candidates[idx++];
    if (tried.has(model)) continue;
    tried.add(model);

    for (let attempt = 0; attempt <= retryDelaysMs.length; attempt++) {
      const url = `${GEMINI_API_BASE}/models/${encodeURIComponent(
        model
      )}:generateContent?key=${encodeURIComponent(apiKey)}`;

      let res;
      let bodyText = "";
      try {
        res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemInstruction }] },
            contents: [{ role: "user", parts: [{ text: userPrompt }] }],
            generationConfig: {
              responseMimeType: "application/json",
              temperature: 0.2,
            },
          }),
        });
        bodyText = await res.text();
      } catch (netErr) {
        lastError = new Error(`Network error calling Gemini (${model}): ${netErr.message}`);
        if (attempt < retryDelaysMs.length) {
          await sleep(retryDelaysMs[attempt]);
          continue;
        }
        break;
      }

      if (res.ok) {
        let parsedEnvelope;
        try {
          parsedEnvelope = JSON.parse(bodyText);
        } catch (e) {
          lastError = new Error(`Invalid Gemini JSON envelope (${model}): ${e.message}`);
          break;
        }
        const rawText =
          parsedEnvelope &&
          parsedEnvelope.candidates &&
          parsedEnvelope.candidates[0] &&
          parsedEnvelope.candidates[0].content &&
          Array.isArray(parsedEnvelope.candidates[0].content.parts)
            ? parsedEnvelope.candidates[0].content.parts
                .map((p) => (p && typeof p.text === "string" ? p.text : ""))
                .join("")
            : "";

        if (!rawText.trim()) {
          lastError = new Error(`Gemini (${model}) returned an empty response.`);
          if (attempt < retryDelaysMs.length) {
            await sleep(retryDelaysMs[attempt]);
            continue;
          }
          break;
        }

        try {
          const reportRaw = parseJsonResponse(rawText);
          return { reportRaw, modelUsed: model };
        } catch (parseErr) {
          lastError = new Error(`Gemini (${model}) returned malformed JSON: ${parseErr.message}`);
          if (attempt < retryDelaysMs.length) {
            await sleep(retryDelaysMs[attempt]);
            continue;
          }
          break;
        }
      }

      // Handle 404 / model not found -> fallback to next model + dynamic discovery
      if (
        res.status === 404 ||
        /not found|is not supported for generateContent/i.test(bodyText)
      ) {
        lastError = new Error(`Model ${model} unavailable (HTTP ${res.status}).`);
        if (!discoveredLoaded) {
          discoveredLoaded = true;
          const discovered = await discoverAvailableGeminiModels(apiKey);
          for (const d of discovered) {
            if (!candidates.includes(d)) candidates.push(d);
          }
        }
        break; // Immediately move to next candidate model
      }

      // Handle 429 / 503 / transient 5xx -> retry with short backoff
      if ([429, 500, 502, 503, 504].includes(res.status)) {
        lastError = new Error(`Gemini (${model}) temporarily unavailable (HTTP ${res.status}).`);
        if (attempt < retryDelaysMs.length) {
          await sleep(retryDelaysMs[attempt]);
          continue;
        }
        // After retries exhausted on this model, try next fallback model if any
        break;
      }

      // Non-retryable client/auth error (e.g. 400, 401, 403)
      let apiMsg = `HTTP ${res.status}`;
      try {
        const errObj = JSON.parse(bodyText);
        if (errObj && errObj.error && errObj.error.message) {
          apiMsg = `${apiMsg}: ${errObj.error.message}`;
        }
      } catch {
        // ignore
      }
      throw new Error(`Gemini API error (${model}): ${apiMsg}`);
    }
  }

  throw lastError || new Error("All Gemini models failed to produce a grading report.");
}

// ---------------------------------------------------------------------------
// Response Schema Normalization
// ---------------------------------------------------------------------------

function clampInt(val, min, max, fallback = 0) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function defaultApBand(total, scope) {
  const bandMap = {
    6: "6/6 · Strong AP 5 Track",
    5: "5/6 · AP 5 Track",
    4: "4/6 · Solid AP 4 Track",
    3: "3/6 · AP 3–4 Borderline",
    2: "2/6 · Developing (AP 2–3)",
    1: "1/6 · Emerging",
    0: "0/6 · Incomplete / Off-Prompt",
  };
  const base = bandMap[total] || `${total}/6`;
  return scope === "Intro + BP1" ? `Trajectory ${base} (Intro + BP1)` : base;
}

function normalizeReport(raw, scope, anchorsUsed) {
  const r = raw && typeof raw === "object" ? raw : {};
  const finalRaw = r.final && typeof r.final === "object" ? r.final : {};
  const rrRaw = r.row_reasoning && typeof r.row_reasoning === "object" ? r.row_reasoning : {};

  const finalA = clampInt(
    finalRaw.A ?? (rrRaw.A && rrRaw.A.score),
    0,
    1,
    0
  );
  const finalB = clampInt(
    finalRaw.B ?? (rrRaw.B && rrRaw.B.score),
    0,
    4,
    0
  );
  const finalC = clampInt(
    finalRaw.C ?? (rrRaw.C && rrRaw.C.score),
    0,
    1,
    0
  );
  const total = finalA + finalB + finalC;

  const passesInput = Array.isArray(r.passes) ? r.passes : [];
  const passes = [0, 1, 2].map((i) => {
    const p = passesInput[i] && typeof passesInput[i] === "object" ? passesInput[i] : null;
    return {
      A: clampInt(p ? p.A : finalA, 0, 1, finalA),
      B: clampInt(p ? p.B : finalB, 0, 4, finalB),
      C: clampInt(p ? p.C : finalC, 0, 1, finalC),
    };
  });

  const normRow = (key, scoreVal, defaultRule) => {
    const item = rrRaw[key] && typeof rrRaw[key] === "object" ? rrRaw[key] : {};
    return {
      score: scoreVal,
      quote: String(item.quote || "None found"),
      rule: String(item.rule || defaultRule),
      explanation_en: String(item.explanation_en || ""),
      explanation_zh: String(item.explanation_zh || ""),
    };
  };

  const paragraphFeedback = (Array.isArray(r.paragraph_feedback) ? r.paragraph_feedback : [])
    .filter((p) => p && typeof p === "object")
    .map((p) => ({
      paragraph: String(p.paragraph || "Paragraph"),
      strengths: String(p.strengths || ""),
      improvements: String(p.improvements || ""),
    }));

  const mechanicsTable = (Array.isArray(r.mechanics_table) ? r.mechanics_table : [])
    .filter((m) => m && typeof m === "object")
    .map((m) => ({
      original: String(m.original || ""),
      correction: String(m.correction || ""),
      rule: String(m.rule || ""),
    }));

  const rewrites = (Array.isArray(r.rewrites) ? r.rewrites : [])
    .filter((rw) => rw && typeof rw === "object")
    .slice(0, 3)
    .map((rw, idx) => ({
      label: String(rw.label || `Sentence Upgrade ${idx + 1}`),
      original: String(rw.original || ""),
      improved: String(rw.improved || ""),
      why_zh: String(rw.why_zh || ""),
    }));

  const topFixes = (Array.isArray(r.top_fixes) ? r.top_fixes : [])
    .filter((f) => f && typeof f === "object")
    .slice(0, 3)
    .map((f, idx) => ({
      title: String(f.title || `Priority Fix ${idx + 1}`),
      impact: String(f.impact || ""),
      detail_en: String(f.detail_en || ""),
      detail_zh: String(f.detail_zh || ""),
    }));

  const gapRaw =
    r.gap_vs_official_sample && typeof r.gap_vs_official_sample === "object"
      ? r.gap_vs_official_sample
      : {};
  const gapAnchors = Array.isArray(gapRaw.anchors) && gapRaw.anchors.length
    ? gapRaw.anchors.map((x) => String(x))
    : anchorsUsed;

  const nextRaw =
    r.next_practice_focus && typeof r.next_practice_focus === "object"
      ? r.next_practice_focus
      : {};

  return {
    passes,
    final: { A: finalA, B: finalB, C: finalC, total },
    ap_band: String(r.ap_band || defaultApBand(total, scope)),
    summary_zh: String(r.summary_zh || ""),
    row_reasoning: {
      A: normRow("A", finalA, "Row A: Defensible Thesis (0-1)"),
      B: normRow("B", finalB, "Row B: Evidence & Commentary (0-4)"),
      C: normRow("C", finalC, "Row C: Sophistication (0-1)"),
    },
    paragraph_feedback: paragraphFeedback,
    mechanics_table: mechanicsTable,
    rewrites,
    top_fixes: topFixes,
    gap_vs_official_sample: {
      anchors: gapAnchors,
      comparison_en: String(gapRaw.comparison_en || ""),
      comparison_zh: String(gapRaw.comparison_zh || ""),
    },
    next_practice_focus: {
      en: String(nextRaw.en || ""),
      zh: String(nextRaw.zh || ""),
    },
  };
}

// ---------------------------------------------------------------------------
// Main Cloudflare Worker Export
// ---------------------------------------------------------------------------

export default {
  async fetch(request, env = {}, ctx) {
    const method = request.method.toUpperCase();
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    // 1. CORS Preflight
    if (method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: buildCorsHeaders(request, env),
      });
    }

    // 2. Health Check: GET /health or GET /
    if (method === "GET" && (path === "/" || path === "/health")) {
      return jsonResponse(
        {
          ok: true,
          service: "ap-lang-ai-grader",
          default_model: (env.GEMINI_MODEL && String(env.GEMINI_MODEL).trim()) || DEFAULT_MODEL,
          passcode_required: Boolean(env.ACCESS_PASSCODE && String(env.ACCESS_PASSCODE).trim()),
          has_api_key: Boolean(env.GEMINI_API_KEY && String(env.GEMINI_API_KEY).trim()),
        },
        200,
        request,
        env
      );
    }

    // 3. Grade Essay: POST /grade or POST /
    if (method === "POST" && (path === "/" || path === "/grade")) {
      // 3a. Passcode check
      const requiredPasscode =
        env.ACCESS_PASSCODE && String(env.ACCESS_PASSCODE).trim()
          ? String(env.ACCESS_PASSCODE).trim()
          : "";
      if (requiredPasscode) {
        const providedPasscode = (request.headers.get("X-Passcode") || "").trim();
        if (!providedPasscode || !constantTimeEqual(providedPasscode, requiredPasscode)) {
          return jsonResponse(
            {
              ok: false,
              error_code: "UNAUTHORIZED",
              error:
                "Invalid or missing access passcode. / 访问口令错误或未填写，请在设置中输入正确的 ACCESS_PASSCODE。",
            },
            401,
            request,
            env
          );
        }
      }

      // 3b. API key check
      const apiKey =
        env.GEMINI_API_KEY && String(env.GEMINI_API_KEY).trim()
          ? String(env.GEMINI_API_KEY).trim()
          : "";
      if (!apiKey) {
        return jsonResponse(
          {
            ok: false,
            error_code: "MISSING_API_KEY",
            error:
              "Worker is missing GEMINI_API_KEY secret. / 后端尚未配置 GEMINI_API_KEY 密钥，请按 SETUP_GUIDE_CN.md 在 Cloudflare Worker Settings → Variables and Secrets 中添加。",
          },
          500,
          request,
          env
        );
      }

      // 3c. Parse and validate JSON body
      let payload;
      try {
        payload = await request.json();
      } catch {
        return jsonResponse(
          {
            ok: false,
            error_code: "INVALID_JSON",
            error: "Request body must be valid JSON. / 请求体不是有效的 JSON 格式。",
          },
          400,
          request,
          env
        );
      }

      if (!payload || typeof payload !== "object") {
        return jsonResponse(
          {
            ok: false,
            error_code: "INVALID_BODY",
            error: "Request body must be a JSON object. / 请求体必须为 JSON 对象。",
          },
          400,
          request,
          env
        );
      }

      const question = normalizeQuestion(payload.question);
      if (!question) {
        return jsonResponse(
          {
            ok: false,
            error_code: "INVALID_QUESTION",
            error:
              "Field 'question' must be one of 'Q1', 'Q2', or 'Q3'. / 题号 question 必须是 Q1、Q2 或 Q3。",
          },
          400,
          request,
          env
        );
      }

      const essay = typeof payload.essay === "string" ? payload.essay.trim() : "";
      if (essay.length < 20) {
        return jsonResponse(
          {
            ok: false,
            error_code: "ESSAY_TOO_SHORT",
            error:
              "Essay must be at least 20 characters long. / 作文内容过短（需至少 20 个字符），请先作答再提交批改。",
          },
          400,
          request,
          env
        );
      }

      const examId = normalizeExamId(payload.exam_id);
      const examTitle = String(payload.exam_title || examId).trim();
      const scope = normalizeScope(payload.scope);
      const selfScore = String(payload.self_score || "N/A").trim() || "N/A";
      const wordCount = countWords(essay);
      const paragraphCount = Math.max(1, countParagraphs(essay));
      const promptContext = formatPromptContext(payload.prompt_context);
      const defaultModel =
        (env.GEMINI_MODEL && String(env.GEMINI_MODEL).trim()) || DEFAULT_MODEL;

      // 3d. Fetch official KB assets with graceful fallback
      const { rubricText, playbookText, anchors, anchorMode } =
        await loadKnowledgeBase(env, examId, question);
      const anchorsUsed = anchors.map((a) => `${a.id} [${a.score_str}]`);

      // 3e. Build AP Reader prompt & call Gemini
      const { systemInstruction, userPrompt } = buildGradingPrompts({
        examId,
        examTitle,
        question,
        scope,
        selfScore,
        essay,
        wordCount,
        paragraphCount,
        promptContext,
        rubricText,
        playbookText,
        anchors,
        anchorMode,
      });

      try {
        const { reportRaw, modelUsed } = await callGeminiWithFallback({
          apiKey,
          defaultModel,
          systemInstruction,
          userPrompt,
        });

        const report = normalizeReport(reportRaw, scope, anchorsUsed);

        return jsonResponse(
          {
            ok: true,
            model_used: modelUsed,
            meta: {
              exam_id: examId,
              exam_title: examTitle,
              question,
              scope,
              word_count: wordCount,
              self_score: selfScore,
              anchors_used: anchorsUsed,
            },
            report,
          },
          200,
          request,
          env
        );
      } catch (err) {
        return jsonResponse(
          {
            ok: false,
            error_code: "GRADING_FAILED",
            error: `AI grading request failed: ${err && err.message ? err.message : "Unknown error"} / AI 批改调用失败，请稍后重试或检查 GEMINI_API_KEY 配额。`,
          },
          502,
          request,
          env
        );
      }
    }

    // 4. Not Found
    return jsonResponse(
      {
        ok: false,
        error_code: "NOT_FOUND",
        error: `Route ${method} ${path} not found. Use GET /health or POST /grade.`,
      },
      404,
      request,
      env
    );
  },
};
