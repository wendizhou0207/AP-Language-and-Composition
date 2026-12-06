#!/usr/bin/env python3
"""
AP English Language & Composition — GitHub Actions AI AP Reader Grader

Reads a GitHub Issue body following the shared AP_LANG_SUBMISSION contract,
loads the matching official exam prompt & sources from exam_data.js / exams/*.js,
loads the official College Board rubrics, calibration playbook, and 54-sample
anchor index from grader/kb/, calls Gemini via the official `google-genai` SDK,
generates both a GitHub-Flavored Markdown comment and a printable HTML report
(`grading_report.html`), and posts the feedback back to the GitHub Issue.
"""

from __future__ import annotations

import argparse
import html
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


SCRIPT_DIR = Path(__file__).resolve().parent
REPO_ROOT = SCRIPT_DIR.parent
KB_DIR = SCRIPT_DIR / "kb"
EXAMS_DIR = REPO_ROOT / "exams"
DEFAULT_MODEL = "gemini-3.5-flash-lite"
FALLBACK_MODELS = ["gemini-3.5-flash-lite", "gemini-2.5-flash", "gemini-2.0-flash"]
TEMPLATE_PLACEHOLDER = "Paste your AP English Language FRQ essay here verbatim."


@dataclass
class Submission:
    exam_id: str
    question: str  # Q1, Q2, Q3
    scope: str  # Full Essay | Intro + BP1
    self_score: str
    essay: str
    word_count: int
    paragraph_count: int


def strip_html(raw: str) -> str:
    """Convert lightweight HTML fragments from exam source data into readable text."""
    if not raw:
        return ""
    text = raw
    text = re.sub(r"(?i)<br\s*/?>", "\n", text)
    text = re.sub(r"(?i)</(p|div|li|tr|h[1-6]|blockquote)>", "\n", text)
    text = re.sub(r"(?i)<(td|th)[^>]*>", " | ", text)
    text = re.sub(r"<[^>]+>", "", text)
    text = html.unescape(text)
    lines = [re.sub(r"[ \t]+", " ", ln).strip() for ln in text.splitlines()]
    cleaned = "\n".join(lines)
    cleaned = re.sub(r"\n{3,}", "\n\n", cleaned).strip()
    return cleaned


def normalize_exam_id(raw_id: str) -> str:
    """Normalize exam_id values to match exam_data.js or exams/<exam_id>.js."""
    val = (raw_id or "").strip()
    if not val:
        return "mock_exam_01"
    low = val.lower().replace("-", "_").replace(" ", "_")
    low = re.sub(r"_+", "_", low).strip("_")

    # Direct match against known files
    if low in ("mock_exam_01", "mock_1", "mock1", "full_mock_exam_1"):
        return "mock_exam_01"
    if (EXAMS_DIR / f"{low}.js").is_file():
        return low

    # Friendly title / alias matching
    m_set = re.search(r"(202[3-5])[^a-z0-9]*set[^a-z0-9]*([12])", low)
    if m_set:
        candidate = f"{m_set.group(1)}_set{m_set.group(2)}"
        if (EXAMS_DIR / f"{candidate}.js").is_file():
            return candidate
    if "2018" in low:
        return "2018_practice_exam"
    if "2020" in low:
        return "2020_practice_exam_2"
    m_yr = re.search(r"\b(2019|2021|2022|2026)\b", low)
    if m_yr:
        return m_yr.group(1)
    return val


def normalize_question(raw_q: str) -> str:
    val = (raw_q or "").strip().upper()
    m = re.search(r"Q?([123])", val)
    if m:
        return f"Q{m.group(1)}"
    return "Q1"


def normalize_scope(raw_scope: str) -> str:
    val = (raw_scope or "").strip()
    if not val:
        return "Full Essay"
    low = val.lower()
    if "bp1" in low or "intro" in low or "partial" in low or "首段" in val:
        return "Intro + BP1"
    return "Full Essay"


def parse_issue_body(body: str, issue_title: str = "") -> Submission:
    """Parse shared AP_LANG_SUBMISSION HTML comment + Student Essay block.

    If a user opens the GitHub Issue Template and pastes an app-generated
    submission below it without deleting the template, there will be multiple
    AP_LANG_SUBMISSION blocks and multiple Student Essay sections. Prefer the
    last AP_LANG_SUBMISSION block and skip template placeholder text.
    """
    meta: dict[str, str] = {}

    # 1. Primary contract: HTML comment block (prefer the last match if template + pasted submission coexist)
    comment_matches = list(
        re.finditer(r"<!--\s*AP_LANG_SUBMISSION\s*(.*?)\s*-->", body, re.DOTALL | re.IGNORECASE)
    )
    if comment_matches:
        chosen_block = comment_matches[-1].group(1)
        for line in chosen_block.splitlines():
            if ":" in line:
                k, v = line.split(":", 1)
                meta[k.strip().lower()] = v.strip()

    # 2. Secondary fallback: Exam Metadata bullets (prefer the last match per field)
    bullet_patterns = {
        "exam_id": r"-\s*\*\*Exam:\*\*\s*(.+)",
        "question": r"-\s*\*\*Question:\*\*\s*(.+)",
        "scope": r"-\s*\*\*Scope:\*\*\s*(.+)",
        "self_score": r"-\s*\*\*Self-Score:\*\*\s*(.+)",
    }
    for key, pat in bullet_patterns.items():
        if not meta.get(key):
            matches = list(re.finditer(pat, body, re.IGNORECASE))
            if matches:
                meta[key] = matches[-1].group(1).strip()

    # 3. Tertiary fallback: Issue title `[AP-GRADE] <exam_id> | <Q1|Q2|Q3> | <scope>`
    if issue_title:
        title_clean = re.sub(r"^\s*\[AP-GRADE\]\s*", "", issue_title, flags=re.IGNORECASE)
        parts = [p.strip() for p in title_clean.split("|")]
        if len(parts) >= 1 and not meta.get("exam_id"):
            meta["exam_id"] = parts[0]
        if len(parts) >= 2 and not meta.get("question"):
            meta["question"] = parts[1]
        if len(parts) >= 3 and not meta.get("scope"):
            meta["scope"] = parts[2]

    # 4. Extract student essay (handle multiple `### Student Essay` sections and skip placeholder)
    essay = ""
    section_headers = list(re.finditer(r"###\s*Student Essay\s*\n", body, re.IGNORECASE))
    if section_headers:
        candidates: list[str] = []
        for idx, hdr in enumerate(section_headers):
            start = hdr.end()
            end = section_headers[idx + 1].start() if idx + 1 < len(section_headers) else len(body)
            section_text = body[start:end].strip()
            fence_match = re.search(
                r"```(?:text|markdown|md)?\s*\n(.*?)\n```", section_text, re.DOTALL
            )
            if fence_match:
                cand = fence_match.group(1).strip()
            else:
                cand = re.sub(r"^```[^\n]*\n?", "", section_text)
                cand = re.sub(r"\n?```\s*$", "", cand).strip()
            if cand:
                candidates.append(cand)
        non_placeholder = [
            c for c in candidates if TEMPLATE_PLACEHOLDER.lower() not in c.lower()
        ]
        if non_placeholder:
            essay = non_placeholder[-1]
        elif candidates:
            essay = candidates[-1]
    else:
        # Fallback: remove HTML comment and metadata bullets
        stripped = re.sub(r"<!--\s*AP_LANG_SUBMISSION.*?-->", "", body, flags=re.DOTALL | re.IGNORECASE)
        essay = stripped.strip()

    paragraphs = [p.strip() for p in re.split(r"\n\s*\n", essay) if p.strip()]
    words = re.findall(r"\b[\w'-]+\b", essay)

    return Submission(
        exam_id=normalize_exam_id(meta.get("exam_id", "mock_exam_01")),
        question=normalize_question(meta.get("question", "Q1")),
        scope=normalize_scope(meta.get("scope", "Full Essay")),
        self_score=(meta.get("self_score") or "N/A").strip() or "N/A",
        essay=essay,
        word_count=len(words),
        paragraph_count=len(paragraphs),
    )


