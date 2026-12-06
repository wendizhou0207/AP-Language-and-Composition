(function () {
  "use strict";

  const EXAMS = window.AP_LANG_EXAMS || {};
  const EXAM_ORDER = [
    "mock_exam_01",
    "2020_practice_exam_2",
    "2018_practice_exam",
    "2026",
    "2025_set2",
    "2025_set1",
    "2024_set2",
    "2024_set1",
    "2023_set2",
    "2023_set1",
    "2022",
    "2021",
    "2019"
  ].filter((id) => Boolean(EXAMS[id]));

  const EXAM_GROUPS = [
    { label: "Original Bluebook Simulator", ids: ["mock_exam_01"] },
    { label: "Official Full Exams (MCQ + FRQ)", ids: ["2020_practice_exam_2", "2018_practice_exam"] },
    { label: "Official Past FRQ Exams (2019–2026)", ids: ["2026", "2025_set2", "2025_set1", "2024_set2", "2024_set1", "2023_set2", "2023_set1", "2022", "2021", "2019"] }
  ];

  const ACTIVE_EXAM_KEY = "ap_lang_active_exam_id_v1";
  const NAME_KEY = "ap_lang_student_name";
  const stateKeyFor = (eid) => `ap_lang_exam_state_${eid}_v1`;

  const AI_GRADE_REPO_ISSUES_URL = "https://github.com/wendizhou0207/AP-Language-and-Composition/issues/new";
  const AI_GRADE_LABEL = "ap-grade";
  const AI_GRADE_MAX_URL_LEN = 6500;
  const DEFAULT_WORKER_URL = "https://ap-lang-grader.wendizhou0207.workers.dev";
  const WORKER_URL_KEY = "ap_lang_worker_url_v1";
  const WORKER_PASSCODE_KEY = "ap_lang_worker_passcode_v1";
  const WORKER_PASSCODE_SESSION_KEY = "ap_lang_worker_passcode_session_v1";
  const WORKER_PUBLIC_DEVICE_KEY = "ap_lang_worker_public_device_v1";
  const PROMPT_CONTEXT_MAX_CHARS = 18000;

  let inMemoryWorkerPasscode = "";
  let workerSettingsExpanded = true;
  let activeAiModalTab = "instant";
  let lastInstantGradeData = null;
  let lastInstantGradeEssay = "";

  const $ = (id) => document.getElementById(id);

  let activeExamId = localStorage.getItem(ACTIVE_EXAM_KEY);
  if (!EXAMS[activeExamId]) activeExamId = EXAM_ORDER[0] || "mock_exam_01";

  let state = null;
  let timerHandle = null;
  let activeHlTarget = null;

  function getExam(eid = activeExamId) {
    return EXAMS[eid] || EXAMS[EXAM_ORDER[0]];
  }

  function defaultState(examId, mode, singleFrqId) {
    const ex = getExam(examId);
    const hasMcq = ex.mcqs.length > 0;
    const startPhase = !hasMcq || mode === "frq" || mode === "single_frq" ? "frq" : "mcq";
    let totalSec = (ex.examOverview?.mcqMinutes || 60) * 60;
    if (startPhase === "frq") {
      totalSec = mode === "single_frq" ? (singleFrqId === "Q1" ? 55 * 60 : 40 * 60) : 135 * 60;
    }
    if (mode === "untimed") totalSec = 0;

    const frqQueue = mode === "single_frq" ? [singleFrqId] : ["Q1", "Q2", "Q3"];
    return {
      examId,
      mode,
      singleFrqId: singleFrqId || null,
      studentName: ($("studentNameInput")?.value || localStorage.getItem(NAME_KEY) || "AP Student").trim() || "AP Student",
      phase: startPhase, // mcq | checkwork | break | frq | results
      mcqIndex: 0,
      frqIndex: 0,
      frqQueue,
      activeSourceTab: { Q1: "prompt", Q2: "passage", Q3: "prompt" },
      answers: {},
      flagged: {},
      eliminated: {},
      eliminatorMode: false,
      essays: { Q1: "", Q2: "", Q3: "" },
      scratchpads: { Q1: "", Q2: "", Q3: "" },
      selfScores: {
        Q1: { A: 0, B: 0, C: 0 },
        Q2: { A: 0, B: 0, C: 0 },
        Q3: { A: 0, B: 0, C: 0 }
      },
      highlights: [],
      annotateMode: false,
      lineFocus: false,
      timerHidden: false,
      fontSize: 16,
      secondsRemaining: totalSec,
      elapsedMcqSec: 0,
      elapsedFrqSec: 0,
      breakSecondsRemaining: 10 * 60,
      startedAt: new Date().toISOString(),
      finishedAt: null
    };
  }

  function saveState() {
    if (!state) return;
    try {
      localStorage.setItem(stateKeyFor(state.examId), JSON.stringify(state));
      const el = $("saveStatusText");
      if (el) el.textContent = "Saved " + new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    } catch (_) {}
  }

  function loadSavedState(eid = activeExamId) {
    try {
      const raw = localStorage.getItem(stateKeyFor(eid));
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function formatClock(sec) {
    const s = Math.max(0, Math.floor(sec));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    const pad = (n) => String(n).padStart(2, "0");
    return h > 0 ? `${h}:${pad(m)}:${pad(r)}` : `${pad(m)}:${pad(r)}`;
  }

  function wordCount(text) {
    const t = String(text || "").trim();
    return t ? t.split(/\s+/).length : 0;
  }

  function showScreen(id) {
    ["lobbyScreen", "examScreen", "checkWorkScreen", "breakScreen", "resultsScreen"].forEach((sid) => {
      $(sid).classList.toggle("active", sid === id);
    });
  }

  function populateExamDropdown(selEl) {
    if (!selEl) return;
    selEl.innerHTML = EXAM_GROUPS.map((grp) => {
      const opts = grp.ids.filter((id) => EXAMS[id]).map((id) => {
        const ex = EXAMS[id];
        const tag = ex.mcqs.length > 0 ? `${ex.mcqs.length} MCQ + 3 FRQ` : "3 FRQs";
        return `<option value="${id}">${escapeHtml(ex.title.replace("AP English Language — ", ""))} (${tag})</option>`;
      }).join("");
      return `<optgroup label="${escapeHtml(grp.label)}">${opts}</optgroup>`;
    }).join("");
    selEl.value = activeExamId;
  }

  function shortTopic(text, maxLen = 74) {
    const clean = String(text || "").replace(/\s+/g, " ").trim();
    return clean.length > maxLen ? clean.slice(0, maxLen - 1) + "…" : clean;
  }

  function renderLobby() {
    populateExamDropdown($("lobbyExamSelect"));
    populateExamDropdown($("topbarExamSelect"));

    const ex = getExam();
    const mcqTotal = ex.mcqs.length;
    const hasMcq = mcqTotal > 0;

    $("lobbyExamHeading").textContent = `${ex.title} — Structure & Timing`;
    if (hasMcq) {
      $("overviewMcqMain").innerHTML = `<strong>${mcqTotal} Questions</strong> · <strong>${ex.examOverview.mcqMinutes} Minutes</strong>`;
      $("overviewMcqSub").textContent = mcqTotal === 55
        ? "Legacy 2018 format: 4 Reading passages (55 Q, no Writing/Revision set)."
        : "2 Reading sets (24 Q) + 3 Writing/Revision sets (21 Q) across 8 CED skills.";
    } else {
      $("overviewMcqMain").innerHTML = `<strong>No MCQ Section</strong> · <span class="muted">FRQ Release</span>`;
      $("overviewMcqSub").textContent = "Official College Board FRQ-only release. Choose Section II, Single FRQ, or Untimed Practice.";
    }

    // Sidebar meta card
    const saved = loadSavedState(ex.id);
    const statusBadge = !saved
      ? `<span class="pill pill-soft">Not started</span>`
      : saved.phase === "results"
        ? `<span class="pill pill-green">Completed</span>`
        : `<span class="pill pill-amber">In Progress (${saved.phase.toUpperCase()})</span>`;

    $("examMetaCard").innerHTML = `
      <div class="meta-badges">
        <span class="pill ${hasMcq ? "pill-blue" : "pill-navy"}">${hasMcq ? `${mcqTotal} MCQ + 3 FRQ` : "3 FRQs Only"}</span>
        ${statusBadge}
      </div>
      <div class="muted" style="font-size:12px;">${escapeHtml(ex.rubricEra || ex.subtitle)}</div>
      <ul class="meta-topic-list">
        <li><strong>Q1:</strong> ${escapeHtml(shortTopic(ex.frqs[0].promptBody || ex.frqs[0].promptTask))}</li>
        <li><strong>Q2:</strong> ${escapeHtml(shortTopic(ex.frqs[1].promptIntro || ex.frqs[1].passageAttribution))}</li>
        <li><strong>Q3:</strong> ${escapeHtml(shortTopic(ex.frqs[2].promptBody || ex.frqs[2].promptTask))}</li>
      </ul>
    `;

    // Saved progress list across all 13 exams
    const savedItems = EXAM_ORDER.map((id) => ({ id, ex: EXAMS[id], st: loadSavedState(id) })).filter((x) => x.st);
    if (!savedItems.length) {
      $("savedExamsList").innerHTML = `<p class="muted" style="margin:0;">No saved attempts yet. Any exam you start saves automatically here.</p>`;
    } else {
      $("savedExamsList").innerHTML = savedItems.map((x) => {
        const badge = x.st.phase === "results" ? "✅ Done" : `⏳ ${x.st.phase.toUpperCase()}`;
        return `<button type="button" class="saved-exam-btn" data-jump-eid="${x.id}"><span>${escapeHtml(x.ex.title.replace("AP English Language — ", ""))}</span><span class="pill pill-soft">${badge}</span></button>`;
      }).join("");
      $("savedExamsList").querySelectorAll(".saved-exam-btn").forEach((b) => {
        b.onclick = () => selectActiveExam(b.dataset.jumpEid);
      });
    }

    // Mode card availability
    $("modeCardFull").classList.toggle("disabled", !hasMcq);
    $("modeCardMcq").classList.toggle("disabled", !hasMcq);
    $("modeCardFull").querySelector("button").disabled = !hasMcq;
    $("modeCardMcq").querySelector("button").disabled = !hasMcq;

    // Resume banner for selected exam
    if (saved) {
      $("resumeBanner").classList.remove("hidden");
      if (saved.phase === "results") {
        $("resumeInfoText").textContent = `${saved.studentName} · Completed report saved (${new Date(saved.finishedAt || saved.startedAt).toLocaleDateString()}).`;
        $("resumeBtn").textContent = "View Report / Review";
      } else {
        const ansCnt = Object.keys(saved.answers || {}).length;
        const wcSum = ["Q1", "Q2", "Q3"].reduce((s, f) => s + wordCount(saved.essays?.[f]), 0);
        $("resumeInfoText").textContent = `${saved.studentName} · Phase: ${saved.phase.toUpperCase()} (${hasMcq ? ansCnt + "/" + mcqTotal + " MCQ · " : ""}${wcSum} FRQ words)`;
        $("resumeBtn").textContent = "Resume Exam";
      }
      $("resumeBtn").onclick = () => {
        state = saved;
        if (state.phase !== "results") startTimer();
        renderExamView();
      };
      $("discardSessionBtn").onclick = () => {
        localStorage.removeItem(stateKeyFor(ex.id));
        renderLobby();
      };
    } else {
      $("resumeBanner").classList.add("hidden");
    }
  }

  function selectActiveExam(newId) {
    if (!EXAMS[newId]) return;
    activeExamId = newId;
    localStorage.setItem(ACTIVE_EXAM_KEY, newId);
    renderLobby();
  }

  function switchExamFromTopbar(newId) {
    if (!EXAMS[newId] || newId === activeExamId) return;
    const targetEx = EXAMS[newId];
    if (!confirm(`Save current progress and switch to "${targetEx.title}"?`)) {
      $("topbarExamSelect").value = activeExamId;
      return;
    }
    saveState();
    stopTimer();
    activeExamId = newId;
    localStorage.setItem(ACTIVE_EXAM_KEY, newId);
    const saved = loadSavedState(newId);
    if (saved) {
      state = saved;
    } else {
      const hasMcq = targetEx.mcqs.length > 0;
      const mode = hasMcq ? "full" : "frq";
      state = defaultState(newId, mode, "Q1");
      saveState();
    }
    if (state.phase !== "results") startTimer();
    renderExamView();
  }

  /* -------- Timer -------- */
  function stopTimer() {
    if (timerHandle) {
      clearInterval(timerHandle);
      timerHandle = null;
    }
  }

  function startTimer() {
    stopTimer();
    timerHandle = setInterval(() => {
      if (!state) return;
      if (state.phase === "break") {
        state.breakSecondsRemaining = Math.max(0, state.breakSecondsRemaining - 1);
        $("breakTimerDisplay").textContent = formatClock(state.breakSecondsRemaining);
        if (state.breakSecondsRemaining === 0) beginSectionII();
        return;
      }
      if (state.phase !== "mcq" && state.phase !== "checkwork" && state.phase !== "frq") return;

      if (state.phase === "frq") state.elapsedFrqSec += 1;
      else state.elapsedMcqSec += 1;

      if (state.mode === "untimed") {
        state.secondsRemaining += 1;
      } else {
        state.secondsRemaining = Math.max(0, state.secondsRemaining - 1);
        if (state.secondsRemaining === 0) {
          saveState();
          if (state.phase === "mcq" || state.phase === "checkwork") submitMcqSection(true);
          else if (state.phase === "frq") finishEntireExam(true);
          return;
        }
      }
      renderTimer();
      if ((state.elapsedMcqSec + state.elapsedFrqSec) % 10 === 0) saveState();
    }, 1000);
  }

  function renderTimer() {
    if (!state) return;
    const disp = $("timerDisplay");
    const echo = $("checkWorkTimerEcho");
    const txt = state.timerHidden ? "Hidden" : formatClock(state.secondsRemaining);
    disp.textContent = txt;
    disp.classList.remove("warn", "danger");
    if (state.mode !== "untimed" && !state.timerHidden) {
      if (state.secondsRemaining <= 60) disp.classList.add("danger");
      else if (state.secondsRemaining <= 300) disp.classList.add("warn");
    }
    if (echo) echo.textContent = txt;

    const rpBanner = $("readingPeriodBanner");
    if (state.phase === "frq" && state.mode !== "untimed" && (state.mode === "full" || state.mode === "frq")) {
      const rpLeft = Math.max(0, 15 * 60 - state.elapsedFrqSec);
      if (rpLeft > 0) {
        rpBanner.classList.remove("hidden");
        $("readingPeriodClock").textContent = formatClock(rpLeft);
      } else {
        rpBanner.classList.add("hidden");
      }
    } else {
      rpBanner.classList.add("hidden");
    }
  }

  /* -------- Highlighting & Notes -------- */
  function currentScopeKey() {
    if (!state) return "";
    const ex = getExam();
    if (state.phase === "mcq") {
      const q = ex.mcqs[state.mcqIndex];
      return `mcq_${q.setId}`;
    }
    if (state.phase === "frq") {
      const fid = state.frqQueue[state.frqIndex];
      const sub = state.activeSourceTab[fid] || "prompt";
      return `frq_${fid}_${sub}`;
    }
    return "";
  }

  function applyHighlightsToHtml(html, scopeKey) {
    const items = (state?.highlights || []).filter((h) => h.scopeKey === scopeKey && h.quote);
    if (!items.length) return html;
    const tmp = document.createElement("div");
    tmp.innerHTML = html;
    items.forEach((h) => {
      const walker = document.createTreeWalker(tmp, NodeFilter.SHOW_TEXT, null);
      let node;
      while ((node = walker.nextNode())) {
        const idx = node.nodeValue.indexOf(h.quote);
        if (idx !== -1 && (!node.parentElement || !node.parentElement.closest("svg"))) {
          const span = document.createElement("span");
          const before = document.createTextNode(node.nodeValue.slice(0, idx));
          const mark = document.createElement("mark");
          mark.className = `hl-mark hl-${h.color}`;
          mark.dataset.hlId = h.id;
          mark.dataset.hasNote = h.note ? "true" : "false";
          mark.textContent = h.quote;
          const after = document.createTextNode(node.nodeValue.slice(idx + h.quote.length));
          span.appendChild(before);
          span.appendChild(mark);
          span.appendChild(after);
          node.parentNode.replaceChild(span, node);
          break;
        }
      }
    });
    return tmp.innerHTML;
  }

  function addHighlightFromSelection(color, promptNote) {
    const sel = window.getSelection();
    const quote = sel ? sel.toString().trim() : "";
    if (!quote || quote.length < 2) {
      alert("Select a phrase inside the passage/source on the left first.");
      return;
    }
    const leftEl = $("leftPaneContent");
    if (!sel.anchorNode || !leftEl.contains(sel.anchorNode)) {
      alert("Highlights can only be placed on the reading passage or sources (left pane).");
      return;
    }
    let note = "";
    if (promptNote) {
      const typed = prompt("Add a study note for this highlight:", "");
      if (typed === null) return;
      note = typed.trim();
    }
    const id = "hl_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6);
    state.highlights.push({
      id,
      scopeKey: currentScopeKey(),
      quote: quote.slice(0, 260),
      color,
      note
    });
    sel.removeAllRanges();
    saveState();
    renderExamView();
  }

  function renderNotesBadge() {
    const n = state ? state.highlights.length : 0;
    $("notesCountBadge").textContent = String(n);
  }

  /* -------- Render MCQ -------- */
  function renderPassageHtml(setObj) {
    let html = `<div class="passage-header"><h3>${escapeHtml(setObj.title)}</h3><p class="passage-attr">${escapeHtml(setObj.attribution)}</p></div><div class="passage-body">`;
    if (setObj.kind === "reading") {
      let lineNum = 1;
      setObj.paragraphs.forEach((p) => {
        html += `<div class="reading-para">`;
        p.lines.forEach((lineText) => {
          const showNum = lineNum === 1 || lineNum % 5 === 0 ? String(lineNum) : "";
          html += `<div class="line-row"><span class="line-num">${showNum}</span><span>${escapeHtml(lineText)}</span></div>`;
          lineNum += 1;
        });
        html += `</div>`;
      });
    } else {
      setObj.paragraphs.forEach((p) => {
        html += `<p class="writing-para">`;
        p.sentences.forEach((s) => {
          html += `<span class="sent-num">(${s.num})</span> ${escapeHtml(s.text)} `;
        });
        html += `</p>`;
      });
    }
    html += `</div>`;
    return applyHighlightsToHtml(html, `mcq_${setObj.id}`);
  }

  function renderMcqView() {
    const ex = getExam();
    const mcqTotal = ex.mcqs.length;
    const q = ex.mcqs[state.mcqIndex];
    const setObj = ex.mcqSets.find((s) => s.id === q.setId);
    $("sectionBadge").textContent = "Section I: Multiple Choice";
    $("frqTopTabs").classList.add("hidden");
    $("directionsContent").innerHTML = `<strong>Section I: Multiple Choice (${mcqTotal} Q)</strong><p>Read each passage or draft carefully and select the best choice (A–E). Use <em>Mark for Review</em> to flag questions to revisit and <em>ABC</em> to cross out eliminated options.</p><p>${escapeHtml(setObj.directions)}</p>`;

    $("leftPaneContent").innerHTML = renderPassageHtml(setObj);
    document.documentElement.style.setProperty("--passage-size", state.fontSize + "px");

    const chosen = state.answers[q.number] || "";
    const isFlagged = Boolean(state.flagged[q.number]);
    const elims = state.eliminated[q.number] || {};

    let choicesHtml = "";
    ["A", "B", "C", "D", "E"].forEach((L) => {
      const selCls = chosen === L ? " selected" : "";
      const elimCls = elims[L] ? " eliminated" : "";
      choicesHtml += `
        <div class="choice-row">
          <button type="button" class="choice-card${selCls}${elimCls}" data-choice="${L}">
            <span class="choice-letter">${L}</span>
            <span>${escapeHtml(q.choices[L])}</span>
          </button>
          ${state.eliminatorMode ? `<button type="button" class="elim-btn${elims[L] ? " active" : ""}" data-elim="${L}" title="Cross out ${L}">✕</button>` : ""}
        </div>`;
    });

    $("rightPaneContent").innerHTML = `
      <div class="q-header">
        <div class="q-badge-group">
          <span class="q-num-badge">Question ${q.number}</span>
          <button id="flagQuestionBtn" type="button" class="flag-btn${isFlagged ? " flagged" : ""}">${isFlagged ? "⚑ Marked for Review" : "⚐ Mark for Review"}</button>
        </div>
        <button id="elimModeBtn" type="button" class="elim-toggle${state.eliminatorMode ? " active" : ""}" title="Toggle answer eliminator">ABC</button>
      </div>
      <div class="q-stem">${escapeHtml(q.stem)}</div>
      <div class="choices-list">${choicesHtml}</div>
      <div class="shortcut-hint">Shortcuts: keys <strong>A–E</strong> select · <strong>← / →</strong> navigate · <strong>M</strong> mark for review</div>
    `;

    $("navigatorTriggerBtn").textContent = `Question ${q.number} of ${mcqTotal} ▲`;
    $("prevBtn").disabled = state.mcqIndex === 0;
    const isLast = state.mcqIndex === mcqTotal - 1;
    $("nextBtn").classList.toggle("hidden", isLast);
    $("finishSectionBtn").classList.toggle("hidden", !isLast);
    $("finishSectionBtn").textContent = "Check Your Work →";

    $("flagQuestionBtn").onclick = () => {
      state.flagged[q.number] = !state.flagged[q.number];
      saveState();
      renderMcqView();
    };
    $("elimModeBtn").onclick = () => {
      state.eliminatorMode = !state.eliminatorMode;
      renderMcqView();
    };
    document.querySelectorAll(".choice-card").forEach((btn) => {
      btn.onclick = () => {
        const L = btn.dataset.choice;
        if (state.answers[q.number] === L) delete state.answers[q.number];
        else state.answers[q.number] = L;
        saveState();
        renderMcqView();
      };
    });
    document.querySelectorAll(".elim-btn").forEach((btn) => {
      btn.onclick = () => {
        const L = btn.dataset.elim;
        if (!state.eliminated[q.number]) state.eliminated[q.number] = {};
        state.eliminated[q.number][L] = !state.eliminated[q.number][L];
        saveState();
        renderMcqView();
      };
    });
  }

  /* -------- Render FRQ -------- */
  function renderFrqView() {
    const ex = getExam();
    const fid = state.frqQueue[state.frqIndex];
    const frq = ex.frqs.find((f) => f.id === fid);
    $("sectionBadge").textContent = "Section II: Free Response";
    $("directionsContent").innerHTML = `<strong>Section II: Free Response</strong><p>${escapeHtml(frq.promptIntro)}</p><p>Your essays auto-save continuously to this browser.</p>`;

    const tabsEl = $("frqTopTabs");
    if (state.frqQueue.length > 1) {
      tabsEl.classList.remove("hidden");
      tabsEl.innerHTML = state.frqQueue.map((id, idx) => {
        const item = ex.frqs.find((f) => f.id === id);
        const wc = wordCount(state.essays[id]);
        return `<button type="button" class="frq-tab-btn${idx === state.frqIndex ? " active" : ""}" data-fidx="${idx}">${escapeHtml(item.title)} (${wc} w)</button>`;
      }).join("");
      tabsEl.querySelectorAll(".frq-tab-btn").forEach((b) => {
        b.onclick = () => {
          state.frqIndex = Number(b.dataset.fidx);
          saveState();
          renderExamView();
        };
      });
    } else {
      tabsEl.classList.add("hidden");
    }

    document.documentElement.style.setProperty("--passage-size", state.fontSize + "px");

    let leftHtml = "";
    if (fid === "Q1") {
      const activeTab = state.activeSourceTab.Q1 || "prompt";
      leftHtml += `<div class="source-tabs">`;
      leftHtml += `<button type="button" class="source-tab${activeTab === "prompt" ? " active" : ""}" data-stab="prompt">Prompt</button>`;
      frq.sources.forEach((s, i) => {
        const key = "src_" + i;
        leftHtml += `<button type="button" class="source-tab${activeTab === key ? " active" : ""}" data-stab="${key}">${escapeHtml(s.label)}</button>`;
      });
      leftHtml += `</div>`;

      if (activeTab === "prompt") {
        leftHtml += `<div class="prompt-card-box"><h3>${escapeHtml(frq.promptTitle)}</h3><p class="muted">${escapeHtml(frq.promptIntro)}</p><p style="white-space:pre-line;">${escapeHtml(frq.promptBody)}</p><div class="prompt-task" style="white-space:pre-line;">${escapeHtml(frq.promptTask)}</div></div>`;
      } else {
        const idx = Number(activeTab.split("_")[1]);
        const src = frq.sources[idx];
        leftHtml += `<div class="source-box"><h3>${escapeHtml(src.label)}</h3><div class="source-citation">${escapeHtml(src.citation)}</div>${src.contentHtml}</div>`;
      }
    } else if (fid === "Q2") {
      leftHtml += `<div class="prompt-card-box"><h3>${escapeHtml(frq.promptTitle)}</h3><p class="muted">${escapeHtml(frq.promptIntro)}</p><div class="prompt-task" style="white-space:pre-line;">${escapeHtml(frq.promptTask)}</div></div><hr style="margin:18px 0;border:none;border-top:1px solid var(--border);"/><div class="passage-header"><p class="passage-attr">${escapeHtml(frq.passageAttribution)}</p></div><div class="passage-body">`;
      frq.passageParagraphs.forEach((p, i) => {
        leftHtml += `<p class="frq-para"><span class="para-tag">[¶${i + 1}]</span>${escapeHtml(p)}</p>`;
      });
      leftHtml += `</div>`;
    } else {
      leftHtml += `<div class="prompt-card-box"><h3>${escapeHtml(frq.promptTitle)}</h3><p class="muted">${escapeHtml(frq.promptIntro)}</p><p style="white-space:pre-line;">${escapeHtml(frq.promptBody)}</p><div class="prompt-task" style="white-space:pre-line;">${escapeHtml(frq.promptTask)}</div></div>`;
    }

    $("leftPaneContent").innerHTML = applyHighlightsToHtml(leftHtml, currentScopeKey());
    document.querySelectorAll(".source-tab").forEach((btn) => {
      btn.onclick = () => {
        state.activeSourceTab.Q1 = btn.dataset.stab;
        saveState();
        renderFrqView();
      };
    });

    const curText = state.essays[fid] || "";
    const curNotes = state.scratchpads[fid] || "";
    $("rightPaneContent").innerHTML = `
      <div class="frq-editor-wrap">
        <div class="editor-meta">
          <strong>${escapeHtml(frq.title)} — Response</strong>
          <div class="editor-meta-right">
            <span>Word count: <strong id="liveWordCount">${wordCount(curText)}</strong></span>
            <button id="frqWorkspaceAiGradeBtn" class="btn btn-small btn-ai-grade" type="button">✦ AI 实时批改 / AP Reader</button>
          </div>
        </div>
        <textarea id="essayEditor" class="essay-textarea" placeholder="Write your ${escapeHtml(frq.type)} essay here...">${escapeHtml(curText)}</textarea>
        <details class="scratchpad-box">
          <summary>Outline / Scratchpad (not graded — study aid)</summary>
          <textarea id="scratchpadEditor" rows="3" placeholder="Jot SOAPSTone, thesis draft, or source grouping...">${escapeHtml(curNotes)}</textarea>
        </details>
      </div>
    `;

    $("frqWorkspaceAiGradeBtn").onclick = () => openAiGradeModal(fid);

    $("essayEditor").oninput = (e) => {
      state.essays[fid] = e.target.value;
      $("liveWordCount").textContent = String(wordCount(e.target.value));
      saveState();
      const activeBtn = document.querySelector(`.frq-tab-btn[data-fidx="${state.frqIndex}"]`);
      if (activeBtn) activeBtn.textContent = `${frq.title} (${wordCount(e.target.value)} w)`;
    };
    $("scratchpadEditor").oninput = (e) => {
      state.scratchpads[fid] = e.target.value;
      saveState();
    };

    $("navigatorTriggerBtn").textContent = `${fid} (${state.frqIndex + 1} of ${state.frqQueue.length}) ▲`;
    $("prevBtn").disabled = state.frqIndex === 0;
    const isLast = state.frqIndex === state.frqQueue.length - 1;
    $("nextBtn").classList.toggle("hidden", isLast);
    $("finishSectionBtn").classList.toggle("hidden", !isLast);
    $("finishSectionBtn").textContent = "Finish & Score Exam →";
  }

  function renderExamView() {
    if (!state) return;
    populateExamDropdown($("topbarExamSelect"));
    $("bottomStudentName").textContent = state.studentName;
    $("annotateToggleBtn").classList.toggle("active", state.annotateMode);
    $("annotateBar").classList.toggle("hidden", !state.annotateMode);
    $("lineFocusToggleBtn").classList.toggle("active", state.lineFocus);
    $("lineFocusGuide").classList.toggle("hidden", !state.lineFocus);
    renderNotesBadge();
    renderTimer();

    if (state.phase === "mcq") {
      showScreen("examScreen");
      renderMcqView();
    } else if (state.phase === "checkwork") {
      showScreen("checkWorkScreen");
      renderCheckWork();
    } else if (state.phase === "break") {
      showScreen("breakScreen");
      $("breakTimerDisplay").textContent = formatClock(state.breakSecondsRemaining);
    } else if (state.phase === "frq") {
      showScreen("examScreen");
      renderFrqView();
    } else if (state.phase === "results") {
      showScreen("resultsScreen");
      renderResults();
    }
  }

  /* -------- Check Your Work & Transitions -------- */
  function renderCheckWork() {
    const ex = getExam();
    const mcqTotal = ex.mcqs.length;
    const answeredCount = Object.keys(state.answers).length;
    const flaggedCount = Object.values(state.flagged).filter(Boolean).length;
    $("checkWorkSummary").textContent = `Answered: ${answeredCount} / ${mcqTotal} · Unanswered: ${mcqTotal - answeredCount} · Marked for Review: ${flaggedCount}`;
    $("checkWorkGrid").innerHTML = ex.mcqs.map((q, idx) => {
      const cls = [
        "qtile",
        state.answers[q.number] ? "answered" : "",
        state.flagged[q.number] ? "flagged" : ""
      ].filter(Boolean).join(" ");
      return `<button type="button" class="${cls}" data-qidx="${idx}">${q.number}</button>`;
    }).join("");
    $("checkWorkGrid").querySelectorAll(".qtile").forEach((b) => {
      b.onclick = () => {
        state.mcqIndex = Number(b.dataset.qidx);
        state.phase = "mcq";
        saveState();
        renderExamView();
      };
    });
  }

  function submitMcqSection(autoTimedOut) {
    const mcqTotal = getExam().mcqs.length;
    if (!autoTimedOut) {
      const unanswered = mcqTotal - Object.keys(state.answers).length;
      if (unanswered > 0 && !confirm(`You still have ${unanswered} unanswered question(s). Submit Section I anyway?`)) {
        return;
      }
    }
    if (state.mode === "mcq") {
      finishEntireExam(autoTimedOut);
    } else if (state.mode === "full") {
      state.phase = "break";
      state.breakSecondsRemaining = 10 * 60;
      saveState();
      renderExamView();
    } else {
      beginSectionII();
    }
  }

  function beginSectionII() {
    state.phase = "frq";
    state.frqIndex = 0;
    if (state.mode === "full") state.secondsRemaining = 135 * 60;
    saveState();
    renderExamView();
  }

  function finishEntireExam(autoTimedOut) {
    if (!autoTimedOut && state.phase === "frq") {
      if (!confirm("Finish the exam and view your score report, explanations, and teaching models?")) return;
    }
    state.phase = "results";
    state.finishedAt = new Date().toISOString();
    stopTimer();
    saveState();
    renderExamView();
  }

  /* -------- Scoring & Results -------- */
  function computeMcqStats() {
    const ex = getExam();
    let correct = 0;
    let answered = 0;
    let skipped = 0;
    const bySkill = {};
    ex.skillCategories.forEach((sc) => {
      bySkill[sc.tag] = { ...sc, correct: 0, answered: 0, total: 0 };
    });

    ex.mcqs.forEach((q) => {
      const st = state.answers[q.number] || "";
      const bucket = bySkill[q.skillTag];
      if (bucket) bucket.total += 1;
      if (!st) {
        skipped += 1;
      } else {
        answered += 1;
        if (bucket) bucket.answered += 1;
        if (st === q.answer) {
          correct += 1;
          if (bucket) bucket.correct += 1;
        }
      }
    });
    const accuracy = answered ? Math.round((100 * correct) / answered) : 0;
    return { correct, answered, skipped, accuracy, total: ex.mcqs.length, bySkill };
  }

  function predictApScore(mcqScaled45, frqRaw) {
    const ex = getExam();
    const comp = (mcqScaled45 / 45) * 45 + (frqRaw / 18) * 55;
    const bandFor = (c) => {
      if (c >= ex.cutoffs["5"]) return 5;
      if (c >= ex.cutoffs["4"]) return 4;
      if (c >= ex.cutoffs["3"]) return 3;
      if (c >= ex.cutoffs["2"]) return 2;
      return 1;
    };
    const band = bandFor(comp);
    const lo = bandFor((Math.max(0, mcqScaled45 - 3) / 45) * 45 + (Math.max(0, frqRaw - 1.5) / 18) * 55);
    const hi = bandFor((Math.min(45, mcqScaled45 + 3) / 45) * 45 + (Math.min(18, frqRaw + 1.5) / 18) * 55);
    return { comp: Math.round(comp), band, lo, hi };
  }

  function updateApScoreDisplay() {
    const ex = getExam();
    const mcq = computeMcqStats();
    const hasMcqAttempt = ex.mcqs.length > 0 && state.mode !== "frq" && state.mode !== "single_frq";
    const frqTotals = ["Q1", "Q2", "Q3"].map((id) => {
      const s = state.selfScores[id];
      return Number(s.A) + Number(s.B) + Number(s.C);
    });
    const frqRaw = frqTotals.reduce((a, b) => a + b, 0);
    const mcqScaled45 = hasMcqAttempt ? (mcq.correct / ex.mcqs.length) * 45 : (frqRaw / 18) * 45;
    const pred = predictApScore(mcqScaled45, frqRaw);

    $("apBandDisplay").textContent = `${pred.band} / 5`;
    $("apCompositeDisplay").textContent = hasMcqAttempt
      ? `Composite ≈ ${pred.comp} / 100 (MCQ ${mcq.correct}/${ex.mcqs.length} · FRQ ${frqRaw}/18)`
      : `FRQ-Based Composite ≈ ${pred.comp} / 100 (FRQ ${frqRaw}/18)`;
    $("apRangeDisplay").textContent = `Plausible range: ${pred.lo}–${pred.hi}`;
    $("apDisclaimer").textContent = "Estimate only (cut points: 5≥70, 4≥56, 3≥42, 2≥31). College Board does not publish official cut scores. Set your FRQ self-scores below or submit to the Tutor Agent for 3-pass official grading.";
  }

  function renderResults() {
    const ex = getExam();
    const stats = computeMcqStats();
    const hasMcq = ex.mcqs.length > 0 && state.mode !== "frq" && state.mode !== "single_frq";

    $("resultsTitle").textContent = `${ex.title} — Exam Report & Review`;
    $("resultsSubtitle").textContent = `${state.studentName} · Mode: ${state.mode} · Completed ${new Date(state.finishedAt || Date.now()).toLocaleString()}`;

    if (hasMcq) {
      $("resMcqScore").textContent = `${stats.correct} / ${stats.answered}`;
      $("resMcqAccuracy").textContent = `Accuracy on answered: ${stats.accuracy}% (out of ${stats.total} total questions)`;
      $("resMcqSkipped").textContent = `Skipped (unanswered — excluded from accuracy): ${stats.skipped}`;
      $("resMcqTime").textContent = `Time used: ${formatClock(state.elapsedMcqSec)}`;
    } else {
      $("resMcqScore").textContent = ex.mcqs.length === 0 ? "FRQ-Only Release" : "N/A";
      $("resMcqAccuracy").textContent = ex.mcqs.length === 0
        ? "This official College Board release contains only Section II (Q1–Q3)."
        : "Section I not included in this session.";
      $("resMcqSkipped").textContent = "";
      $("resMcqTime").textContent = `Section II time used: ${formatClock(state.elapsedFrqSec)}`;
    }

    $("frqSelfScoreGrid").innerHTML = state.frqQueue.map((fid) => {
      const s = state.selfScores[fid];
      const tot = Number(s.A) + Number(s.B) + Number(s.C);
      const opts = (n, cur) => Array.from({ length: n + 1 }, (_, i) => `<option value="${i}"${Number(cur) === i ? " selected" : ""}>${i}</option>`).join("");
      return `
        <div class="selfscore-box">
          <h4>${fid} (Total: <span id="ssTotal_${fid}">${tot}</span>/6) · ${wordCount(state.essays[fid])} words</h4>
          <div class="row-selects">
            <label>Row A <select data-fid="${fid}" data-row="A">${opts(1, s.A)}</select></label>
            <label>Row B <select data-fid="${fid}" data-row="B">${opts(4, s.B)}</select></label>
            <label>Row C <select data-fid="${fid}" data-row="C">${opts(1, s.C)}</select></label>
          </div>
        </div>`;
    }).join("");

    $("frqSelfScoreGrid").querySelectorAll("select").forEach((sel) => {
      sel.onchange = () => {
        const { fid, row } = sel.dataset;
        state.selfScores[fid][row] = Number(sel.value);
        const s = state.selfScores[fid];
        $("ssTotal_" + fid).textContent = String(s.A + s.B + s.C);
        saveState();
        updateApScoreDisplay();
        refreshExportPreview();
      };
    });

    updateApScoreDisplay();

    $("skillBreakdownCard").classList.toggle("hidden", ex.mcqs.length === 0);
    $("skillBreakdownContainer").innerHTML = Object.values(stats.bySkill).filter((sk) => sk.total > 0).map((sk) => {
      const pct = sk.answered ? Math.round((100 * sk.correct) / sk.answered) : 0;
      const label = sk.answered ? `${sk.correct}/${sk.answered} (${pct}%)` : `0/${sk.total} ans`;
      return `
        <div class="skill-row">
          <span>${escapeHtml(sk.name)}</span>
          <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
          <strong>${label}</strong>
        </div>`;
    }).join("");

    const allPill = document.querySelector('#mcqFilterBar .fpill[data-filter="all"]');
    if (allPill) allPill.textContent = `All (${ex.mcqs.length})`;

    const skSel = $("mcqSkillFilter");
    skSel.innerHTML = `<option value="all">All 8 CED Skills</option>` +
      ex.skillCategories.map((sc) => `<option value="${sc.tag}">${escapeHtml(sc.name)}</option>`).join("");
    skSel.onchange = renderMcqReviewList;
    document.querySelectorAll("#mcqFilterBar .fpill").forEach((p) => {
      p.onclick = () => {
        document.querySelectorAll("#mcqFilterBar .fpill").forEach((x) => x.classList.remove("active"));
        p.classList.add("active");
        renderMcqReviewList();
      };
    });
    renderMcqReviewList();
    renderFrqReviewTab(state.frqQueue[0]);
    refreshExportPreview();
  }

  function renderMcqReviewList() {
    const ex = getExam();
    if (!ex.mcqs.length) {
      $("mcqReviewList").innerHTML = `<div class="card"><p class="muted">No MCQ section in this official FRQ-only release. Open <strong>FRQ Review &amp; Models</strong> to view prompt analyses, official sample dissections, and 6/6 Teaching Models.</p></div>`;
      return;
    }
    const filter = document.querySelector("#mcqFilterBar .fpill.active")?.dataset.filter || "all";
    const skillFilter = $("mcqSkillFilter").value;
    const list = ex.mcqs.filter((q) => {
      const ans = state.answers[q.number] || "";
      if (filter === "wrong" && (!ans || ans === q.answer)) return false;
      if (filter === "skipped" && ans) return false;
      if (filter === "flagged" && !state.flagged[q.number]) return false;
      if (skillFilter !== "all" && q.skillTag !== skillFilter) return false;
      return true;
    });

    if (!list.length) {
      $("mcqReviewList").innerHTML = `<div class="card"><p class="muted">No questions match this filter.</p></div>`;
      return;
    }

    $("mcqReviewList").innerHTML = list.map((q) => {
      const stu = state.answers[q.number] || "";
      const statusBadge = !stu
        ? `<span class="pill pill-amber">⏭ Skipped (Answer: ${q.answer})</span>`
        : stu === q.answer
          ? `<span class="pill pill-green">✅ Correct (${stu})</span>`
          : `<span class="pill pill-red">❌ Incorrect (Yours: ${stu} · Correct: ${q.answer})</span>`;
      const exps = ["A", "B", "C", "D", "E"].map((L) => {
        const cls = L === q.answer ? "is-correct" : (L === stu && stu !== q.answer ? "is-chosen-wrong" : "");
        return `<li class="${cls}"><strong>${L}.</strong> ${escapeHtml(q.choices[L])}<br/><span class="muted">${escapeHtml(q.explanations[L])}</span></li>`;
      }).join("");
      return `
        <div class="mcq-rev-item">
          <div class="mcq-rev-head">
            <div><strong>Question ${q.number}</strong> · <span class="pill pill-soft">${escapeHtml(q.skillLabel)} (${q.skillTag})</span></div>
            ${statusBadge}
          </div>
          <p>${escapeHtml(q.stem)}</p>
          <ul class="exp-list">${exps}</ul>
          <div class="zh-note"><strong>中文要点：</strong>${escapeHtml(q.zhNote)}</div>
        </div>`;
    }).join("");
  }

  function renderFrqReviewTab(activeFid) {
    const ex = getExam();
    $("frqReviewTabs").innerHTML = ex.frqs.map((f) => {
      return `<button type="button" class="frq-tab-btn${f.id === activeFid ? " active" : ""}" data-rfid="${f.id}">${escapeHtml(f.title)}</button>`;
    }).join("");
    $("frqReviewTabs").querySelectorAll("button").forEach((b) => {
      b.onclick = () => renderFrqReviewTab(b.dataset.rfid);
    });

    const frq = ex.frqs.find((f) => f.id === activeFid);
    const essay = state.essays[activeFid] || "";
    const s = state.selfScores[activeFid];
    $("frqReviewBody").innerHTML = `
      <div class="card">
        <div class="frq-review-head">
          <h3>${escapeHtml(frq.title)} — Your Response (${wordCount(essay)} words · Self-score: A${s.A} B${s.B} C${s.C} = ${s.A + s.B + s.C}/6)</h3>
          <button id="frqReviewAiGradeBtn" class="btn btn-small btn-ai-grade" type="button">✦ AI 实时批改 / AP Reader</button>
        </div>
        <div class="essay-box">${essay ? escapeHtml(essay) : "<em class='muted'>(No essay written in this session.)</em>"}</div>
        <details class="model-details" open>
          <summary>Prompt Analysis, Scoring Traps &amp; Official Sample Notes (具体分析 + 中文要点)</summary>
          <div class="md-block">${escapeHtml(frq.analysis)}</div>
        </details>
        <details class="model-details">
          <summary>[Teaching Model — Study Only] Annotated 6/6 Sample Essay</summary>
          <div class="md-block">${escapeHtml(frq.modelEssay)}</div>
        </details>
      </div>`;
    $("frqReviewAiGradeBtn").onclick = () => openAiGradeModal(activeFid);
  }

  /* -------- Export for AP Lang Tutor Agent -------- */
  function buildSubmissionMarkdown() {
    const ex = getExam();
    const stats = computeMcqStats();
    const dateStr = new Date().toISOString().slice(0, 10);
    let mcqBlock = "";
    if (ex.mcqs.length > 0 && state.mode !== "frq" && state.mode !== "single_frq") {
      const wrongLines = ex.mcqs
        .filter((q) => state.answers[q.number] && state.answers[q.number] !== q.answer)
        .map((q) => `- Q${q.number} (${q.skillTag}): Student=${state.answers[q.number]}, Correct=${q.answer}`)
        .join("\n") || "- None";
      const skippedNums = ex.mcqs.filter((q) => !state.answers[q.number]).map((q) => "Q" + q.number).join(", ") || "None";
      mcqBlock = `## Section I: MCQ Summary
Type: MCQ
Prompt & sources: ${ex.id} (${ex.title}, Questions 1–${ex.mcqs.length})
Time used: ${Math.round(state.elapsedMcqSec / 60)} min
Score: ${stats.correct}/${stats.answered} answered (${stats.accuracy}%), Skipped: ${stats.skipped} (${skippedNums})
Request: 分析错题并写入 Error Log

Wrong items:
${wrongLines}
`;
    }

    const frqBlocks = state.frqQueue.map((fid) => {
      const frq = ex.frqs.find((f) => f.id === fid);
      const s = state.selfScores[fid];
      return `---\nType: ${fid}\nPrompt & sources: ${ex.id} (${ex.title} — ${frq.title})\nTime used: ${Math.round(state.elapsedFrqSec / 60)} min (total Section II)\nSelf-score (FRQ): A ${s.A}/1 B ${s.B}/4 C ${s.C}/1\nRequest: 批改 + 详细解答\n\nStudent answer/essay:\n${state.essays[fid] || "(not written)"}\n`;
    }).join("\n");

    return `# ${ex.title} — Submission
Student: ${state.studentName}
Exam ID: ${ex.id}
Date: ${dateStr}
Mode: ${state.mode}

${mcqBlock}
## Section II: FRQ Essays
${frqBlocks}`;
  }

  function refreshExportPreview() {
    $("exportPreview").value = buildSubmissionMarkdown();
  }

  function downloadFile(filename, content, mime) {
    const blob = new Blob([content], { type: mime });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  /* -------- AI AP Reader Grader (Tab 1: Instant Worker + Tab 2: GitHub Issue Backup) -------- */
  function normalizeWorkerUrl(raw) {
    const trimmed = String(raw || "").trim().replace(/\/+$/, "");
    if (!trimmed) return "";
    if (!/^https?:\/\//i.test(trimmed)) return "";
    return trimmed;
  }

  function stripHtmlToText(html) {
    return String(html || "")
      .replace(/<svg[\s\S]*?<\/svg>/gi, "\n[Visual/Chart Source]\n")
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|li|tr|h[1-6]|blockquote)>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'")
      .replace(/&mdash;/gi, "—")
      .replace(/&ndash;/gi, "–")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .replace(/[ \t]{2,}/g, " ")
      .trim();
  }

  function buildPromptContext(examObj, questionId) {
    const ex = examObj || getExam();
    const qid = ["Q1", "Q2", "Q3"].includes(questionId) ? questionId : "Q1";
    const frqs = (ex && Array.isArray(ex.frqs)) ? ex.frqs : [];
    const frq = frqs.find((f) => f && f.id === qid) || frqs[qid === "Q2" ? 1 : (qid === "Q3" ? 2 : 0)];
    if (!frq) return "";

    const parts = [];
    if (frq.promptTitle) parts.push(`### ${frq.promptTitle}`);
    if (frq.promptIntro) parts.push(frq.promptIntro);
    if (frq.promptBody) parts.push(frq.promptBody);
    if (frq.promptTask) parts.push(`TASK:\n${frq.promptTask}`);

    if (qid === "Q1" && Array.isArray(frq.sources) && frq.sources.length) {
      parts.push("\n### SYNTHESIS SOURCES");
      frq.sources.forEach((src) => {
        if (!src) return;
        const label = src.label || "Source";
        const citation = src.citation ? ` (${src.citation})` : "";
        const text = stripHtmlToText(src.contentHtml || src.text || "");
        parts.push(`\n--- ${label}${citation} ---\n${text}`);
      });
    } else if (qid === "Q2") {
      if (frq.passageAttribution) parts.push(`\nPASSAGE ATTRIBUTION:\n${frq.passageAttribution}`);
      if (Array.isArray(frq.passageParagraphs) && frq.passageParagraphs.length) {
        parts.push("\n### PASSAGE TEXT");
        frq.passageParagraphs.forEach((p, idx) => {
          parts.push(`[¶${idx + 1}] ${String(p || "").trim()}`);
        });
      }
    }

    const combined = parts.filter(Boolean).join("\n\n").trim();
    if (combined.length > PROMPT_CONTEXT_MAX_CHARS) {
      return combined.slice(0, PROMPT_CONTEXT_MAX_CHARS - 32).trimEnd() + "\n\n[... truncated for length ...]";
    }
    return combined;
  }

  function buildInstantGradePayload({ exam, examId, examTitle, question, scope, selfScore, essay }) {
    const ex = exam || getExam(examId);
    const cleanExamId = String(examId || (ex && ex.id) || activeExamId || "mock_exam_01").trim();
    const cleanExamTitle = String(examTitle || (ex && ex.title) || cleanExamId).trim();
    const cleanQuestion = ["Q1", "Q2", "Q3"].includes(question) ? question : "Q1";
    const cleanScope = scope === "Intro + BP1" ? "Intro + BP1" : "Full Essay";
    const cleanSelfScore = String(selfScore || "").trim() || "N/A";
    const verbatimEssay = String(essay ?? "");
    const promptContext = buildPromptContext(ex, cleanQuestion);

    return {
      exam_id: cleanExamId,
      exam_title: cleanExamTitle,
      question: cleanQuestion,
      scope: cleanScope,
      self_score: cleanSelfScore,
      essay: verbatimEssay,
      prompt_context: promptContext
    };
  }

  function buildAiGradeIssuePayload({ examId, examTitle, question, scope, selfScore, essay }) {
    const cleanExamId = String(examId || activeExamId || "mock_exam_01").trim();
    const cleanExamTitle = String(examTitle || cleanExamId).trim();
    const cleanQuestion = ["Q1", "Q2", "Q3"].includes(question) ? question : "Q1";
    const cleanScope = scope === "Intro + BP1" ? "Intro + BP1" : "Full Essay";
    const cleanSelfScore = String(selfScore || "").trim() || "N/A";
    const verbatimEssay = String(essay ?? "");

    const title = `[AP-GRADE] ${cleanExamId} | ${cleanQuestion} | ${cleanScope}`;
    const body = [
      "<!-- AP_LANG_SUBMISSION",
      `exam_id: ${cleanExamId}`,
      `question: ${cleanQuestion}`,
      `scope: ${cleanScope}`,
      `self_score: ${cleanSelfScore}`,
      "-->",
      "",
      "### Exam Metadata",
      `- **Exam:** ${cleanExamTitle}`,
      `- **Question:** ${cleanQuestion}`,
      `- **Scope:** ${cleanScope}`,
      `- **Self-Score:** ${cleanSelfScore}`,
      "",
      "### Student Essay",
      "```text",
      verbatimEssay,
      "```"
    ].join("\n");

    const fullParams = new URLSearchParams({
      labels: AI_GRADE_LABEL,
      title,
      body
    });
    const fullUrl = `${AI_GRADE_REPO_ISSUES_URL}?${fullParams.toString()}`;

    const shortParams = new URLSearchParams({
      labels: AI_GRADE_LABEL,
      title
    });
    const fallbackUrl = `${AI_GRADE_REPO_ISSUES_URL}?${shortParams.toString()}`;

    return {
      examId: cleanExamId,
      examTitle: cleanExamTitle,
      question: cleanQuestion,
      scope: cleanScope,
      selfScore: cleanSelfScore,
      title,
      body,
      fullUrl,
      fallbackUrl,
      exceedsUrlLimit: fullUrl.length > AI_GRADE_MAX_URL_LEN
    };
  }

  function computePassesSummary(passes) {
    if (!Array.isArray(passes) || !passes.length) {
      return { formatted: "N/A", consistent: false, label: "3-Pass: N/A" };
    }
    const tuples = passes.map((p) => {
      const a = p && p.A !== undefined ? p.A : "?";
      const b = p && p.B !== undefined ? p.B : "?";
      const c = p && p.C !== undefined ? p.C : "?";
      return `${a}-${b}-${c}`;
    });
    const allSame = tuples.every((t) => t === tuples[0]);
    return {
      formatted: tuples.join(" | "),
      consistent: allSame,
      label: `3-Pass: ${tuples.join(" / ")} (${allSame ? "100% 一致" : "中位数校准"})`
    };
  }

  function normalizeReportData(data) {
    const safe = (data && typeof data === "object") ? data : {};
    const meta = (safe.meta && typeof safe.meta === "object") ? safe.meta : {};
    const report = (safe.report && typeof safe.report === "object") ? safe.report : {};
    const rr = (report.row_reasoning && typeof report.row_reasoning === "object") ? report.row_reasoning : {};
    const fin = (report.final && typeof report.final === "object") ? report.final : {};

    const scoreA = fin.A !== undefined ? fin.A : (rr.A && rr.A.score !== undefined ? rr.A.score : "—");
    const scoreB = fin.B !== undefined ? fin.B : (rr.B && rr.B.score !== undefined ? rr.B.score : "—");
    const scoreC = fin.C !== undefined ? fin.C : (rr.C && rr.C.score !== undefined ? rr.C.score : "—");
    const total = fin.total !== undefined
      ? fin.total
      : (typeof scoreA === "number" && typeof scoreB === "number" && typeof scoreC === "number" ? scoreA + scoreB + scoreC : "—");

    return {
      modelUsed: safe.model_used || "Gemini AP Reader",
      meta: {
        exam_id: meta.exam_id || "—",
        exam_title: meta.exam_title || meta.exam_id || "AP Lang FRQ",
        question: meta.question || "Q1",
        scope: meta.scope || "Full Essay",
        word_count: meta.word_count !== undefined ? meta.word_count : "—",
        self_score: meta.self_score || "N/A",
        anchors_used: Array.isArray(meta.anchors_used) ? meta.anchors_used : []
      },
      report: {
        passes: Array.isArray(report.passes) ? report.passes : [],
        final: { A: scoreA, B: scoreB, C: scoreC, total },
        ap_band: report.ap_band || "—",
        summary_zh: report.summary_zh || "",
        row_reasoning: {
          A: (rr.A && typeof rr.A === "object") ? rr.A : null,
          B: (rr.B && typeof rr.B === "object") ? rr.B : null,
          C: (rr.C && typeof rr.C === "object") ? rr.C : null
        },
        paragraph_feedback: Array.isArray(report.paragraph_feedback) ? report.paragraph_feedback : [],
        mechanics_table: Array.isArray(report.mechanics_table) ? report.mechanics_table : [],
        rewrites: Array.isArray(report.rewrites) ? report.rewrites.slice(0, 3) : [],
        top_fixes: Array.isArray(report.top_fixes) ? report.top_fixes : [],
        gap_vs_official_sample: report.gap_vs_official_sample || null,
        next_practice_focus: report.next_practice_focus || null
      }
    };
  }

  function renderInstantReportHtml(rawData) {
    const norm = normalizeReportData(rawData);
    const { meta, report, modelUsed } = norm;
    const passInfo = computePassesSummary(report.passes);
    const anchorsList = report.gap_vs_official_sample && Array.isArray(report.gap_vs_official_sample.anchors) && report.gap_vs_official_sample.anchors.length
      ? report.gap_vs_official_sample.anchors
      : meta.anchors_used;

    const rowDefs = [
      { key: "A", title: "Row A — Thesis (论点)", max: 1 },
      { key: "B", title: "Row B — Evidence & Commentary (论据与分析)", max: 4 },
      { key: "C", title: "Row C — Sophistication (思维深度与修辞)", max: 1 }
    ];

    const rowCardsHtml = rowDefs.map((rd) => {
      const item = report.row_reasoning[rd.key];
      const sc = item && item.score !== undefined ? item.score : report.final[rd.key];
      if (!item) {
        return `<div class="ai-row-card"><div class="ai-row-head"><strong>${rd.title}</strong><span class="pill pill-navy">${escapeHtml(sc)} / ${rd.max}</span></div><p class="muted small-tip" style="margin:0;">No detailed reasoning returned for Row ${rd.key}.</p></div>`;
      }
      return `
        <div class="ai-row-card">
          <div class="ai-row-head">
            <strong>${rd.title}</strong>
            <span class="pill ${Number(sc) >= rd.max ? "pill-green" : (Number(sc) > 0 ? "pill-blue" : "pill-amber")}">${escapeHtml(sc)} / ${rd.max}</span>
          </div>
          ${item.quote ? `<blockquote class="ai-quote-box">“${escapeHtml(item.quote)}”</blockquote>` : ""}
          ${item.rule ? `<div class="ai-rule-line"><strong>Official Rule:</strong> ${escapeHtml(item.rule)}</div>` : ""}
          ${item.explanation_en ? `<p class="ai-bilingual-en">${escapeHtml(item.explanation_en)}</p>` : ""}
          ${item.explanation_zh ? `<p class="ai-bilingual-zh"><strong>中文点评：</strong>${escapeHtml(item.explanation_zh)}</p>` : ""}
        </div>`;
    }).join("");

    const paraHtml = report.paragraph_feedback.length
      ? `<div class="ai-section-card">
          <h4>Paragraph-by-Paragraph Feedback / 分段诊断</h4>
          <div class="ai-para-grid">
            ${report.paragraph_feedback.map((pf) => `
              <div class="ai-para-card">
                <strong>${escapeHtml(pf && pf.paragraph ? pf.paragraph : "Paragraph")}</strong>
                ${pf && pf.strengths ? `<div><span class="pill pill-green">亮点</span> ${escapeHtml(pf.strengths)}</div>` : ""}
                ${pf && pf.improvements ? `<div><span class="pill pill-amber">改进</span> ${escapeHtml(pf.improvements)}</div>` : ""}
              </div>`).join("")}
          </div>
        </div>`
      : "";

    const mechHtml = report.mechanics_table.length
      ? `<div class="ai-section-card">
          <h4>Mechanics &amp; Grammar Corrections / 语言与语法纠错</h4>
          <div class="ai-table-wrap">
            <table class="ai-mech-table">
              <thead><tr><th>Original (原文)</th><th>Correction (修改建议)</th><th>Rule / Explanation (语法要点)</th></tr></thead>
              <tbody>
                ${report.mechanics_table.map((m) => `
                  <tr>
                    <td class="ai-mech-orig">${escapeHtml(m && m.original)}</td>
                    <td class="ai-mech-fix">${escapeHtml(m && m.correction)}</td>
                    <td>${escapeHtml(m && m.rule)}</td>
                  </tr>`).join("")}
              </tbody>
            </table>
          </div>
        </div>`
      : "";

    const rewritesHtml = report.rewrites.length
      ? `<div class="ai-section-card">
          <h4>Sentence-Level Rewrites (Before → After) / 逐句升级示范</h4>
          <div class="ai-rewrites-list">
            ${report.rewrites.map((rw, idx) => `
              <div class="ai-rewrite-card">
                <strong>${escapeHtml((rw && rw.label) || `Rewrite #${idx + 1}`)}</strong>
                <div class="ai-rewrite-diff">
                  <div class="ai-rewrite-before"><span class="ai-rewrite-tag">Before (原文)</span>${escapeHtml(rw && rw.original)}</div>
                  <div class="ai-rewrite-after"><span class="ai-rewrite-tag">After (升级版)</span>${escapeHtml(rw && rw.improved)}</div>
                </div>
                ${rw && rw.why_zh ? `<p class="ai-bilingual-zh"><strong>中文解析：</strong>${escapeHtml(rw.why_zh)}</p>` : ""}
              </div>`).join("")}
          </div>
        </div>`
      : "";

    const fixesHtml = report.top_fixes.length
      ? `<div class="ai-section-card">
          <h4>Top High-ROI Fixes / 提分优先级建议</h4>
          <div class="ai-fixes-list">
            ${report.top_fixes.map((fx, idx) => `
              <div class="ai-fix-card">
                <div class="ai-fix-head">
                  <strong>${idx + 1}. ${escapeHtml(fx && fx.title ? fx.title : "Action Item")}</strong>
                  ${fx && fx.impact ? `<span class="pill pill-amber">${escapeHtml(fx.impact)}</span>` : ""}
                </div>
                ${fx && fx.detail_en ? `<p class="ai-bilingual-en">${escapeHtml(fx.detail_en)}</p>` : ""}
                ${fx && fx.detail_zh ? `<p class="ai-bilingual-zh">${escapeHtml(fx.detail_zh)}</p>` : ""}
              </div>`).join("")}
          </div>
        </div>`
      : "";

    let anchorHtml = "";
    const gap = report.gap_vs_official_sample;
    if (gap || anchorsList.length) {
      const gapEn = typeof gap === "string" ? gap : (gap && gap.comparison_en) || "";
      const gapZh = (gap && typeof gap === "object" && gap.comparison_zh) || "";
      anchorHtml = `
        <div class="ai-section-card">
          <h4>Official Sample Anchor Comparison / 官方样例对标</h4>
          ${anchorsList.length ? `<div class="ai-meta-pills">${anchorsList.map((a) => `<span class="pill pill-navy">${escapeHtml(a)}</span>`).join("")}</div>` : ""}
          ${gapEn ? `<p class="ai-bilingual-en">${escapeHtml(gapEn)}</p>` : ""}
          ${gapZh ? `<p class="ai-bilingual-zh">${escapeHtml(gapZh)}</p>` : ""}
        </div>`;
    }

    let focusHtml = "";
    const focus = report.next_practice_focus;
    if (focus) {
      const focusEn = typeof focus === "string" ? focus : (focus.en || "");
      const focusZh = typeof focus === "object" ? (focus.zh || "") : "";
      if (focusEn || focusZh) {
        focusHtml = `
          <div class="ai-focus-callout">
            <h4>🎯 Next Practice Focus / 下一步精练重点</h4>
            ${focusEn ? `<p class="ai-bilingual-en">${escapeHtml(focusEn)}</p>` : ""}
            ${focusZh ? `<p class="ai-bilingual-zh" style="background:rgba(255,255,255,0.75);">${escapeHtml(focusZh)}</p>` : ""}
          </div>`;
      }
    }

    return `
      <div class="ai-report-actions">
        <div class="ai-report-actions-left">
          <span>✅ AP Reader 诊断报告已生成</span>
          <span id="aiReportActionStatus" class="copy-status"></span>
        </div>
        <div class="ai-report-actions-right">
          <button id="aiReportPrintBtn" class="btn btn-small btn-primary" type="button">🖨️ 打印 / 保存批改 PDF</button>
          <button id="aiReportCopyMdBtn" class="btn btn-small btn-outline" type="button">📋 复制 Markdown 报告</button>
        </div>
      </div>

      <div class="ai-hero-grid">
        <div class="ai-hero-card ai-hero-total">
          <span class="ai-hero-label">Final AP Score</span>
          <div class="ai-hero-score">${escapeHtml(report.final.total)} / 6</div>
          <span class="ai-hero-sub">AP Band: ${escapeHtml(report.ap_band)}</span>
        </div>
        <div class="ai-hero-card">
          <span class="ai-hero-label">Row A · Thesis</span>
          <div class="ai-hero-score">${escapeHtml(report.final.A)} / 1</div>
          <span class="ai-hero-sub">Defensible Claim</span>
        </div>
        <div class="ai-hero-card">
          <span class="ai-hero-label">Row B · Evidence</span>
          <div class="ai-hero-score">${escapeHtml(report.final.B)} / 4</div>
          <span class="ai-hero-sub">Evidence &amp; Commentary</span>
        </div>
        <div class="ai-hero-card">
          <span class="ai-hero-label">Row C · Sophistication</span>
          <div class="ai-hero-score">${escapeHtml(report.final.C)} / 1</div>
          <span class="ai-hero-sub">Complexity &amp; Style</span>
        </div>
      </div>

      <div class="ai-meta-pills">
        <span class="pill ${passInfo.consistent ? "pill-green" : "pill-amber"}">${escapeHtml(passInfo.label)}</span>
        <span class="pill pill-blue">${escapeHtml(meta.question)} · ${escapeHtml(meta.scope)}</span>
        <span class="pill pill-soft">${escapeHtml(meta.word_count)} words</span>
        <span class="pill pill-soft">Self-Score: ${escapeHtml(meta.self_score)}</span>
        <span class="pill pill-navy">Model: ${escapeHtml(modelUsed)}</span>
      </div>

      ${report.summary_zh ? `
        <div class="ai-section-card ai-summary-card">
          <h4>Executive Summary / 总体评价（中文）</h4>
          <p class="ai-summary-text">${escapeHtml(report.summary_zh)}</p>
        </div>` : ""}

      <div class="ai-section-card">
        <h4>Row-by-Row Official Rubric Reasoning / 分项评分依据</h4>
        <div class="ai-row-list">${rowCardsHtml}</div>
      </div>

      ${paraHtml}
      ${mechHtml}
      ${rewritesHtml}
      ${fixesHtml}
      ${anchorHtml}
      ${focusHtml}
    `;
  }

  function buildReportMarkdown(rawData) {
    const norm = normalizeReportData(rawData);
    const { meta, report, modelUsed } = norm;
    const passInfo = computePassesSummary(report.passes);
    const lines = [
      `# AP English Language — AI AP Reader Diagnostic Report`,
      `- **Exam:** ${meta.exam_title} (\`${meta.exam_id}\`)`,
      `- **Question:** ${meta.question} | **Scope:** ${meta.scope} | **Word Count:** ${meta.word_count}`,
      `- **Self-Score:** ${meta.self_score} | **Model:** ${modelUsed}`,
      `- **Final Score:** **${report.final.total} / 6** (Row A: ${report.final.A}/1 · Row B: ${report.final.B}/4 · Row C: ${report.final.C}/1)`,
      `- **3-Pass Calibration:** ${passInfo.label}`,
      `- **AP Band:** ${report.ap_band}`,
      ""
    ];

    if (report.summary_zh) {
      lines.push("## Executive Summary (中文总评)", report.summary_zh, "");
    }

    lines.push("## Row-by-Row Reasoning");
    ["A", "B", "C"].forEach((k) => {
      const item = report.row_reasoning[k];
      const max = k === "B" ? 4 : 1;
      const sc = item && item.score !== undefined ? item.score : report.final[k];
      lines.push(`### Row ${k}: ${sc}/${max}`);
      if (item) {
        if (item.quote) lines.push(`> "${item.quote}"`);
        if (item.rule) lines.push(`- **Rule:** ${item.rule}`);
        if (item.explanation_en) lines.push(`- **EN:** ${item.explanation_en}`);
        if (item.explanation_zh) lines.push(`- **中文:** ${item.explanation_zh}`);
      }
      lines.push("");
    });

    if (report.paragraph_feedback.length) {
      lines.push("## Paragraph Feedback");
      report.paragraph_feedback.forEach((pf) => {
        lines.push(`- **${(pf && pf.paragraph) || "Paragraph"}**: 亮点: ${(pf && pf.strengths) || "—"} | 改进: ${(pf && pf.improvements) || "—"}`);
      });
      lines.push("");
    }

    if (report.mechanics_table.length) {
      lines.push("## Mechanics & Grammar Corrections", "| Original | Correction | Rule |", "| --- | --- | --- |");
      report.mechanics_table.forEach((m) => {
        const cleanCell = (v) => String(v || "").replace(/\|/g, "\\|").replace(/\n/g, " ");
        lines.push(`| ${cleanCell(m && m.original)} | ${cleanCell(m && m.correction)} | ${cleanCell(m && m.rule)} |`);
      });
      lines.push("");
    }

    if (report.rewrites.length) {
      lines.push("## Sentence-Level Rewrites");
      report.rewrites.forEach((rw, idx) => {
        lines.push(`### ${(rw && rw.label) || `Rewrite #${idx + 1}`}`);
        lines.push(`- **Before:** ${(rw && rw.original) || ""}`);
        lines.push(`- **After:** ${(rw && rw.improved) || ""}`);
        if (rw && rw.why_zh) lines.push(`- **中文解析:** ${rw.why_zh}`);
        lines.push("");
      });
    }

    if (report.top_fixes.length) {
      lines.push("## Top High-ROI Fixes");
      report.top_fixes.forEach((fx, idx) => {
        lines.push(`${idx + 1}. **${(fx && fx.title) || "Fix"}**${fx && fx.impact ? ` (${fx.impact})` : ""}`);
        if (fx && fx.detail_en) lines.push(`   - EN: ${fx.detail_en}`);
        if (fx && fx.detail_zh) lines.push(`   - 中文: ${fx.detail_zh}`);
      });
      lines.push("");
    }

    const gap = report.gap_vs_official_sample;
    if (gap) {
      lines.push("## Official Sample Anchor Comparison");
      if (gap.anchors && gap.anchors.length) lines.push(`- **Anchors:** ${gap.anchors.join(", ")}`);
      if (typeof gap === "string") lines.push(gap);
      else {
        if (gap.comparison_en) lines.push(`- **EN:** ${gap.comparison_en}`);
        if (gap.comparison_zh) lines.push(`- **中文:** ${gap.comparison_zh}`);
      }
      lines.push("");
    }

    const focus = report.next_practice_focus;
    if (focus) {
      lines.push("## Next Practice Focus");
      if (typeof focus === "string") lines.push(focus);
      else {
        if (focus.en) lines.push(`- **EN:** ${focus.en}`);
        if (focus.zh) lines.push(`- **中文:** ${focus.zh}`);
      }
      lines.push("");
    }

    return lines.join("\n").trim() + "\n";
  }

  function buildPrintableReportHtml(rawData, essayText) {
    const norm = normalizeReportData(rawData);
    const { meta, report } = norm;
    const reportInner = renderInstantReportHtml(rawData)
      .replace(/<div class="ai-report-actions">[\s\S]*?<\/div>\s*<\/div>/, "");
    const dateStr = new Date().toLocaleString();
    const essaySection = essayText
      ? `<section class="print-essay-block"><h3>Student Essay (${wordCount(essayText)} words)</h3><div class="print-essay-text">${escapeHtml(essayText)}</div></section>`
      : "";

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>AP Lang AI Reader Report — ${escapeHtml(meta.exam_id)} ${escapeHtml(meta.question)} (${escapeHtml(report.final.total)}/6)</title>
  <style>
    @page { size: A4; margin: 14mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif; color: #1c2430; background: #fff; font-size: 12.5px; line-height: 1.55; }
    .print-header { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #1b2a4a; padding-bottom: 10px; margin-bottom: 14px; }
    .print-header h1 { margin: 0; font-size: 18px; color: #1b2a4a; }
    .print-sub { font-size: 11.5px; color: #5a6678; margin-top: 3px; }
    .ai-report-actions { display: none !important; }
    .ai-hero-grid { display: grid; grid-template-columns: 1.35fr repeat(3, 1fr); gap: 8px; margin-bottom: 10px; }
    .ai-hero-card { border: 1px solid #d5dce6; border-radius: 7px; padding: 10px 12px; }
    .ai-hero-total { background: #1b2a4a; color: #fff; border-color: #1b2a4a; }
    .ai-hero-label { font-size: 10px; font-weight: 700; text-transform: uppercase; color: #5a6678; display: block; }
    .ai-hero-total .ai-hero-label, .ai-hero-total .ai-hero-sub { color: #d5e2f7; }
    .ai-hero-score { font-size: 22px; font-weight: 800; color: #1b2a4a; margin: 2px 0; }
    .ai-hero-total .ai-hero-score { color: #fff; }
    .ai-hero-sub { font-size: 11px; color: #5a6678; }
    .ai-meta-pills { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 12px; }
    .pill { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 10.5px; font-weight: 700; background: #eef1f5; color: #1b2a4a; }
    .pill-green { background: #e7f7ef; color: #18794e; }
    .pill-blue { background: #e7f1fb; color: #004b87; }
    .pill-amber { background: #fff5e5; color: #b25e09; }
    .pill-navy { background: #e3e7f2; color: #1b2a4a; }
    .ai-section-card { border: 1px solid #d5dce6; border-radius: 7px; padding: 11px 13px; margin-bottom: 10px; break-inside: avoid; }
    .ai-section-card h4 { margin: 0 0 8px; font-size: 13.5px; color: #1b2a4a; }
    .ai-summary-card { background: #f6f9ff; border-color: #c9dbf2; }
    .ai-summary-text, .ai-bilingual-en, .ai-bilingual-zh { margin: 4px 0; }
    .ai-bilingual-zh { background: #f5f8fd; padding: 6px 9px; border-radius: 5px; color: #1b2a4a; }
    .ai-row-list, .ai-rewrites-list, .ai-fixes-list { display: flex; flex-direction: column; gap: 8px; }
    .ai-row-card, .ai-rewrite-card, .ai-fix-card, .ai-para-card { border: 1px solid #d5dce6; border-radius: 6px; padding: 9px 11px; break-inside: avoid; }
    .ai-row-head, .ai-fix-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 4px; }
    .ai-quote-box { margin: 4px 0; padding: 6px 10px; border-left: 3px solid #004b87; background: #f2f6fc; font-family: Georgia, serif; font-style: italic; }
    .ai-rule-line { font-size: 11px; color: #5a6678; }
    .ai-para-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
    .ai-mech-table { width: 100%; border-collapse: collapse; font-size: 11.5px; }
    .ai-mech-table th, .ai-mech-table td { border: 1px solid #d5dce6; padding: 6px 8px; text-align: left; vertical-align: top; }
    .ai-mech-table th { background: #f2f5fa; color: #1b2a4a; }
    .ai-mech-orig { color: #b42318; background: #fff7f7; }
    .ai-mech-fix { color: #18794e; background: #f4fbf7; }
    .ai-rewrite-diff { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin: 5px 0; }
    .ai-rewrite-before { background: #fdecec; border: 1px solid #f4c6c3; padding: 7px 9px; border-radius: 5px; font-family: Georgia, serif; }
    .ai-rewrite-after { background: #e7f7ef; border: 1px solid #b3e2c7; padding: 7px 9px; border-radius: 5px; font-family: Georgia, serif; }
    .ai-rewrite-tag { display: block; font-family: sans-serif; font-size: 10px; font-weight: 700; text-transform: uppercase; margin-bottom: 3px; }
    .ai-fix-card { border-left: 4px solid #f4b400; background: #fffdf7; }
    .ai-focus-callout { background: #eef6ff; border: 1.5px solid #9dc0ee; border-radius: 7px; padding: 11px 13px; margin-bottom: 10px; break-inside: avoid; }
    .ai-focus-callout h4 { margin: 0 0 6px; color: #1b2a4a; }
    .print-essay-block { margin-top: 14px; border-top: 1.5px solid #d5dce6; padding-top: 10px; page-break-before: auto; }
    .print-essay-block h3 { margin: 0 0 8px; font-size: 13.5px; color: #1b2a4a; }
    .print-essay-text { white-space: pre-wrap; font-family: Georgia, serif; font-size: 12px; line-height: 1.6; background: #fafbfd; border: 1px solid #d5dce6; border-radius: 6px; padding: 10px 12px; }
  </style>
</head>
<body>
  <header class="print-header">
    <div>
      <h1>AP English Language — AI AP Reader Diagnostic Report</h1>
      <div class="print-sub">${escapeHtml(meta.exam_title)} · ${escapeHtml(meta.question)} (${escapeHtml(meta.scope)}) · Generated ${escapeHtml(dateStr)}</div>
    </div>
    <div class="print-sub">${escapeHtml((state && state.studentName) || "AP Student")}</div>
  </header>
  ${reportInner}
  ${essaySection}
</body>
</html>`;
  }

  window.AP_LANG_AI_GRADER = {
    ISSUE_BASE_URL: AI_GRADE_REPO_ISSUES_URL,
    LABEL: AI_GRADE_LABEL,
    MAX_URL_LENGTH: AI_GRADE_MAX_URL_LEN,
    DEFAULT_WORKER_URL,
    buildIssuePayload: buildAiGradeIssuePayload,
    normalizeWorkerUrl,
    buildPromptContext,
    buildInstantGradePayload,
    renderInstantReportHtml,
    buildReportMarkdown,
    buildPrintableReportHtml
  };

  /* -------- Worker Config Persistence (Public-Device Safe) -------- */
  function isPublicDeviceChecked() {
    const el = $("aiWorkerPublicDevice");
    if (el) return Boolean(el.checked);
    try {
      return localStorage.getItem(WORKER_PUBLIC_DEVICE_KEY) === "1";
    } catch (_) {
      return false;
    }
  }

  function getSavedWorkerUrl() {
    try {
      const saved = normalizeWorkerUrl(localStorage.getItem(WORKER_URL_KEY) || "");
      return saved || DEFAULT_WORKER_URL;
    } catch (_) {
      return DEFAULT_WORKER_URL;
    }
  }

  function getSavedWorkerPasscode() {
    if (inMemoryWorkerPasscode) return inMemoryWorkerPasscode;
    try {
      const sess = sessionStorage.getItem(WORKER_PASSCODE_SESSION_KEY);
      if (sess) return sess;
    } catch (_) {}
    if (isPublicDeviceChecked()) return "";
    try {
      return localStorage.getItem(WORKER_PASSCODE_KEY) || "";
    } catch (_) {
      return "";
    }
  }

  function persistWorkerSettingsFromInputs() {
    const rawUrl = ($("aiWorkerUrl") && $("aiWorkerUrl").value) || "";
    const normalized = normalizeWorkerUrl(rawUrl);
    const passcode = ($("aiWorkerPasscode") && $("aiWorkerPasscode").value) || "";
    const publicDevice = isPublicDeviceChecked();

    inMemoryWorkerPasscode = passcode;
    try {
      if (normalized) localStorage.setItem(WORKER_URL_KEY, normalized);
      else localStorage.removeItem(WORKER_URL_KEY);
    } catch (_) {}

    try {
      localStorage.setItem(WORKER_PUBLIC_DEVICE_KEY, publicDevice ? "1" : "0");
    } catch (_) {}

    try {
      if (passcode) sessionStorage.setItem(WORKER_PASSCODE_SESSION_KEY, passcode);
      else sessionStorage.removeItem(WORKER_PASSCODE_SESSION_KEY);
    } catch (_) {}

    try {
      if (publicDevice || !passcode) {
        localStorage.removeItem(WORKER_PASSCODE_KEY);
      } else {
        localStorage.setItem(WORKER_PASSCODE_KEY, passcode);
      }
    } catch (_) {}

    updateWorkerSettingsBarUi();
  }

  function updateWorkerSettingsBarUi() {
    const box = $("aiWorkerSettingsBox");
    const formWrap = $("aiWorkerFormWrap");
    const toggleBtn = $("aiWorkerToggleBtn");
    const statusText = $("aiWorkerStatusText");
    const dot = box ? box.querySelector(".ai-status-dot") : null;
    if (!box || !formWrap || !toggleBtn || !statusText) return;

    const url = normalizeWorkerUrl(($("aiWorkerUrl") && $("aiWorkerUrl").value) || getSavedWorkerUrl());
    const passcode = ($("aiWorkerPasscode") && $("aiWorkerPasscode").value) || getSavedWorkerPasscode();
    const hasUrl = Boolean(url);
    const hasPasscode = Boolean(passcode);
    let hostLabel = "";
    if (hasUrl) {
      try {
        hostLabel = new URL(url).host;
      } catch (_) {
        hostLabel = url;
      }
    }

    if (dot) {
      dot.classList.toggle("dot-connected", hasUrl);
      dot.classList.toggle("dot-unconfigured", !hasUrl);
    }
    if (!hasUrl) {
      statusText.textContent = "未配置 Cloudflare Worker · 请填写 Worker URL 与口令";
    } else if (!hasPasscode) {
      statusText.textContent = `已预填 Worker (${hostLabel}) · 请输入访问口令`;
    } else {
      statusText.textContent = `已连接 Worker (${hostLabel}) · 口令已就绪`;
    }

    box.classList.toggle("expanded", workerSettingsExpanded);
    formWrap.classList.toggle("hidden", !workerSettingsExpanded);
    toggleBtn.textContent = workerSettingsExpanded ? "收起设置" : "修改设置";
  }

  function initWorkerSettingsUi() {
    const savedUrl = getSavedWorkerUrl();
    const savedPasscode = getSavedWorkerPasscode();
    let publicFlag = false;
    try {
      publicFlag = localStorage.getItem(WORKER_PUBLIC_DEVICE_KEY) === "1";
    } catch (_) {}

    if ($("aiWorkerUrl")) $("aiWorkerUrl").value = savedUrl;
    if ($("aiWorkerPublicDevice")) $("aiWorkerPublicDevice").checked = publicFlag;
    if ($("aiWorkerPasscode")) $("aiWorkerPasscode").value = savedPasscode;

    // Keep settings expanded until both Worker URL and Access Passcode are configured
    workerSettingsExpanded = !savedUrl || !savedPasscode;
    updateWorkerSettingsBarUi();
  }

  function switchAiModalTab(tabName) {
    activeAiModalTab = tabName === "github" ? "github" : "instant";
    const isInstant = activeAiModalTab === "instant";
    if ($("aiTabBtnInstant")) {
      $("aiTabBtnInstant").classList.toggle("active", isInstant);
      $("aiTabBtnInstant").setAttribute("aria-selected", isInstant ? "true" : "false");
    }
    if ($("aiTabBtnGithub")) {
      $("aiTabBtnGithub").classList.toggle("active", !isInstant);
      $("aiTabBtnGithub").setAttribute("aria-selected", !isInstant ? "true" : "false");
    }
    if ($("aiTabInstant")) $("aiTabInstant").classList.toggle("active", isInstant);
    if ($("aiTabGithub")) $("aiTabGithub").classList.toggle("active", !isInstant);
  }

  async function testWorkerConnection() {
    persistWorkerSettingsFromInputs();
    const resEl = $("aiWorkerTestResult");
    const btn = $("aiWorkerTestBtn");
    const url = normalizeWorkerUrl($("aiWorkerUrl").value);

    resEl.className = "ai-grade-banner";
    if (!url) {
      resEl.classList.add("ai-banner-error");
      resEl.textContent = "请先填写有效的 Worker URL（以 https:// 开头，例如 https://ap-lang-grader.xxx.workers.dev）。";
      return;
    }

    btn.disabled = true;
    btn.textContent = "测试中...";
    resEl.classList.add("hidden");

    try {
      const resp = await fetch(`${url}/health`, { method: "GET", mode: "cors" });
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status} ${resp.statusText}`);
      }
      const data = await resp.json();
      if (!data || !data.ok) {
        throw new Error("Worker returned unexpected health payload.");
      }
      const modelName = data.default_model || "gemini-3.5-flash-lite";
      const keyNote = data.has_api_key === false ? " ⚠️ 未检测到 GEMINI_API_KEY Secret" : " · API Key 已就绪";
      const passNote = data.passcode_required ? " · 已开启口令保护" : "";
      resEl.className = "ai-grade-banner ai-banner-info";
      resEl.textContent = `✅ 连接成功 · 模型: ${modelName}${keyNote}${passNote}`;
    } catch (err) {
      resEl.className = "ai-grade-banner ai-banner-error";
      resEl.textContent = `❌ 连接失败 (${err && err.message ? err.message : "Network Error"})。请检查 Worker URL 是否正确并已在 Cloudflare 完成 Deploy。`;
    } finally {
      btn.disabled = false;
      btn.textContent = "测试连接 / Test Connection";
    }
  }

  function bindReportActionButtons() {
    const printBtn = $("aiReportPrintBtn");
    const copyMdBtn = $("aiReportCopyMdBtn");
    const statusEl = $("aiReportActionStatus");

    if (printBtn) {
      printBtn.onclick = () => {
        if (!lastInstantGradeData) return;
        const html = buildPrintableReportHtml(lastInstantGradeData, lastInstantGradeEssay);
        const win = window.open("", "_blank", "width=920,height=800");
        if (!win) {
          if (statusEl) statusEl.textContent = "浏览器拦截了弹窗，请允许弹窗后重试打印 PDF。";
          return;
        }
        win.document.open();
        win.document.write(html);
        win.document.close();
        win.focus();
        setTimeout(() => {
          try { win.print(); } catch (_) {}
        }, 250);
      };
    }

    if (copyMdBtn) {
      copyMdBtn.onclick = async () => {
        if (!lastInstantGradeData) return;
        const md = buildReportMarkdown(lastInstantGradeData);
        const ok = await copyTextToClipboard(md);
        if (statusEl) {
          statusEl.textContent = ok ? "✅ Markdown 报告已复制到剪贴板！" : "复制失败，请手动选中复制。";
          setTimeout(() => { if (statusEl) statusEl.textContent = ""; }, 3000);
        }
      };
    }
  }

  async function runInstantGrade() {
    persistWorkerSettingsFromInputs();
    const errEl = $("aiInstantError");
    const loadingEl = $("aiInstantLoading");
    const reportEl = $("aiInstantReport");
    const gradeBtn = $("aiInstantGradeBtn");

    errEl.classList.add("hidden");
    errEl.textContent = "";

    const workerUrl = normalizeWorkerUrl($("aiWorkerUrl").value);
    if (!workerUrl) {
      workerSettingsExpanded = true;
      updateWorkerSettingsBarUi();
      errEl.textContent = "请先在上方填写并保存 Cloudflare Worker URL（例如 https://ap-lang-grader.xxx.workers.dev）。/ Missing Worker URL — please configure your Cloudflare Worker above.";
      errEl.classList.remove("hidden");
      return;
    }

    const ex = getExam();
    const qid = $("aiGradeQuestion").value || "Q1";
    const scope = $("aiGradeScope").value || "Full Essay";
    const selfScore = $("aiGradeSelfScore").value;
    const essay = (state && state.essays && state.essays[qid]) || "";

    if (essay.trim().length < 20) {
      errEl.textContent = `当前 ${qid} 作文内容过短或为空（需至少 20 个字符），请先在写作区完成作答后再批改。/ Essay for ${qid} is empty or too short (min 20 characters).`;
      errEl.classList.remove("hidden");
      return;
    }

    const payload = buildInstantGradePayload({
      exam: ex,
      examId: (state && state.examId) || ex.id || activeExamId,
      examTitle: ex.title,
      question: qid,
      scope,
      selfScore,
      essay
    });

    const passcode = ($("aiWorkerPasscode") && $("aiWorkerPasscode").value) || getSavedWorkerPasscode();
    const headers = { "Content-Type": "application/json" };
    if (passcode) headers["X-Passcode"] = passcode;

    gradeBtn.disabled = true;
    loadingEl.classList.remove("hidden");
    reportEl.classList.add("hidden");

    try {
      const resp = await fetch(`${workerUrl}/grade`, {
        method: "POST",
        mode: "cors",
        headers,
        body: JSON.stringify(payload)
      });

      let data = null;
      try {
        data = await resp.json();
      } catch (_) {}

      if (resp.status === 401) {
        workerSettingsExpanded = true;
        updateWorkerSettingsBarUi();
        const msg = (data && (data.error || data.message)) || "";
        throw new Error(`访问口令错误或缺失 (401 Unauthorized)${msg ? `：${msg}` : ""}。请检查上方 Access Passcode 是否与 Cloudflare Secret ACCESS_PASSCODE 一致。`);
      }
      if (!resp.ok || !data || data.ok === false) {
        const detail = (data && (data.error || data.message)) || `HTTP ${resp.status} ${resp.statusText}`;
        throw new Error(`批改服务返回错误 (${resp.status})：${detail}`);
      }

      lastInstantGradeData = data;
      lastInstantGradeEssay = essay;
      reportEl.innerHTML = renderInstantReportHtml(data);
      reportEl.classList.remove("hidden");
      bindReportActionButtons();

      // Collapse Worker settings bar cleanly after a successful grade
      workerSettingsExpanded = false;
      updateWorkerSettingsBarUi();
    } catch (err) {
      const msg = err && err.message ? err.message : String(err);
      const isNetwork = /Failed to fetch|NetworkError|Load failed/i.test(msg);
      errEl.textContent = isNetwork
        ? `网络请求失败 (${msg})。请检查 Worker URL 是否正确、网络连接是否正常，或点击「测试连接」排查。/ Network error reaching Cloudflare Worker.`
        : msg;
      errEl.classList.remove("hidden");
    } finally {
      gradeBtn.disabled = false;
      loadingEl.classList.add("hidden");
    }
  }

  async function copyTextToClipboard(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (_) {}
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return Boolean(ok);
    } catch (_) {
      return false;
    }
  }

  function getCurrentAiGradePayload() {
    const ex = getExam();
    const examId = (state && state.examId) || ex.id || activeExamId;
    const question = $("aiGradeQuestion").value || "Q1";
    const scope = $("aiGradeScope").value || "Full Essay";
    const selfScore = $("aiGradeSelfScore").value;
    const essay = (state && state.essays && state.essays[question]) || "";
    return buildAiGradeIssuePayload({
      examId,
      examTitle: ex.title,
      question,
      scope,
      selfScore,
      essay
    });
  }

  function syncAiGradeModalFields(prefillSelfScore) {
    const ex = getExam();
    const examId = (state && state.examId) || ex.id || activeExamId;
    const qid = $("aiGradeQuestion").value || "Q1";
    const essay = (state && state.essays && state.essays[qid]) || "";
    const wc = wordCount(essay);

    $("aiGradeExamDisplay").textContent = ex.title;
    $("aiGradeExamIdBadge").textContent = examId;
    $("aiGradeWordCount").textContent = `${wc} ${wc === 1 ? "word" : "words"}`;

    if (prefillSelfScore) {
      const s = state && state.selfScores && state.selfScores[qid];
      const hasSelfScore = s && (Number(s.A) + Number(s.B) + Number(s.C) > 0);
      $("aiGradeSelfScore").value = hasSelfScore ? `A${s.A} B${s.B} C${s.C}` : "";
    }

    const payload = getCurrentAiGradePayload();
    const warnEl = $("aiGradeWarning");
    const noticeEl = $("aiGradeNotice");
    noticeEl.classList.add("hidden");
    noticeEl.textContent = "";

    if (wc === 0) {
      warnEl.textContent = `No essay text detected for ${qid} yet. Write your response before submitting to the AI AP Reader.`;
      warnEl.classList.remove("hidden");
    } else if (payload.exceedsUrlLimit) {
      warnEl.textContent = `Long essay detected (URL ${payload.fullUrl.length} chars > ${AI_GRADE_MAX_URL_LEN}). Clicking "Open GitHub Issue to Grade" will auto-copy the Issue body to your clipboard so you can paste it into GitHub.`;
      warnEl.classList.remove("hidden");
    } else {
      warnEl.classList.add("hidden");
      warnEl.textContent = "";
    }
  }

  function openAiGradeModal(preferredQuestion) {
    const qid = ["Q1", "Q2", "Q3"].includes(preferredQuestion)
      ? preferredQuestion
      : (state && state.frqQueue && state.frqQueue[state.frqIndex]) || "Q1";
    $("aiGradeQuestion").value = qid;
    initWorkerSettingsUi();
    switchAiModalTab("instant");
    if ($("aiInstantError")) $("aiInstantError").classList.add("hidden");
    if ($("aiWorkerTestResult")) $("aiWorkerTestResult").classList.add("hidden");
    syncAiGradeModalFields(true);
    $("ai-grade-modal").classList.remove("hidden");
  }

  /* -------- Navigator & Notes Modals -------- */
  function openNavigator() {
    const ex = getExam();
    const modal = $("navModal");
    modal.classList.remove("hidden");
    if (state.phase === "mcq") {
      $("navModalTitle").textContent = "Section I — Question Navigator";
      $("navCheckWorkBtn").classList.remove("hidden");
      $("navModalGrid").innerHTML = ex.mcqs.map((q, idx) => {
        const cls = [
          "qtile",
          idx === state.mcqIndex ? "current" : "",
          state.answers[q.number] ? "answered" : "",
          state.flagged[q.number] ? "flagged" : ""
        ].filter(Boolean).join(" ");
        return `<button type="button" class="${cls}" data-idx="${idx}">${q.number}</button>`;
      }).join("");
      $("navModalGrid").querySelectorAll(".qtile").forEach((b) => {
        b.onclick = () => {
          state.mcqIndex = Number(b.dataset.idx);
          modal.classList.add("hidden");
          saveState();
          renderExamView();
        };
      });
    } else {
      $("navModalTitle").textContent = "Section II — Essay Navigator";
      $("navCheckWorkBtn").classList.add("hidden");
      $("navModalGrid").innerHTML = state.frqQueue.map((fid, idx) => {
        const wc = wordCount(state.essays[fid]);
        return `<button type="button" class="qtile${idx === state.frqIndex ? " current" : ""}${wc > 0 ? " answered" : ""}" data-idx="${idx}">${fid}</button>`;
      }).join("");
      $("navModalGrid").querySelectorAll(".qtile").forEach((b) => {
        b.onclick = () => {
          state.frqIndex = Number(b.dataset.idx);
          modal.classList.add("hidden");
          saveState();
          renderExamView();
        };
      });
    }
  }

  function openNotesModal() {
    $("notesModal").classList.remove("hidden");
    if (!state.highlights.length) {
      $("notesModalList").innerHTML = `<p class="muted">No highlights or notes yet. Click "✎ Annotate" in the top bar and select text on any passage or source.</p>`;
      return;
    }
    $("notesModalList").innerHTML = state.highlights.map((h) => `
      <div class="note-item">
        <div><span class="pill pill-soft">${escapeHtml(h.scopeKey)}</span> <mark class="hl-${h.color}">${escapeHtml(h.quote)}</mark></div>
        ${h.note ? `<p style="margin:6px 0 0;"><strong>Note:</strong> ${escapeHtml(h.note)}</p>` : ""}
      </div>`).join("");
  }

  /* -------- Init & Global Bindings -------- */
  function init() {
    if (!EXAM_ORDER.length) {
      alert("No exam bundles loaded. Check exam_data.js and exams/*.js.");
      return;
    }

    const savedName = localStorage.getItem(NAME_KEY);
    if (savedName) $("studentNameInput").value = savedName;
    $("studentNameInput").oninput = (e) => localStorage.setItem(NAME_KEY, e.target.value);

    $("lobbyExamSelect").onchange = (e) => selectActiveExam(e.target.value);
    $("topbarExamSelect").onchange = (e) => switchExamFromTopbar(e.target.value);

    renderLobby();

    document.querySelectorAll(".start-mode-btn").forEach((btn) => {
      btn.onclick = () => {
        const ex = getExam();
        const mode = btn.dataset.mode;
        if ((mode === "full" || mode === "mcq") && ex.mcqs.length === 0) return;
        const singleId = $("singleFrqSelect").value;
        state = defaultState(ex.id, mode, singleId);
        saveState();
        startTimer();
        renderExamView();
      };
    });

    $("directionsBtn").onclick = () => $("directionsPopover").classList.toggle("hidden");
    $("toggleTimerBtn").onclick = () => {
      state.timerHidden = !state.timerHidden;
      $("toggleTimerBtn").textContent = state.timerHidden ? "Show" : "Hide";
      renderTimer();
    };
    $("annotateToggleBtn").onclick = () => {
      state.annotateMode = !state.annotateMode;
      renderExamView();
    };
    $("lineFocusToggleBtn").onclick = () => {
      state.lineFocus = !state.lineFocus;
      renderExamView();
    };
    $("leftPane").onmousemove = (e) => {
      if (!state || !state.lineFocus) return;
      const rect = $("leftPane").getBoundingClientRect();
      const y = e.clientY - rect.top + $("leftPane").scrollTop - 17;
      $("lineFocusGuide").style.top = Math.max(0, y) + "px";
    };
    $("notesDrawerBtn").onclick = openNotesModal;
    $("notesModalCloseBtn").onclick = () => $("notesModal").classList.add("hidden");
    $("helpModalBtn").onclick = () => $("helpModal").classList.remove("hidden");
    $("helpModalCloseBtn").onclick = () => $("helpModal").classList.add("hidden");
    $("fontDecBtn").onclick = () => {
      state.fontSize = Math.max(13, state.fontSize - 1);
      document.documentElement.style.setProperty("--passage-size", state.fontSize + "px");
      saveState();
    };
    $("fontIncBtn").onclick = () => {
      state.fontSize = Math.min(22, state.fontSize + 1);
      document.documentElement.style.setProperty("--passage-size", state.fontSize + "px");
      saveState();
    };
    $("saveExitBtn").onclick = () => {
      saveState();
      stopTimer();
      showScreen("lobbyScreen");
      renderLobby();
    };

    document.querySelectorAll(".hl-swatch").forEach((sw) => {
      sw.onclick = () => addHighlightFromSelection(sw.dataset.color, false);
    });
    $("addNoteBtn").onclick = () => addHighlightFromSelection("yellow", true);

    $("leftPaneContent").onclick = (e) => {
      const mark = e.target.closest("mark.hl-mark");
      if (!mark) return;
      const hl = state.highlights.find((h) => h.id === mark.dataset.hlId);
      if (!hl) return;
      activeHlTarget = hl;
      const pop = $("hlPopover");
      $("hlPopoverQuote").textContent = `"${hl.quote}"`;
      $("hlPopoverNote").value = hl.note || "";
      pop.style.left = Math.min(window.innerWidth - 320, Math.max(12, e.clientX)) + "px";
      pop.style.top = Math.min(window.innerHeight - 190, Math.max(60, e.clientY + 12)) + "px";
      pop.classList.remove("hidden");
    };
    $("hlSaveNoteBtn").onclick = () => {
      if (activeHlTarget) activeHlTarget.note = $("hlPopoverNote").value.trim();
      $("hlPopover").classList.add("hidden");
      saveState();
      renderExamView();
    };
    $("hlDeleteBtn").onclick = () => {
      if (activeHlTarget) state.highlights = state.highlights.filter((h) => h.id !== activeHlTarget.id);
      $("hlPopover").classList.add("hidden");
      saveState();
      renderExamView();
    };
    $("hlCloseBtn").onclick = () => $("hlPopover").classList.add("hidden");

    let dragging = false;
    $("splitDivider").onmousedown = () => { dragging = true; };
    window.addEventListener("mousemove", (e) => {
      if (!dragging) return;
      const rect = $("splitWorkspace").getBoundingClientRect();
      const pct = Math.min(72, Math.max(28, ((e.clientX - rect.left) / rect.width) * 100));
      $("leftPane").style.width = pct + "%";
    });
    window.addEventListener("mouseup", () => { dragging = false; });

    $("prevBtn").onclick = () => {
      if (state.phase === "mcq" && state.mcqIndex > 0) state.mcqIndex -= 1;
      else if (state.phase === "frq" && state.frqIndex > 0) state.frqIndex -= 1;
      saveState();
      renderExamView();
    };
    $("nextBtn").onclick = () => {
      const mcqTotal = getExam().mcqs.length;
      if (state.phase === "mcq" && state.mcqIndex < mcqTotal - 1) state.mcqIndex += 1;
      else if (state.phase === "frq" && state.frqIndex < state.frqQueue.length - 1) state.frqIndex += 1;
      saveState();
      renderExamView();
    };
    $("finishSectionBtn").onclick = () => {
      if (state.phase === "mcq") {
        state.phase = "checkwork";
        saveState();
        renderExamView();
      } else if (state.phase === "frq") {
        finishEntireExam(false);
      }
    };

    $("navigatorTriggerBtn").onclick = openNavigator;
    $("navModalCloseBtn").onclick = () => $("navModal").classList.add("hidden");
    $("navCheckWorkBtn").onclick = () => {
      $("navModal").classList.add("hidden");
      state.phase = "checkwork";
      saveState();
      renderExamView();
    };
    $("backToMcqBtn").onclick = () => { state.phase = "mcq"; saveState(); renderExamView(); };
    $("checkBackBtn").onclick = () => { state.phase = "mcq"; saveState(); renderExamView(); };
    $("submitMcqBtn").onclick = () => submitMcqSection(false);
    $("skipBreakBtn").onclick = beginSectionII;

    document.querySelectorAll(".rtab").forEach((t) => {
      t.onclick = () => {
        document.querySelectorAll(".rtab").forEach((x) => x.classList.remove("active"));
        document.querySelectorAll(".rtab-panel").forEach((p) => p.classList.remove("active"));
        t.classList.add("active");
        $(t.dataset.tab).classList.add("active");
      };
    });
    $("exportAiGradeBtn").onclick = () => {
      const queue = (state && state.frqQueue) || ["Q1", "Q2", "Q3"];
      const firstWritten = queue.find((id) => wordCount(state && state.essays && state.essays[id]) > 0) || queue[0] || "Q1";
      openAiGradeModal(firstWritten);
    };
    $("aiGradeCloseBtn").onclick = () => $("ai-grade-modal").classList.add("hidden");
    $("ai-grade-modal").onclick = (e) => {
      if (e.target === $("ai-grade-modal")) $("ai-grade-modal").classList.add("hidden");
    };
    $("aiTabBtnInstant").onclick = () => switchAiModalTab("instant");
    $("aiTabBtnGithub").onclick = () => switchAiModalTab("github");
    $("aiWorkerToggleBtn").onclick = () => {
      workerSettingsExpanded = !workerSettingsExpanded;
      updateWorkerSettingsBarUi();
    };
    $("aiWorkerUrl").oninput = persistWorkerSettingsFromInputs;
    $("aiWorkerPasscode").oninput = persistWorkerSettingsFromInputs;
    $("aiWorkerPublicDevice").onchange = persistWorkerSettingsFromInputs;
    $("aiWorkerTestBtn").onclick = testWorkerConnection;
    $("aiInstantGradeBtn").onclick = runInstantGrade;
    $("aiGradeQuestion").onchange = () => syncAiGradeModalFields(true);
    $("aiGradeScope").onchange = () => syncAiGradeModalFields(false);
    $("aiGradeSelfScore").oninput = () => syncAiGradeModalFields(false);
    $("aiGradeCopyBtn").onclick = async () => {
      const payload = getCurrentAiGradePayload();
      const copied = await copyTextToClipboard(payload.body);
      const noticeEl = $("aiGradeNotice");
      noticeEl.textContent = copied
        ? "Issue body copied to clipboard! Paste it into the GitHub Issue body and click Submit new issue."
        : "Unable to copy automatically — please copy from the Export tab.";
      noticeEl.classList.remove("hidden");
    };
    $("aiGradeOpenBtn").onclick = async () => {
      const qid = $("aiGradeQuestion").value || "Q1";
      const essay = (state && state.essays && state.essays[qid]) || "";
      if (!essay.trim()) {
        const warnEl = $("aiGradeWarning");
        warnEl.textContent = `Please write your essay for ${qid} before opening a GitHub grading issue.`;
        warnEl.classList.remove("hidden");
        return;
      }
      const payload = getCurrentAiGradePayload();
      const noticeEl = $("aiGradeNotice");
      if (payload.exceedsUrlLimit) {
        const copied = await copyTextToClipboard(payload.body);
        noticeEl.textContent = copied
          ? "Essay exceeded browser URL length limit (~6,500 chars). Full Issue body was copied to your clipboard — paste (Cmd+V / Ctrl+V) into the GitHub Issue body and click Submit new issue!"
          : "Essay exceeded browser URL length limit (~6,500 chars). Click 'Copy Issue Body' and paste it into the GitHub Issue body.";
        noticeEl.classList.remove("hidden");
        window.open(payload.fallbackUrl, "_blank", "noopener,noreferrer");
      } else {
        noticeEl.textContent = "Opened prefilled GitHub Issue! Click the green 'Submit new issue' button on GitHub — the AI AP Reader will reply in ~30–60s.";
        noticeEl.classList.remove("hidden");
        window.open(payload.fullUrl, "_blank", "noopener,noreferrer");
      }
    };

    $("downloadMdBtn").onclick = () => {
      const ex = getExam();
      const dateStr = new Date().toISOString().slice(0, 10);
      downloadFile(`${dateStr}_${ex.id}_submission.md`, buildSubmissionMarkdown(), "text/markdown;charset=utf-8");
    };
    $("downloadJsonBtn").onclick = () => {
      const ex = getExam();
      const dateStr = new Date().toISOString().slice(0, 10);
      downloadFile(`${dateStr}_${ex.id}_submission.json`, JSON.stringify(state, null, 2), "application/json");
    };
    $("copyTutorPromptBtn").onclick = async () => {
      const ex = getExam();
      const text = `Please grade my AP Lang ${ex.title} submission below using the official rubric (log any MCQ errors to Error Log and do 3-pass FRQ grading):\n\n` + buildSubmissionMarkdown();
      try {
        await navigator.clipboard.writeText(text);
        $("copyStatusMsg").textContent = "Copied to clipboard!";
      } catch (_) {
        $("exportPreview").select();
        document.execCommand("copy");
        $("copyStatusMsg").textContent = "Copied!";
      }
      setTimeout(() => { $("copyStatusMsg").textContent = ""; }, 2500);
    };
    $("printReportBtn").onclick = () => window.print();
    $("backToLobbyBtn").onclick = () => {
      stopTimer();
      showScreen("lobbyScreen");
      renderLobby();
    };
    $("retakeBtn").onclick = () => {
      const ex = getExam();
      if (!confirm(`Clear saved answers and report for "${ex.title}"? (Export first if you want to keep it.)`)) return;
      localStorage.removeItem(stateKeyFor(ex.id));
      state = null;
      showScreen("lobbyScreen");
      renderLobby();
    };

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        ["ai-grade-modal", "helpModal", "navModal", "notesModal", "hlPopover", "directionsPopover"].forEach((id) => {
          $(id).classList.add("hidden");
        });
        return;
      }
      if (!state || state.phase !== "mcq") return;
      if (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA" || e.target.tagName === "SELECT") return;
      const ex = getExam();
      const mcqTotal = ex.mcqs.length;
      const k = e.key.toUpperCase();
      const q = ex.mcqs[state.mcqIndex];
      if (["A", "B", "C", "D", "E"].includes(k)) {
        state.answers[q.number] = k;
        saveState();
        renderMcqView();
      } else if (e.key === "ArrowRight" && state.mcqIndex < mcqTotal - 1) {
        state.mcqIndex += 1;
        saveState();
        renderMcqView();
      } else if (e.key === "ArrowLeft" && state.mcqIndex > 0) {
        state.mcqIndex -= 1;
        saveState();
        renderMcqView();
      } else if (k === "M") {
        state.flagged[q.number] = !state.flagged[q.number];
        saveState();
        renderMcqView();
      }
    });
  }

  document.addEventListener("DOMContentLoaded", init);
})();
