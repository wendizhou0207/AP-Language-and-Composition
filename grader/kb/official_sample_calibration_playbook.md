# Official AP® Lang FRQ Sample Calibration Playbook (54 Official Samples · 2023–2025)

> **Purpose:** Anchor every AP English Language FRQ grading session to **real College Board Student Samples, Official Scoring Commentaries, and Chief Reader Reports** rather than abstract rubric prose alone.
> **Indexed Corpus:** [`knowledge_base/03_Student_Samples/sample_calibration_index.json`](../03_Student_Samples/sample_calibration_index.json) (`18` official packets · `54` official student essays · `6` Chief Reader Reports) · Lookup CLI: `python3 scripts/sample_lookup.py`

---

## 1. Exam & Official Sample Coverage Map (2018–2026)

| Exam Set | Official Prompt | Official Scoring Guidelines | Official Student Samples + Commentaries | Chief Reader Report | Workspace Analysis (`09_Exam_Analyses/`) |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **2026 (Single Set)** | ✅ `2026_FRQ` | ✅ `2026_scoring_guidelines` | ⬜ Not yet released on AP Central | ⬜ Not yet released | ✅ `2026.md` *(Cross-year calibration via Q1/Q2/Q3 anchors)* |
| **2025 Set 1 & Set 2** | ✅ Both sets | ✅ Both sets | ✅ **18 samples** (`1A–3C` × 2 sets) | ✅ Both sets | ✅ `2025_set1.md`, `2025_set2.md` |
| **2024 Set 1 & Set 2** | ✅ Both sets | ✅ Both sets | ✅ **18 samples** (`1A–3C` × 2 sets) | ✅ Both sets | ✅ `2024_set1.md`, `2024_set2.md` |
| **2023 Set 1 & Set 2** | ✅ Both sets | ✅ Both sets | ✅ **18 samples** (`1A–3C` × 2 sets) | ✅ Both sets | ✅ `2023_set1.md`, `2023_set2.md` |
| **2022 (Single Set)** | ✅ `2022_FRQ` | ⬜ No longer hosted on AP Central | ⬜ Rolling 3-yr AP Central archive | ⬜ Rolling archive | ✅ `2022.md` *(6/6 Teaching Models + Q1/Q2/Q3 anchors)* |
| **2021 (Single Set)** | ✅ `2021_FRQ` | ⬜ No longer hosted on AP Central | ⬜ Rolling archive | ⬜ Rolling archive | ✅ `2021.md` *(6/6 Teaching Models + Q1/Q2/Q3 anchors)* |
| **2020 Practice Exam #2** | ✅ `2020_practice_exam_2` | ✅ Built-in notes | ⬜ Notes/rationales only | — | ✅ `2020_practice_exam_2.md` |
| **2019 (Single Set)** | ✅ `2019_FRQ` | ⬜ Legacy 9-pt PDF archived | ⬜ Rolling archive | ⬜ Rolling archive | ✅ `2019.md` *(Scored on 2019+ 6-pt rubric)* |
| **2018 Released Exam** | ✅ `2018_practice_exam_full` | ✅ Built-in 9-pt guide | ⬜ Legacy notes | — | ✅ `2018_practice_exam.md` *(Scored on 2019+ 6-pt rubric)* |

**中文要点：** College Board 官网（AP Central）通常只公开保留最近三年的官方学生范文与评分评语，因此 **2023、2024、2025 年 Set 1 与 Set 2 共 18 道真题、54 篇官方学生范文（含评语）** 以及对应的 **6 份 Chief Reader Reports** 已全部收录并结构化索引；2019/2021/2022/2026 及自定义题目在评分时统一使用“官方 6 分制评分标准 + 同题型（Q1/Q2/Q3）官方范文锚点”双校准。

---

## 2. Empirical Benchmarks Across All 54 Official Samples