def load_exam_js(exam_id: str) -> dict[str, Any]:
    """Load and parse exam JSON object from exam_data.js or exams/<exam_id>.js."""
    if exam_id == "mock_exam_01":
        path = REPO_ROOT / "exam_data.js"
    else:
        path = EXAMS_DIR / f"{exam_id}.js"

    if not path.is_file():
        raise FileNotFoundError(
            f"Exam data file not found for exam_id='{exam_id}' (expected {path})"
        )

    raw = path.read_text(encoding="utf-8")
    m = re.search(
        r"window\.AP_LANG_(?:MOCK_EXAM|EXAMS\[[^\]]+\])\s*=\s*(\{.*)", raw, re.DOTALL
    )
    if not m:
        raise ValueError(f"Could not locate exam object assignment in {path}")
    obj, _ = json.JSONDecoder().raw_decode(m.group(1))
    return obj


def extract_prompt_context(exam_data: dict[str, Any], question: str) -> dict[str, Any]:
    """Extract formatted prompt, sources/passage, and metadata for Q1/Q2/Q3."""
    frqs = exam_data.get("frqs") or []
    target = None
    for q in frqs:
        if str(q.get("id", "")).upper() == question.upper():
            target = q
            break
    if target is None:
        raise ValueError(f"Question '{question}' not found in exam '{exam_data.get('id')}'")

    parts: list[str] = []
    for field in ("promptTitle", "promptIntro", "promptBody", "promptTask"):
        val = strip_html(str(target.get(field) or ""))
        if val:
            parts.append(val)

    # Q2 Rhetorical Analysis passage
    if target.get("passageAttribution"):
        parts.append(f"Passage Attribution: {strip_html(str(target['passageAttribution']))}")
    passage_paras = target.get("passageParagraphs") or []
    if passage_paras:
        parts.append("=== PASSAGE ===")
        for idx, p in enumerate(passage_paras, start=1):
            parts.append(f"[P{idx}] {strip_html(str(p))}")

    # Q1 Synthesis sources
    sources = target.get("sources") or []
    if sources:
        parts.append("=== SYNTHESIS SOURCES ===")
        for src in sources:
            label = src.get("label", "Source")
            citation = strip_html(str(src.get("citation") or ""))
            content = strip_html(str(src.get("contentHtml") or ""))
            visual_tag = " [VISUAL SOURCE]" if src.get("isVisual") else ""
            parts.append(f"--- {label}{visual_tag} ---\nCitation: {citation}\n{content}")

    return {
        "exam_id": exam_data.get("id", ""),
        "exam_title": exam_data.get("title", ""),
        "question": question,
        "type": target.get("type", ""),
        "title": target.get("title", ""),
        "prompt_text": "\n\n".join(parts),
        "source_count": len(sources),
        "passage_paragraph_count": len(passage_paras),
    }


def load_rubric_excerpt(question: str) -> str:
    """Load the official rubric section for Q1, Q2, or Q3 from grader/kb/."""
    rubric_path = KB_DIR / "official_rubrics_Q1_Q2_Q3.txt"
    full_text = rubric_path.read_text(encoding="utf-8")

    markers = {
        "Q1": "Scoring Rubric for Question 1: Synthesis Essay",
        "Q2": "Scoring Rubric for Question 2: Rhetorical Analysis",
        "Q3": "Scoring Rubric for Question 3: Argument Essay",
    }
    start_marker = markers.get(question)
    if not start_marker or start_marker not in full_text:
        return full_text

    start_idx = full_text.index(start_marker)
    next_positions = [
        full_text.index(m)
        for qk, m in markers.items()
        if qk != question and m in full_text and full_text.index(m) > start_idx
    ]
    end_idx = min(next_positions) if next_positions else len(full_text)
    return full_text[start_idx:end_idx].strip()


def load_calibration_playbook() -> str:
    return (KB_DIR / "official_sample_calibration_playbook.md").read_text(encoding="utf-8")


def select_official_anchors(exam_id: str, question: str) -> tuple[list[dict[str, Any]], str]:
    """
    Select official College Board sample anchors from sample_calibration_index.json.
    - For 2023-2025 Set 1/Set 2 exams: pull all same-prompt samples first, plus
      cross-year anchors of the same question type to ensure full 2/6-6/6 coverage.
    - For other exams (mock_exam_01, 2018-2022, 2026): pull 6 same-type anchors
      spanning 1-1-0, 1-2-0, 1-3-0, 1-3-1, 1-4-0, 1-4-1.
    """
    index_path = KB_DIR / "sample_calibration_index.json"
    data = json.loads(index_path.read_text(encoding="utf-8"))
    all_samples: list[dict[str, Any]] = data.get("samples", [])
    same_q = [s for s in all_samples if str(s.get("question", "")).upper() == question.upper()]

    selected: list[dict[str, Any]] = []
    seen_ids: set[str] = set()

    # Check for exact same-prompt match (e.g., 2025_set1)
    m = re.match(r"^(202[3-5])_(set[12])$", exam_id)
    mode = "cross-year same-type anchors"
    if m:
        yr, st = int(m.group(1)), m.group(2)
        exact = [s for s in same_q if s.get("year") == yr and s.get("set") == st]
        if exact:
            mode = f"same-prompt ({exam_id} {question}) + cross-year boundary anchors"
            for s in sorted(exact, key=lambda x: (-x.get("total", 0), x.get("id", ""))):
                selected.append(s)
                seen_ids.add(s["id"])

    # Ensure spectrum coverage across score tiers (prioritize newest years 2025 -> 2024 -> 2023)
    target_tiers = ["1-4-1", "1-4-0", "1-3-1", "1-3-0", "1-2-0", "1-1-0"]
    covered_tiers = {s.get("score_str") for s in selected}
    sorted_pool = sorted(
        same_q,
        key=lambda x: (
            -int(x.get("year", 0)),
            0 if x.get("essay_text_extracted") else 1,
            x.get("id", ""),
        ),
    )

    for tier in target_tiers:
        if tier in covered_tiers:
            continue
        for cand in sorted_pool:
            if cand["id"] not in seen_ids and cand.get("score_str") == tier:
                selected.append(cand)
                seen_ids.add(cand["id"])
                covered_tiers.add(tier)
                break

    # Cap at 7 anchors to keep prompt tight and high-signal
    return selected[:7], mode


