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
            <button id="frqWorkspaceAiGradeBtn" class="btn btn-small btn-ai-grade" type="button">✦ AI AP Reader 批改 (GitHub)</button>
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
          <button id="frqReviewAiGradeBtn" class="btn btn-small btn-ai-grade" type="button">✦ AI AP Reader 批改 (GitHub)</button>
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

  /* -------- AI AP Reader Grader (Option 3: GitHub Actions Issue) -------- */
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

  window.AP_LANG_AI_GRADER = {
    ISSUE_BASE_URL: AI_GRADE_REPO_ISSUES_URL,
    LABEL: AI_GRADE_LABEL,
    MAX_URL_LENGTH: AI_GRADE_MAX_URL_LEN,
    buildIssuePayload: buildAiGradeIssuePayload
  };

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