### Score Distribution Across 54 Samples (`18` per question type)
- `1-4-1` (`6/6`): **10** (Q1: 3, Q2: 2, Q3: 5)
- `1-4-0` (`5/6`): **6** (Q1: 3, Q2: 3, Q3: 0)
- `1-3-1` (`5/6`): **5** (Q1: 2, Q2: 1, Q3: 2)
- `1-3-0` (`4/6`): **12** (Q1: 3, Q2: 5, Q3: 4)
- `1-2-0` (`3/6`): **13** (Q1: 5, Q2: 4, Q3: 4)
- `1-1-0` (`2/6`): **8** (Q1: 2, Q2: 3, Q3: 3)

### Typed-Essay Word Count Medians (`36` digital essays; `18` scanned handwritten essays)
| Score Tier | Q1 Synthesis Median | Q2 Rhetorical Analysis Median | Q3 Argument Median | Calibration Insight |
| :--- | :---: | :---: | :---: | :--- |
| **`1-1-0` (2/6)** | `323w` (`n=1`) | `344w` (`n=2`) | `334w` (`n=2`) | Mostly summary / broad assertion; lacks analytical follow-through |
| **`1-2-0` (3/6)** | `510w` (`n=4`) | `367w` (`n=3`) | `392w` (`n=3`) | Even `500–678w` essays cap at `2/4` when commentary is repetitive or simplistic |
| **`1-3-0` (4/6)** | `701w` (`n=1`) | `682w` (`n=3`) | `576w` (`n=3`) | Clear line of reasoning across multiple claims; one claim/example unevenly developed |
| **`1-3-1` (5/6)** | `450w` (`n=2`) | `775w` (`n=1`) | `734w` (`n=1`) | Concise Q1 (`422–478w`) CAN earn Row C if it explores real source tensions |
| **`1-4-0` / `1-4-1` (5–6/6)** | `643–728w` | `626–654w` | `841w` (`n=3`) | Every claim uniformly evidenced & explicitly tied back to thesis |

### Official Chief Reader Mean Scores (2023–2025 Global Exams, out of 6)
| Exam | Q1 Synthesis Mean | Q2 Rhetorical Analysis Mean | Q3 Argument Mean | Key Pattern |
| :--- | :---: | :---: | :---: | :--- |
| **2023 Set 1 / Set 2** | `3.65` / `3.58` | `3.58` / `3.39` | `3.51` / `3.33` | Q2 & Q3 sit ~0.1–0.25 below Q1 |
| **2024 Set 1 / Set 2** | `3.65` / `3.56` | `3.32` / `3.38` | `3.44` / `3.40` | Q2 lowest across both sets |
| **2025 Set 1 / Set 2** | `3.45` / `3.78` | `3.30` / `3.51` | `3.64` / `3.56` | Q2 consistently hardest nationally |

---

## 3. Q1 Synthesis Calibration Rules & Official Anchors

- **Chief Reader Recurrent Warning (2023–2025 Q1):** *"Students often focus on the idea of evidence as 'support' for their claim, which leads to cherry-picking quotes"* (`2023_chief_reader_report_set2`) and many still struggle with *"truly synthesizing sources to build and support an argument in a line of reasoning"* (`2024_chief_reader_report_set1`). Stronger essays ask *"What do I think about this source?"* before putting sources into dialogue (`2025_chief_reader_report_set2`).
- **Row B `1` vs `2`:** Under the official rubric, fewer than 3 sources caps Row B at `1/4` (2 sources) or `0/4` (0–1 sources). With ≥3 sources, citing sources mostly via summary/description caps at `1/4` (`2023_set1_Q1_1C` `1-1-0`, `323w`: *"commentary often describes the source instead of further developing a line of reasoning"*).
- **Row B `2` vs `3`:** Even `452–678w` essays citing 3 sources stay at `2/4` when explanations are simplistic, repetitive, or disconnected between paragraphs (`2024_set2_Q1_1C` `1-2-0`, `678w`; `2025_set1_Q1_1C` `1-2-0`, `477w`: *"does not explain the connection to the claims, so a line of reasoning is not clearly established"*). Reaching `3/4` requires specific evidence across *all* claims in a logical progression (`2025_set2_Q1_1B` `1-3-0`, `701w`).
- **Row B `3` vs `4`:**
  - `2024_set2_Q1_1B` (`1-3-1`, `478w`) missed `4/4` specifically because Paragraph 3's commentary drifted back to competition instead of connecting Source F to *"widespread community"*.
  - `2024_set2_Q1_1A` (`1-4-1`, `620w`) and `2024_set1_Q1_1A` (`1-4-0`) earned `4/4` because every body paragraph explicitly tied specific source phrases back to its claim and thesis—and minor mechanical errors that **do not interfere with communication** do NOT block `4/4` (`2024_set2_Q1_1A` explicitly noted typos like *jeopradized* / *restuarants* did not block Row B `4`).