def format_anchors_for_prompt(anchors: list[dict[str, Any]]) -> str:
    blocks: list[str] = []
    for a in anchors:
        blocks.append(
            f"- **{a['id']}** | Score: `{a['score_str']}` ({a['total']}/6) | "
            f"Words: {a.get('word_count', 'N/A')} | Topic: {a.get('prompt_topic', '')}\n"
            f"  - Row A: {a.get('commentary_A', '').strip()}\n"
            f"  - Row B: {a.get('commentary_B', '').strip()}\n"
            f"  - Row C: {a.get('commentary_C', '').strip()}"
        )
    return "\n\n".join(blocks)


def build_grading_prompts(
    sub: Submission,
    prompt_ctx: dict[str, Any],
    rubric_text: str,
    playbook_text: str,
    anchors: list[dict[str, Any]],
    anchor_mode: str,
) -> tuple[str, str]:
    """Construct the system instruction and user prompt for Gemini."""
    is_partial = sub.scope == "Intro + BP1"
    partial_rule = (
        """
CRITICAL PARTIAL-ESSAY SCOPE RULE (`scope = Intro + BP1`):
- The student intentionally submitted ONLY an Introduction + Body Paragraph 1 (partial-essay drill).
- Evaluate Row A (0-1) normally on the thesis presented.
- Evaluate Row B (0-4) and Row C (0-1) as a **partial-essay trajectory score**: judge the quality of evidence integration, analytical commentary, line of reasoning, and sophistication demonstrated SO FAR without penalizing missing BP2/BP3/Conclusion (or, for Q1, without automatically capping Row B at 0-1 solely because only 1-2 sources appear in BP1).
- Explicitly note in `scope_note` that the score is a **Trajectory Score (Intro + BP1)** and state what BP2/BP3 must sustain to lock in that score on a full timed essay.
"""
        if is_partial
        else """
FULL ESSAY SCOPE RULE (`scope = Full Essay`):
- Apply the official College Board 6-point rubric strictly with zero score inflation.
- For Q1 Synthesis, strictly enforce the official source-count caps (0-1 sources -> Row B 0; 2 sources -> Row B max 1; >=3 sources required for Row B 2-4).
"""
    )

    system_instruction = f"""You are a veteran Chief AP English Language & Composition Reader and bilingual (English + 中文) AP Writing Coach.
Your job is to grade a student's FRQ response with strict College Board calibration, quoting the student's essay verbatim and anchoring every boundary decision to the provided Official College Board Student Samples.

MANDATORY 3-PASS CALIBRATION PROTOCOL:
- Pass 1 (Rubric Audit): Score Row A (0-1), Row B (0-4), Row C (0-1) strictly against the Official College Board Scoring Rubric.
- Pass 2 (Official Sample Anchoring): Compare the student's response against the provided Official Student Samples (`sample_calibration_index.json`). Cite exact official sample IDs and scores (e.g., `2025_set1_Q2_2A [1-4-1]`, `2024_set2_Q1_1C [1-2-0]`) to justify why the student sits at or between those anchors.
- Pass 3 (Boundary & Integrity Check):
  - Never deduct Row B 4 or Row C 1 solely for minor spelling slips if communication remains clear (per official anchors `2024_set2_Q1_1A` and `2023_set1_Q2_2A`).
  - Cap Row B at <=3 if errors interfere with clarity OR if even one key claim lacks commentary tying evidence back to the thesis.
  - NEVER rewrite the student's full essay. Provide AT MOST 3 surgical sentence-level rewrites that preserve the student's exact idea while elevating precision, reasoning, or rhetorical analysis.
  - Quote the student's essay verbatim in rubric rationales and paragraph feedback.
  - Provide concise, high-value bilingual guidance (English + 中文要点).
{partial_rule}

OUTPUT FORMAT:
Return ONLY a single valid JSON object (no markdown fences, no commentary outside JSON) with this exact schema:
{{
  "scores": {{
    "row_a": 0 or 1,
    "row_b": 0 to 4,
    "row_c": 0 or 1,
    "total": 0 to 6,
    "is_trajectory": true or false,
    "scope_note": "string (empty if Full Essay, or concise trajectory note if Intro + BP1)"
  }},
  "executive_summary_en": "2-3 crisp sentences summarizing overall performance and score ceiling/bottleneck.",
  "executive_summary_zh": "2-3句精准中文核心诊断，直指得分点与失分瓶颈。",
  "official_anchor_calibration": {{
    "closest_anchor_id": "exact sample ID from provided anchors",
    "closest_anchor_score": "e.g. 1-2-0",
    "next_tier_anchor_id": "exact sample ID one tier above (or same if 6/6)",
    "next_tier_anchor_score": "e.g. 1-3-0",
    "comparison_en": "Concrete comparison citing exact sample IDs and what separates the student from the next tier.",
    "comparison_zh": "中文要点：对比官方范文锚点，说明迈向下一档的关键差距。"
  }},
  "rubric_breakdown": {{
    "row_a": {{
      "score": 0 or 1,
      "student_quote": "verbatim thesis quote from student essay (or 'None found')",
      "rationale_en": "Strict AP Reader justification.",
      "rationale_zh": "中文评语要点。"
    }},
    "row_b": {{
      "score": 0 to 4,
      "sources_or_choices_cited": ["list of sources cited (Q1) or rhetorical choices analyzed (Q2) or evidence examples used (Q3)"],
      "student_quotes": ["1-3 verbatim quotes from student essay illustrating evidence/commentary strength or gap"],
      "rationale_en": "Strict AP Reader justification covering evidence specificity, commentary depth, and line of reasoning.",
      "rationale_zh": "中文评语要点。"
    }},
    "row_c": {{
      "score": 0 or 1,
      "pathway_evaluated": "Tension/Complexity | Broader Context | Vivid/Persuasive Style | Not Earned",
      "rationale_en": "Strict AP Reader justification for Row C.",
      "rationale_zh": "中文评语要点。"
    }}
  }},
  "paragraph_feedback": [
    {{
      "paragraph_label": "e.g. Intro / BP1 / BP2 / Conclusion",
      "student_quote": "short verbatim quote from this paragraph",
      "strength": "what works in this paragraph",
      "gap": "specific analytical or structural gap",
      "action_zh": "一句中文改进指令"
    }}
  ],
  "mechanics_table": [
    {{
      "issue_type": "e.g. Syntax / Diction / Comma Splice / Citation Format / Spelling",
      "student_quote": "verbatim excerpt containing the issue",
      "suggested_fix": "clean corrected phrase",
      "ap_impact": "Minor (does not block Row B 4) | Moderate (obscures reasoning)"
    }}
  ],
  "sentence_rewrites": [
    {{
      "original": "verbatim sentence from student essay (MAX 3 ITEMS TOTAL)",
      "rewrite": "upgraded sentence preserving the student's exact idea",
      "why_en": "why this raises AP Reader clarity/precision",
      "why_zh": "中文解析：为什么这样改更符合高分标准"
    }}
  ],
  "top_3_fixes": [
    {{
      "priority": 1,
      "title_en": "High-ROI fix title",
      "detail_en": "Actionable instruction",
      "detail_zh": "中文执行要点"
    }}
  ],
  "next_practice_focus": {{
    "focus_en": "Specific next drill (e.g., 15-min Q1 BP1 source-tension drill or Q2 3-sentence rhetorical effect chain).",
    "focus_zh": "下次练习建议（中文）"
  }}
}}"""

    user_prompt = f"""=== SUBMISSION METADATA ===
- Exam ID: {sub.exam_id} ({prompt_ctx['exam_title']})
- Question: {sub.question} ({prompt_ctx['type']})
- Grading Scope: {sub.scope}
- Student Self-Score: {sub.self_score}
- Word Count: {sub.word_count} words across {sub.paragraph_count} paragraph(s)

=== OFFICIAL PROMPT & MATERIALS ===
{prompt_ctx['prompt_text']}

=== OFFICIAL COLLEGE BOARD RUBRIC ({sub.question}) ===
{rubric_text}

=== OFFICIAL SAMPLE CALIBRATION PLAYBOOK ===
{playbook_text}

=== OFFICIAL COLLEGE BOARD ANCHOR SAMPLES ({anchor_mode}) ===
{format_anchors_for_prompt(anchors)}

=== STUDENT ESSAY (VERBATIM) ===
{sub.essay}

Grade this student essay strictly following the 3-pass protocol and return ONLY the valid JSON object."""

    return system_instruction, user_prompt


def parse_json_response(raw_text: str) -> dict[str, Any]:
    """Parse Gemini JSON response with graceful fence stripping."""
    txt = (raw_text or "").strip()
    if txt.startswith("```"):
        txt = re.sub(r"^```(?:json)?\s*\n?", "", txt)
        txt = re.sub(r"\n?```\s*$", "", txt).strip()
    try:
        return json.loads(txt)
    except json.JSONDecodeError:
        # Attempt to locate outermost JSON object
        start = txt.find("{")
        end = txt.rfind("}")
        if start != -1 and end != -1 and end > start:
            return json.loads(txt[start : end + 1])
        raise


def _discover_available_gemini_models(client: Any) -> list[str]:
    """Query the Gemini API for available flash/pro models supporting generateContent."""
    discovered: list[str] = []
    try:
        for m in client.models.list():
            name = getattr(m, "name", "") or ""
            if name.startswith("models/"):
                name = name[len("models/") :]
            actions = getattr(m, "supported_actions", None) or []
            if "gemini" in name.lower() and (not actions or "generateContent" in actions):
                discovered.append(name)
    except Exception as exc:
        print(f"[WARN] Could not list Gemini models for fallback: {exc}", file=sys.stderr)
    # Prefer flash models first (fast & free-tier friendly)
    discovered.sort(key=lambda n: (0 if "flash" in n.lower() else 1, n), reverse=False)
    return discovered


def call_gemini_grader(
    system_instruction: str,
    user_prompt: str,
    model_name: str,
) -> tuple[dict[str, Any], str]:
    """Call Gemini via the official `google-genai` SDK with retry on 429/503 and 404 model fallback."""
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError("GEMINI_API_KEY environment variable is not set.")

    from google import genai
    from google.genai import types

    client = genai.Client(api_key=api_key)
    backoff_seconds = [15, 35]

    candidates: list[str] = []
    for m in [model_name, *FALLBACK_MODELS]:
        if m and m not in candidates:
            candidates.append(m)

    last_err: Exception | None = None
    tried: set[str] = set()
    idx = 0
    discovered_loaded = False

    while idx < len(candidates):
        current_model = candidates[idx]
        idx += 1
        if current_model in tried:
            continue
        tried.add(current_model)

        for attempt in range(len(backoff_seconds) + 1):
            try:
                response = client.models.generate_content(
                    model=current_model,
                    contents=user_prompt,
                    config=types.GenerateContentConfig(
                        system_instruction=system_instruction,
                        temperature=0.2,
                        response_mime_type="application/json",
                    ),
                )
                raw_text = getattr(response, "text", None) or ""
                if not raw_text:
                    raise RuntimeError("Gemini returned an empty response.")
                result = parse_json_response(raw_text)
                # Enforce max 3 sentence rewrites defensively
                if isinstance(result.get("sentence_rewrites"), list):
                    result["sentence_rewrites"] = result["sentence_rewrites"][:3]
                return result, current_model
            except Exception as exc:
                last_err = exc
                err_upper = str(exc).upper()
                is_not_found = "404" in err_upper or "NOT_FOUND" in err_upper
                if is_not_found:
                    print(
                        f"[WARN] Model '{current_model}' unavailable (404). Trying fallback model...",
                        file=sys.stderr,
                    )
                    if not discovered_loaded and idx >= len(candidates):
                        discovered_loaded = True
                        for dm in _discover_available_gemini_models(client):
                            if dm not in tried and dm not in candidates:
                                candidates.append(dm)
                    break

                retryable = any(
                    tok in err_upper
                    for tok in ("429", "RESOURCE_EXHAUSTED", "RATE_LIMIT", "503", "UNAVAILABLE")
                )
                if retryable and attempt < len(backoff_seconds):
                    wait_s = backoff_seconds[attempt]
                    print(
                        f"[WARN] Transient Gemini API error on '{current_model}' (attempt {attempt + 1}): {exc}. "
                        f"Retrying in {wait_s}s...",
                        file=sys.stderr,
                    )
                    time.sleep(wait_s)
                    continue
                raise

    raise RuntimeError(f"Gemini grading failed across models {sorted(tried)}: {last_err}")