- **Row C `0` vs `1`:** Using 5 sources cleanly is NOT enough (`2024_set1_Q1_1A` earned `1-4-0` because it *"does not consistently identify or explore complexities or tensions among the sources"*). Earning `1/1` requires sustained tension/complexity exploration or broader systemic context (`2025_set1_Q1_1A` `1-4-1`, `667w`; `2024_set2_Q1_1B` `1-3-1`, `478w` comparing Baltimore vs. New Orleans capitalist policy).

---

## 4. Q2 Rhetorical Analysis Calibration Rules & Official Anchors

- **Chief Reader Recurrent Warning (2023–2025 Q2):** Q2 has the lowest national mean (`3.30–3.58`). Readers repeatedly prescribe having students *"write three to five sentences analyzing one element or rhetorical choice"* (`2023` & `2024` CR Reports) and warn that weaker essays *"recognized that [the author] uses rhetorical strategies and choices, but they often had difficulty explaining how"* those choices advance the message (`2025_chief_reader_report_set1`).
- **Row B `1` vs `2`:** Restating/summarizing what the speaker says without explaining *how* a rhetorical choice affects the audience caps at `1/4` (`2024_set2_Q2_2C` `1-1-0`, `470w`; `2023_set1_Q2_2C` `1-1-0`, `219w`). Labeling choices + explaining *some* effect unevenly earns `2/4` (`2023_set1_Q2_2B` `1-2-0`, `346w`; `2025_set1_Q2_2C` `1-2-0`, `554w`).
- **Row B `3` vs `4`:**
  - `2023_set1_Q2_2A` (`1-3-1`, `775w`) earned `3/4` rather than `4/4` because one historical allusion's commentary failed to clearly explain *how* it conveyed Obama's expectations/hope—even while the rest of the essay succeeded!
  - `2025_set1_Q2_2A` (`1-4-1`, `626w`) and `2025_set2_Q2_2A` (`1-4-0`, `566w`) earned `4/4` by tying specific words/phrases (*"soon behind you and soon forgotten"*, *"walk[s] barefoot on the earth"*) directly to audience psychology and the author's overarching line of reasoning across *all* claims.
- **Row C `0` vs `1`:** Merely dropping contemporary context (*"post Covid-19 world"* in `2025_set2_Q2_2A` `1-4-0`) or naming the audience does NOT earn Row C. Earning Row C requires explaining the function of tensions/complexities within the rhetorical situation (`2025_set1_Q2_2A` `1-4-1`: *"This shows how Americans do acknowledge Indians but often have a false narrative"*; `2023_set1_Q2_2A` `1-3-1` connecting past to future despite spelling errors).

---

## 5. Q3 Argument Calibration Rules & Official Anchors