def render_markdown_comment(
    sub: Submission,
    prompt_ctx: dict[str, Any],
    result: dict[str, Any],
    model_name: str,
) -> str:
    """Format a rich, crisp GitHub-Flavored Markdown grading comment."""
    scores = result.get("scores", {})
    row_a = scores.get("row_a", 0)
    row_b = scores.get("row_b", 0)
    row_c = scores.get("row_c", 0)
    total = scores.get("total", int(row_a) + int(row_b) + int(row_c))
    is_traj = scores.get("is_trajectory", sub.scope == "Intro + BP1")
    scope_note = (scores.get("scope_note") or "").strip()

    score_label = f"{total} / 6 ({row_a}-{row_b}-{row_c})"
    if is_traj:
        score_label += " · Trajectory Score (Intro + BP1)"

    anchor = result.get("official_anchor_calibration", {})
    rb = result.get("rubric_breakdown", {})
    rb_a = rb.get("row_a", {})
    rb_b = rb.get("row_b", {})
    rb_c = rb.get("row_c", {})

    lines: list[str] = [
        f"## AP® English Language AI Reader Report — `{sub.exam_id}` · `{sub.question}` ({prompt_ctx['type']})",
        "",
        f"> **Overall Score:** **{score_label}** | **Scope:** `{sub.scope}` | **Word Count:** `{sub.word_count}w` | **Self-Score:** `{sub.self_score}`",
    ]
    if scope_note:
        lines.append(f"> **Scope Note:** {scope_note}")
    lines.extend(
        [
            "",
            "| Rubric Row | Score | Max | Key Takeaway |",
            "| :--- | :---: | :---: | :--- |",
            f"| **Row A — Thesis** | **{row_a}** | 1 | {rb_a.get('rationale_zh', '')} |",
            f"| **Row B — Evidence & Commentary** | **{row_b}** | 4 | {rb_b.get('rationale_zh', '')} |",
            f"| **Row C — Sophistication** | **{row_c}** | 1 | {rb_c.get('rationale_zh', '')} |",
            f"| **Total** | **{total}** | **6** | Anchor: `{anchor.get('closest_anchor_id', 'N/A')} [{anchor.get('closest_anchor_score', '')}]` → `{anchor.get('next_tier_anchor_id', 'N/A')} [{anchor.get('next_tier_anchor_score', '')}]` |",
            "",
            "### Executive Summary / 核心诊断",
            f"- **EN:** {result.get('executive_summary_en', '')}",
            f"- **中文要点:** {result.get('executive_summary_zh', '')}",
            "",
            "### Official Sample Calibration / 官方范文锚点校准",
            f"- **Closest Official Anchor:** `{anchor.get('closest_anchor_id', 'N/A')}` (`{anchor.get('closest_anchor_score', 'N/A')}`) → **Next Tier:** `{anchor.get('next_tier_anchor_id', 'N/A')}` (`{anchor.get('next_tier_anchor_score', 'N/A')}`)",
            f"- **Analysis:** {anchor.get('comparison_en', '')}",
            f"- **中文要点:** {anchor.get('comparison_zh', '')}",
            "",
            "### Rubric Breakdown / 逐项评分依据",
            f"#### Row A — Thesis (`{row_a}/1`)",
            f"- **Student Quote:** \"{rb_a.get('student_quote', 'N/A')}\"",
            f"- **Rationale:** {rb_a.get('rationale_en', '')}",
            f"- **中文要点:** {rb_a.get('rationale_zh', '')}",
            "",
            f"#### Row B — Evidence & Commentary (`{row_b}/4`)",
        ]
    )

    cited = rb_b.get("sources_or_choices_cited") or []
    if cited:
        lines.append(f"- **Cited / Analyzed:** {', '.join(str(x) for x in cited)}")
    for q in rb_b.get("student_quotes") or []:
        lines.append(f"- **Student Quote:** \"{q}\"")
    lines.extend(
        [
            f"- **Rationale:** {rb_b.get('rationale_en', '')}",
            f"- **中文要点:** {rb_b.get('rationale_zh', '')}",
            "",
            f"#### Row C — Sophistication (`{row_c}/1`) · _{rb_c.get('pathway_evaluated', 'N/A')}_",
            f"- **Rationale:** {rb_c.get('rationale_en', '')}",
            f"- **中文要点:** {rb_c.get('rationale_zh', '')}",
            "",
            "### Paragraph-by-Paragraph Feedback / 逐段诊断",
        ]
    )

    for pf in result.get("paragraph_feedback") or []:
        lines.append(
            f"- **{pf.get('paragraph_label', 'Paragraph')}** — _\"{pf.get('student_quote', '')}\"_\n"
            f"  - **Strength:** {pf.get('strength', '')}\n"
            f"  - **Gap:** {pf.get('gap', '')}\n"
            f"  - **中文改进:** {pf.get('action_zh', '')}"
        )

    mech = result.get("mechanics_table") or []
    lines.extend(["", "### Mechanics & Language Control / 语言与语法检查"])
    if mech:
        lines.extend(
            [
                "| Issue | Verbatim Quote | Suggested Fix | AP Impact |",
                "| :--- | :--- | :--- | :--- |",
            ]
        )
        for m_item in mech:
            issue = str(m_item.get("issue_type", "")).replace("|", "\\|")
            quote = str(m_item.get("student_quote", "")).replace("|", "\\|")
            fix = str(m_item.get("suggested_fix", "")).replace("|", "\\|")
            impact = str(m_item.get("ap_impact", "")).replace("|", "\\|")
            lines.append(f"| {issue} | \"{quote}\" | `{fix}` | {impact} |")
    else:
        lines.append("- No major mechanical errors interfering with communication detected.")

    rewrites = (result.get("sentence_rewrites") or [])[:3]
    lines.extend(
        [
            "",
            "### Surgical Sentence Rewrites (Max 3 · Idea Preserved) / 局部句子升级（保留原意）",
        ]
    )
    for idx, rw in enumerate(rewrites, start=1):
        lines.extend(
            [
                f"{idx}. **Original:** \"{rw.get('original', '')}\"",
                f"   - **Upgraded:** \"{rw.get('rewrite', '')}\"",
                f"   - **Why:** {rw.get('why_en', '')} ({rw.get('why_zh', '')})",
            ]
        )

    lines.extend(["", "### Top 3 Highest-ROI Fixes / 最优先改进的 3 个动作"])
    for fix in (result.get("top_3_fixes") or [])[:3]:
        lines.append(
            f"{fix.get('priority', '')}. **{fix.get('title_en', '')}** — {fix.get('detail_en', '')}\n"
            f"   - **中文要点:** {fix.get('detail_zh', '')}"
        )

    nxt = result.get("next_practice_focus") or {}
    lines.extend(
        [
            "",
            "### Next Practice Focus / 下次训练重点",
            f"- **EN:** {nxt.get('focus_en', '')}",
            f"- **中文:** {nxt.get('focus_zh', '')}",
            "",
            "---",
            f"_Graded automatically by AP Lang AI Reader (`{model_name}`) using official College Board rubrics & 2023–2025 sample anchors. A printable HTML report (`grading_report.html`) is attached to this workflow run's Artifacts._",
        ]
    )
    return "\n".join(lines)


def render_html_report(
    sub: Submission,
    prompt_ctx: dict[str, Any],
    result: dict[str, Any],
    model_name: str,
) -> str:
    """Render a clean, standalone printable HTML report for GitHub Actions Artifact."""
    esc = html.escape
    scores = result.get("scores", {})
    row_a = scores.get("row_a", 0)
    row_b = scores.get("row_b", 0)
    row_c = scores.get("row_c", 0)
    total = scores.get("total", int(row_a) + int(row_b) + int(row_c))
    is_traj = scores.get("is_trajectory", sub.scope == "Intro + BP1")
    scope_note = (scores.get("scope_note") or "").strip()
    anchor = result.get("official_anchor_calibration", {})
    rb = result.get("rubric_breakdown", {})
    rb_a, rb_b, rb_c = rb.get("row_a", {}), rb.get("row_b", {}), rb.get("row_c", {})
    nxt = result.get("next_practice_focus") or {}
    ts = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")

    para_html = "".join(
        f"""<div class="card-item">
          <div class="item-title">{esc(str(p.get('paragraph_label', 'Paragraph')))}</div>
          <blockquote>“{esc(str(p.get('student_quote', '')))}”</blockquote>
          <p><strong>Strength:</strong> {esc(str(p.get('strength', '')))}</p>
          <p><strong>Gap:</strong> {esc(str(p.get('gap', '')))}</p>
          <p class="zh"><strong>中文改进：</strong>{esc(str(p.get('action_zh', '')))}</p>
        </div>"""
        for p in (result.get("paragraph_feedback") or [])
    )

    mech_rows = "".join(
        f"""<tr>
          <td>{esc(str(m.get('issue_type', '')))}</td>
          <td>“{esc(str(m.get('student_quote', '')))}”</td>
          <td><code>{esc(str(m.get('suggested_fix', '')))}</code></td>
          <td>{esc(str(m.get('ap_impact', '')))}</td>
        </tr>"""
        for m in (result.get("mechanics_table") or [])
    ) or '<tr><td colspan="4">No major mechanical errors interfering with communication detected.</td></tr>'

    rewrite_html = "".join(
        f"""<div class="card-item">
          <p><strong>#{idx} Original:</strong> “{esc(str(rw.get('original', '')))}”</p>
          <p><strong>Upgraded:</strong> “{esc(str(rw.get('rewrite', '')))}”</p>
          <p><strong>Why:</strong> {esc(str(rw.get('why_en', '')))}</p>
          <p class="zh">{esc(str(rw.get('why_zh', '')))}</p>
        </div>"""
        for idx, rw in enumerate((result.get("sentence_rewrites") or [])[:3], start=1)
    )

    fixes_html = "".join(
        f"""<li><strong>{esc(str(f.get('title_en', '')))}:</strong> {esc(str(f.get('detail_en', '')))}
          <div class="zh">{esc(str(f.get('detail_zh', '')))}</div></li>"""
        for f in (result.get("top_3_fixes") or [])[:3]
    )

    b_quotes = "".join(f'<blockquote>“{esc(str(q))}”</blockquote>' for q in (rb_b.get("student_quotes") or []))
    traj_badge = '<span class="badge warn">Trajectory (Intro + BP1)</span>' if is_traj else '<span class="badge">Full Essay</span>'

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>AP Lang Grading Report — {esc(sub.exam_id)} {esc(sub.question)}</title>
<style>
  :root {{ --navy:#1b365d; --blue:#2b6cb0; --bg:#f7f9fc; --border:#d9e2ec; --text:#1f2933; --muted:#52606d; }}
  * {{ box-sizing:border-box; }}
  body {{ font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"PingFang SC","Noto Sans SC",sans-serif; background:var(--bg); color:var(--text); margin:0; padding:24px; line-height:1.6; }}
  .container {{ max-width:920px; margin:0 auto; background:#fff; border:1px solid var(--border); border-radius:12px; padding:32px; box-shadow:0 4px 16px rgba(27,54,93,0.06); }}
  header {{ border-bottom:2px solid var(--navy); padding-bottom:16px; margin-bottom:24px; display:flex; justify-content:space-between; align-items:flex-start; gap:16px; flex-wrap:wrap; }}
  h1 {{ margin:0; font-size:1.45rem; color:var(--navy); }}
  .meta {{ font-size:0.9rem; color:var(--muted); margin-top:6px; }}
  .score-box {{ background:var(--navy); color:#fff; padding:12px 20px; border-radius:10px; text-align:center; min-width:160px; }}
  .score-box .big {{ font-size:1.9rem; font-weight:700; line-height:1.1; }}
  .score-box .sub {{ font-size:0.85rem; opacity:0.9; margin-top:4px; }}
  .badge {{ display:inline-block; background:#e6f0fa; color:var(--navy); font-size:0.78rem; font-weight:600; padding:2px 8px; border-radius:999px; margin-left:6px; }}
  .badge.warn {{ background:#fef3c7; color:#92400e; }}
  h2 {{ font-size:1.12rem; color:var(--navy); border-left:4px solid var(--blue); padding-left:10px; margin:24px 0 12px; }}
  table {{ width:100%; border-collapse:collapse; margin:12px 0; font-size:0.92rem; }}
  th, td {{ border:1px solid var(--border); padding:8px 10px; text-align:left; vertical-align:top; }}
  th {{ background:#f0f4f8; color:var(--navy); }}
  blockquote {{ margin:8px 0; padding:8px 12px; background:#f8fafc; border-left:3px solid var(--blue); color:#334e68; font-style:italic; }}
  .card-item {{ border:1px solid var(--border); border-radius:8px; padding:12px 14px; margin-bottom:10px; background:#fcfdff; }}
  .item-title {{ font-weight:700; color:var(--navy); margin-bottom:4px; }}
  .zh {{ color:#334e68; font-size:0.94rem; }}
  .essay-box {{ white-space:pre-wrap; background:#f8fafc; border:1px solid var(--border); border-radius:8px; padding:14px; font-family:Georgia,serif; font-size:0.95rem; }}
  footer {{ margin-top:28px; padding-top:12px; border-top:1px solid var(--border); font-size:0.82rem; color:var(--muted); }}
  @media print {{ body {{ background:#fff; padding:0; }} .container {{ box-shadow:none; border:none; padding:0; }} }}
</style>
</head>
<body>
<div class="container">
  <header>
    <div>
      <h1>AP® English Language AI Reader Report</h1>
      <div class="meta">
        <strong>{esc(prompt_ctx['exam_title'])}</strong> · {esc(sub.question)} ({esc(prompt_ctx['type'])}) {traj_badge}<br>
        Word Count: {sub.word_count}w · Self-Score: {esc(sub.self_score)} · Generated: {ts}
      </div>
    </div>
    <div class="score-box">
      <div class="big">{total} / 6</div>
      <div class="sub">A:{row_a} · B:{row_b} · C:{row_c}</div>
    </div>
  </header>

  {f'<p><strong>Scope Note:</strong> {esc(scope_note)}</p>' if scope_note else ''}

  <h2>Executive Summary / 核心诊断</h2>
  <p>{esc(str(result.get('executive_summary_en', '')))}</p>
  <p class="zh"><strong>中文要点：</strong>{esc(str(result.get('executive_summary_zh', '')))}</p>

  <h2>Official Sample Calibration / 官方范文锚点</h2>
  <p><strong>Anchor:</strong> <code>{esc(str(anchor.get('closest_anchor_id', 'N/A')))} [{esc(str(anchor.get('closest_anchor_score', '')))}]</code> &rarr; <strong>Next Tier:</strong> <code>{esc(str(anchor.get('next_tier_anchor_id', 'N/A')))} [{esc(str(anchor.get('next_tier_anchor_score', '')))}]</code></p>
  <p>{esc(str(anchor.get('comparison_en', '')))}</p>
  <p class="zh">{esc(str(anchor.get('comparison_zh', '')))}</p>

  <h2>Rubric Breakdown / 评分细则</h2>
  <div class="card-item">
    <div class="item-title">Row A — Thesis ({row_a}/1)</div>
    <blockquote>“{esc(str(rb_a.get('student_quote', 'N/A')))}”</blockquote>
    <p>{esc(str(rb_a.get('rationale_en', '')))}</p>
    <p class="zh">{esc(str(rb_a.get('rationale_zh', '')))}</p>
  </div>
  <div class="card-item">
    <div class="item-title">Row B — Evidence &amp; Commentary ({row_b}/4)</div>
    {b_quotes}
    <p>{esc(str(rb_b.get('rationale_en', '')))}</p>
    <p class="zh">{esc(str(rb_b.get('rationale_zh', '')))}</p>
  </div>
  <div class="card-item">
    <div class="item-title">Row C — Sophistication ({row_c}/1) · {esc(str(rb_c.get('pathway_evaluated', '')))}</div>
    <p>{esc(str(rb_c.get('rationale_en', '')))}</p>
    <p class="zh">{esc(str(rb_c.get('rationale_zh', '')))}</p>
  </div>

  <h2>Paragraph-by-Paragraph Feedback / 逐段诊断</h2>
  {para_html}

  <h2>Mechanics &amp; Language Control / 语言与语法检查</h2>
  <table>
    <thead><tr><th>Issue</th><th>Verbatim Quote</th><th>Suggested Fix</th><th>AP Impact</th></tr></thead>
    <tbody>{mech_rows}</tbody>
  </table>

  <h2>Surgical Sentence Rewrites (Max 3) / 局部句子升级</h2>
  {rewrite_html}

  <h2>Top 3 Highest-ROI Fixes / 最优先改进的 3 个动作</h2>
  <ol>{fixes_html}</ol>

  <h2>Next Practice Focus / 下次训练重点</h2>
  <p>{esc(str(nxt.get('focus_en', '')))}</p>
  <p class="zh">{esc(str(nxt.get('focus_zh', '')))}</p>

  <h2>Submitted Essay (Verbatim)</h2>
  <div class="essay-box">{esc(sub.essay)}</div>

  <footer>Graded by AP Lang AI Reader ({esc(model_name)}) · Official College Board Rubrics &amp; 2023–2025 Student Sample Calibration</footer>
</div>
</body>
</html>
"""


def github_api_get(url: str, token: str) -> dict[str, Any]:
    req = urllib.request.Request(
        url,
        method="GET",
        headers={
            "Authorization": f"Bearer {token}",
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "ap-lang-frq-grader",
        },
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read().decode("utf-8"))


def github_api_request(url: str, token: str, payload: dict[str, Any]) -> dict[str, Any]:
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=data,
        method="POST",
        headers={
            "Authorization": f"Bearer {token}",
            "Accept": "application/vnd.github+json",
            "Content-Type": "application/json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "ap-lang-frq-grader",
        },
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read().decode("utf-8"))


def post_github_feedback(repo: str, issue_number: int, token: str, markdown_body: str) -> None:
    comment_url = f"https://api.github.com/repos/{repo}/issues/{issue_number}/comments"
    github_api_request(comment_url, token, {"body": markdown_body})

    # Add `graded` label (best-effort)
    label_url = f"https://api.github.com/repos/{repo}/issues/{issue_number}/labels"
    try:
        github_api_request(label_url, token, {"labels": ["graded"]})
    except urllib.error.HTTPError as exc:
        print(f"[WARN] Could not add 'graded' label (HTTP {exc.code}): {exc.reason}", file=sys.stderr)


def post_github_error_comment(repo: str, issue_number: int, token: str, err: Exception) -> None:
    """Post a concise, secret-safe diagnostic comment when grading fails."""
    err_msg = f"{type(err).__name__}: {err}"
    # Defensive redaction of any accidental key-like strings
    err_msg = re.sub(r"AIza[0-9A-Za-z\-_]{20,}", "[REDACTED_KEY]", err_msg)
    err_msg = re.sub(r"gh[pousr]_[0-9A-Za-z_]{20,}", "[REDACTED_TOKEN]", err_msg)
    if len(err_msg) > 600:
        err_msg = err_msg[:600] + "..."

    body = (
        "### ⚠️ AP Lang AI Reader Grader Error / 自动批改运行失败\n\n"
        "The grading workflow encountered an error while processing this submission:\n\n"
        f"```\n{err_msg}\n```\n\n"
        "- Please check the GitHub Actions run log for full details, or re-run via **Actions → AP Lang FRQ AI Reader Grader → Run workflow**.\n"
        "- **中文提示：** 自动批改流程出现异常（如模型版本或接口限流），请查看上方错误信息或前往 Actions 重新触发。"
    )
    try:
        comment_url = f"https://api.github.com/repos/{repo}/issues/{issue_number}/comments"
        github_api_request(comment_url, token, {"body": body})
    except Exception as post_exc:
        print(f"[WARN] Failed to post error comment: {post_exc}", file=sys.stderr)


def load_issue_from_github_event() -> tuple[str, str, str, int, list[str]]:
    event_path = os.environ.get("GITHUB_EVENT_PATH", "")
    repo = os.environ.get("GITHUB_REPOSITORY", "")
    gh_token = os.environ.get("GITHUB_TOKEN", "").strip()
    override_num = os.environ.get("ISSUE_NUMBER", "").strip()

    if override_num and repo and gh_token:
        num = int(override_num)
        issue = github_api_get(f"https://api.github.com/repos/{repo}/issues/{num}", gh_token)
        labels = [str(l.get("name", "")) for l in (issue.get("labels") or [])]
        return issue.get("body") or "", issue.get("title") or "", repo, num, labels

    if not event_path or not Path(event_path).is_file():
        raise RuntimeError("GITHUB_EVENT_PATH not found. Use --sample-body for local runs.")
    event = json.loads(Path(event_path).read_text(encoding="utf-8"))
    issue = event.get("issue") or {}
    body = issue.get("body") or ""
    title = issue.get("title") or ""
    number = int(issue.get("number") or 0)
    labels = [str(l.get("name", "")) for l in (issue.get("labels") or [])]
    if not repo:
        repo = (event.get("repository") or {}).get("full_name", "")

    # Fetch live labels to prevent duplicate grading when `opened` + `labeled` fire simultaneously
    if repo and number and gh_token:
        try:
            live_issue = github_api_get(
                f"https://api.github.com/repos/{repo}/issues/{number}", gh_token
            )
            labels = [str(l.get("name", "")) for l in (live_issue.get("labels") or [])]
        except Exception as exc:
            print(f"[WARN] Could not refresh live issue labels: {exc}", file=sys.stderr)

    return body, title, repo, number, labels


def main() -> int:
    parser = argparse.ArgumentParser(description="AP Lang FRQ AI Grader for GitHub Actions")
    parser.add_argument("--dry-run", action="store_true", help="Parse, load KB/exam, assemble prompt, skip API calls")
    parser.add_argument("--sample-body", type=str, default="", help="Path to a sample GitHub Issue markdown body")
    parser.add_argument("--issue-title", type=str, default="", help="Optional issue title when using --sample-body")
    parser.add_argument("--html-out", type=str, default="grading_report.html", help="Output path for printable HTML report")
    parser.add_argument("--md-out", type=str, default="", help="Optional output path to save Markdown comment")
    args = parser.parse_args()

    model_name = os.environ.get("GEMINI_MODEL", DEFAULT_MODEL).strip() or DEFAULT_MODEL
    gh_token = os.environ.get("GITHUB_TOKEN", "").strip()
    is_dispatch = os.environ.get("GITHUB_EVENT_NAME", "") == "workflow_dispatch"

    if args.sample_body:
        body = Path(args.sample_body).read_text(encoding="utf-8")
        title = args.issue_title
        repo, issue_number, live_labels = "", 0, []
    else:
        body, title, repo, issue_number, live_labels = load_issue_from_github_event()

    # Guard against duplicate grading when `opened` and `labeled` fire back-to-back
    if not args.dry_run and not is_dispatch and "graded" in live_labels:
        print(f"Issue {repo}#{issue_number} already has 'graded' label; skipping duplicate run.")
        return 0

    try:
        sub = parse_issue_body(body, issue_title=title)
        if not sub.essay:
            raise ValueError("No student essay text found in the Issue body.")

        exam_data = load_exam_js(sub.exam_id)
        prompt_ctx = extract_prompt_context(exam_data, sub.question)
        rubric_text = load_rubric_excerpt(sub.question)
        playbook_text = load_calibration_playbook()
        anchors, anchor_mode = select_official_anchors(sub.exam_id, sub.question)
        system_instruction, user_prompt = build_grading_prompts(
            sub, prompt_ctx, rubric_text, playbook_text, anchors, anchor_mode
        )

        if args.dry_run:
            summary = {
                "status": "dry_run_ok",
                "model": model_name,
                "parsed_submission": {
                    "exam_id": sub.exam_id,
                    "exam_title": prompt_ctx["exam_title"],
                    "question": sub.question,
                    "type": prompt_ctx["type"],
                    "scope": sub.scope,
                    "self_score": sub.self_score,
                    "word_count": sub.word_count,
                    "paragraph_count": sub.paragraph_count,
                    "essay_preview": sub.essay[:120] + ("..." if len(sub.essay) > 120 else ""),
                },
                "exam_prompt_loaded": {
                    "prompt_chars": len(prompt_ctx["prompt_text"]),
                    "source_count": prompt_ctx["source_count"],
                    "passage_paragraph_count": prompt_ctx["passage_paragraph_count"],
                },
                "kb_loaded": {
                    "rubric_chars": len(rubric_text),
                    "playbook_chars": len(playbook_text),
                    "anchor_mode": anchor_mode,
                    "anchor_ids": [f"{a['id']} [{a['score_str']}]" for a in anchors],
                },
                "prompt_assembly": {
                    "system_instruction_chars": len(system_instruction),
                    "user_prompt_chars": len(user_prompt),
                    "total_chars": len(system_instruction) + len(user_prompt),
                },
            }
            print(json.dumps(summary, indent=2, ensure_ascii=False))
            return 0

        result, used_model = call_gemini_grader(
            system_instruction, user_prompt, model_name=model_name
        )
        md_comment = render_markdown_comment(sub, prompt_ctx, result, model_name=used_model)
        html_report = render_html_report(sub, prompt_ctx, result, model_name=used_model)

        Path(args.html_out).write_text(html_report, encoding="utf-8")
        print(f"Wrote printable HTML report to {args.html_out} (model: {used_model})")

        if args.md_out:
            Path(args.md_out).write_text(md_comment, encoding="utf-8")

        if repo and issue_number and gh_token:
            post_github_feedback(repo, issue_number, gh_token, md_comment)
            print(f"Posted AP Reader grading comment to {repo}#{issue_number} and added label 'graded'.")
        else:
            print(md_comment)

        return 0
    except Exception as exc:
        if not args.dry_run and repo and issue_number and gh_token:
            post_github_error_comment(repo, issue_number, gh_token, exc)
        raise


if __name__ == "__main__":
    raise SystemExit(main())