- **Chief Reader Recurrent Warning (2023–2025 Q3):** Students can brainstorm examples easily (*selfies*, *Stanley cups*, *TikTok*), yet weaker responses *"simply list what pieces of evidence will be used"* (`2023_chief_reader_report_set1`) or struggle *"learning how to frame their evidence in service of an abstract idea"* (`2024_chief_reader_report_set1`) and *"connecting abstract concepts to concrete examples"* (`2025_chief_reader_report_set1`).
- **Row B `1` vs `2`:** Generalities about society or collaboration earn `1/4` (`2025_set1_Q3_3C` `1-1-0`, `310w`; `2023_set1_Q3_3C` `1-1-0`, `358w`). Hypotheticals or partially explained real-world examples (Jim Crow laws + gun violence protests in `2023_set1_Q3_3B` `1-2-0`, `330w`) without explaining *connections between claims* earn `2/4`.
- **Row B `3` vs `4`:**
  - `2024_set2_Q3_3A` (`1-3-1`, `734w`) earned `3/4` because its paragraph on social-media propaganda explained *persuasion* rather than linking specifically to why possessions replace *"stories of our own lives"*.
  - `2025_set1_Q3_3A` (`1-4-1`, `948w`) and `2023_set1_Q3_3A` (`1-4-1`, `841w`) earned `4/4` via concrete, specific details (13-hour phone usage, *Ferris Bueller* scene specifics, Cold War nuclear proliferation shifting from fear to 1960s/1990s compromise) thoroughly analyzed in service of every claim.
- **Row C `0` vs `1`:** Hinting at counterarguments or listing serious historical events (`2023_set1_Q3_3B` `1-2-0`) does NOT earn Row C. Earning Row C occurs via broader-context implications/limitations (`2025_set1_Q3_3A` weighing college/academic pressure vs. living in the moment; `2024_set1_Q3_3A` paralleling Anne Frank's diary with teen COVID-19 selfies) OR consistently vivid, persuasive prose (`2025_set2_Q3_3A` `1-4-1`, `618w`; `2023_set2_Q3_3A` `1-4-1`).

---

## 6. Mandatory Grader Calibration Protocol (Every FRQ Evaluation)

Before finalizing scores in `ap-lang-essay-grader`:
1. **Check Same-Prompt Official Samples (2023–2025):** Read `knowledge_base/03_Student_Samples/<year>_set<N>_Q<1|2|3>_samples_commentary.txt` directly.
2. **Pull Cross-Year Anchors (`sample_lookup.py`):** Run:
   ```bash
   python3 scripts/sample_lookup.py --anchors --type <Q1|Q2|Q3> --score <estimated_total>
   ```
   Inspect full commentary via `--show <SAMPLE_ID>` whenever a Row B (`2 vs 3`, `3 vs 4`) or Row C (`0 vs 1`) decision is close.
3. **Apply Strict Official Boundaries:**
   - **Never** deduct Row B `4` or Row C `1` solely for minor spelling slips *if communication remains clear* (`2024_set2_Q1_1A`, `2023_set1_Q2_2A`), **but do** cap Row B at ≤`3` if errors interfere with clarity or if even *one* key claim lacks commentary linking back to the thesis (`2024_set2_Q1_1B`, `2024_set2_Q3_3A`).
4. **Record Anchors in Report & JSON:** In `student/reports/*.md` (*Gap vs official sample*) and `student/reports/*.json` (`"official_anchor"`), cite exact official sample IDs and scores (e.g., `"2025_set1_Q1_1C [1-2-0] -> 2025_set1_Q1_1B [1-4-0]"`).

**中文要点：**
- **Row B 2→3→4 的分水岭**：能否用具体细节证明**所有分论点**，并把每个分论点用推理链条（Line of Reasoning）接回 Thesis；只要有一个核心段落只停留在例子本身而没扣回主论点（如 `2024_set2_Q1_1B`、`2024_set2_Q3_3A`、`2023_set1_Q2_2A`），Row B 就从 4 分掉回 3 分。
- **Row C 的真相**：不是“堆高难词”或“写一句让步”，而是持续探讨材料或情境中的张力/局限（如 `1-3-1` 也能靠深度思考拿到 Row C，而 5 份材料的 `1-4-0` 也会因为缺乏张力与语境拓展而错失 Row C）。
- **拼写容错界线**：少量拼写失误（只要不影响阅读理解）**不直接封杀 Row B 4 分或 Row C 1 分**（官方 `2024_set2_Q1_1A` 与 `2023_set1_Q2_2A` 均明确印证）；只有干扰语义理解的语法错误才禁止拿 Row B 4 分。
