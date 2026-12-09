(function () {
  "use strict";

  const DATA = window.EKP_STUDY_DATA;
  const STORAGE_KEY = "ekp_interview_prep_v1";

  const state = loadState();
  let activeCategory = "Tất cả";
  let activeFoundationTopic = "Tất cả";
  let onlyWrongMode = false;
  let examSubsetIds = null; // null = hiển thị theo filter; mảng id = chế độ thi thử 12 câu

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          theme: parsed.theme || "light",
          mcqAnswers: parsed.mcqAnswers || {},
          mcqSubmitted: Boolean(parsed.mcqSubmitted),
          essayDrafts: parsed.essayDrafts || {},
          essayGrades: parsed.essayGrades || {},
          essayRevealed: parsed.essayRevealed || {}
        };
      }
    } catch (_) {
      // Bỏ qua lỗi localStorage nếu trình duyệt chặn chế độ riêng tư
    }
    return {
      theme: "light",
      mcqAnswers: {},
      mcqSubmitted: false,
      essayDrafts: {},
      essayGrades: {},
      essayRevealed: {}
    };
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (_) {}
    updateGlobalReadiness();
  }

  function normalizeVi(str) {
    return (str || "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/g, "d")
      .replace(/\s+/g, " ")
      .trim();
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  // -------------------- Theme & Tabs --------------------
  const themeBtn = document.getElementById("themeToggle");
  function applyTheme() {
    document.documentElement.setAttribute("data-theme", state.theme);
    themeBtn.textContent = state.theme === "dark" ? "Giao diện Sáng" : "Giao diện Tối";
  }
  themeBtn.addEventListener("click", () => {
    state.theme = state.theme === "dark" ? "light" : "dark";
    applyTheme();
    saveState();
  });

  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
      document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("active"));
      btn.classList.add("active");
      document.getElementById(btn.dataset.tab).classList.add("active");
      if (btn.dataset.tab === "tab-stats") renderStats();
    });
  });

  // -------------------- Tab 1: Matrix, Diff Map & Diagrams --------------------
  function renderDiffAndDiagrams() {
    const matrixWrap = document.getElementById("matrixWrap");
    if (matrixWrap && DATA.PROJECT_MATRIX) {
      matrixWrap.innerHTML = `
      <table class="cmp-table">
        <thead>
          <tr>
            <th style="width:16%;">Khía cạnh</th>
            <th style="width:27%;">Waterbase (2024–2025)</th>
            <th style="width:27%;">ARQ-RAG (Paper AMI 2026)</th>
            <th style="width:30%;">EKP v2.7.1 (2026)</th>
          </tr>
        </thead>
        <tbody>
          ${DATA.PROJECT_MATRIX.map(
            (r) => `
            <tr>
              <td><strong>${escapeHtml(r.dim)}</strong></td>
              <td>${escapeHtml(r.waterbase)}</td>
              <td>${escapeHtml(r.arq)}</td>
              <td class="ekp-cell">${escapeHtml(r.ekp)}</td>
            </tr>`
          ).join("")}
        </tbody>
      </table>`;
    }

    const diffGrid = document.getElementById("diffGrid");
    diffGrid.innerHTML = DATA.DIFF_ITEMS.map(
      (item) => `
      <article class="diff-card">
        <span class="diff-tag">${escapeHtml(item.tag)}</span>
        <h3>${escapeHtml(item.title)}</h3>
        <div class="vs-box">
          <div class="vs-col std">
            <strong>${escapeHtml(item.vsTitle || "Waterbase / ARQ-RAG")}</strong>
            ${escapeHtml(item.standard)}
          </div>
          <div class="vs-col ekp">
            <strong>Thiết kế Đặc thù của EKP v2.7.1</strong>
            ${escapeHtml(item.ekp)}
          </div>
        </div>
        <div style="font-size:0.8rem; color:var(--muted);">
          <strong>File đối chiếu:</strong> <code>${escapeHtml(item.codeRef)}</code>
        </div>
      </article>`
    ).join("");

    const diagGrid = document.getElementById("diagramGrid");
    diagGrid.innerHTML = DATA.DIAGRAMS.map(
      (d) => `
      <div class="diagram-item" data-file="${escapeHtml(d.file)}" data-title="${escapeHtml(d.title)}">
        <img src="../document_report/figures/png/${escapeHtml(d.file)}" alt="${escapeHtml(d.title)}" loading="lazy" />
        <div class="cap">${escapeHtml(d.title)}</div>
      </div>`
    ).join("");

    diagGrid.querySelectorAll(".diagram-item").forEach((el) => {
      el.addEventListener("click", () => openModal(el.dataset.file, el.dataset.title));
    });
  }

  // -------------------- Tab 2: Foundations (MCP, SKILL, CI/CD, Code Tour) --------------------
  function renderFoundFilters() {
    const wrap = document.getElementById("foundFilters");
    if (!wrap || !DATA.FOUNDATIONS_DATA) return;
    const topics = ["Tất cả", ...new Set(DATA.FOUNDATIONS_DATA.map((f) => f.topic))];
    wrap.innerHTML = topics
      .map(
        (t) => `
      <button class="btn ${activeFoundationTopic === t ? "active" : ""}" data-topic="${escapeHtml(t)}" type="button">${escapeHtml(t)}</button>`
      )
      .join("");
    wrap.querySelectorAll("button").forEach((btn) => {
      btn.addEventListener("click", () => {
        activeFoundationTopic = btn.dataset.topic;
        renderFoundFilters();
        renderFoundations();
      });
    });
  }

  function renderFoundations() {
    const wrap = document.getElementById("foundContent");
    if (!wrap || !DATA.FOUNDATIONS_DATA) return;
    const items =
      activeFoundationTopic === "Tất cả"
        ? DATA.FOUNDATIONS_DATA
        : DATA.FOUNDATIONS_DATA.filter((f) => f.topic === activeFoundationTopic);

    wrap.innerHTML = items
      .map(
        (item) => `
      <article class="foundation-card">
        <span class="diff-tag">${escapeHtml(item.badge)}</span>
        <h3>${escapeHtml(item.title)}</h3>
        <div class="analogy-box">${escapeHtml(item.analogy)}</div>
        <div class="flow-steps">
          ${item.steps
            .map(
              (s) => `
            <div class="flow-step">
              <strong>${escapeHtml(s.step)}</strong>
              <span>${escapeHtml(s.detail)}</span>
            </div>`
            )
            .join("")}
        </div>
        <ul class="callout-list">
          ${item.keyDiffs.map((k) => `<li>${escapeHtml(k)}</li>`).join("")}
        </ul>
        <details class="code-fold">
          <summary>${escapeHtml(item.codeLabel)}</summary>
          <pre class="code-block"><code>${escapeHtml(item.codeSnippet)}</code></pre>
        </details>
      </article>`
      )
      .join("");
  }

  // -------------------- Lightbox --------------------
  const modal = document.getElementById("imgModal");
  const modalImg = document.getElementById("modalImg");
  const modalCap = document.getElementById("modalCaption");
  function openModal(file, title) {
    modalImg.src = "../document_report/figures/png/" + file;
    modalCap.textContent = title;
    modal.classList.add("open");
  }
  function closeModal() {
    modal.classList.remove("open");
  }
  document.getElementById("modalClose").addEventListener("click", closeModal);
  modal.addEventListener("click", (e) => {
    if (e.target === modal) closeModal();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeModal();
  });

  // -------------------- Tab 2: MCQ Quiz --------------------
  function getMcqCategories() {
    return ["Tất cả", ...new Set(DATA.MCQ_QUESTIONS.map((q) => q.category))];
  }

  function renderMcqFilters() {
    const wrap = document.getElementById("mcqFilters");
    wrap.innerHTML = getMcqCategories()
      .map(
        (cat) => `
      <button class="btn ${!examSubsetIds && !onlyWrongMode && activeCategory === cat ? "active" : ""}"
              data-cat="${escapeHtml(cat)}" type="button">${escapeHtml(cat)}</button>`
      )
      .join("");

    wrap.querySelectorAll("button").forEach((btn) => {
      btn.addEventListener("click", () => {
        activeCategory = btn.dataset.cat;
        examSubsetIds = null;
        onlyWrongMode = false;
        renderMcqFilters();
        renderMcqList();
      });
    });
  }

  function getVisibleMcqs() {
    let list = DATA.MCQ_QUESTIONS;
    if (examSubsetIds) {
      const idSet = new Set(examSubsetIds);
      list = list.filter((q) => idSet.has(q.id));
    } else if (onlyWrongMode) {
      list = list.filter((q) => state.mcqSubmitted && state.mcqAnswers[q.id] !== q.answer);
    } else if (activeCategory !== "Tất cả") {
      list = list.filter((q) => q.category === activeCategory);
    }
    return list;
  }

  function renderMcqList() {
    const visible = getVisibleMcqs();
    const banner = document.getElementById("mcqResultBanner");

    if (state.mcqSubmitted) {
      const targetPool = examSubsetIds
        ? DATA.MCQ_QUESTIONS.filter((q) => examSubsetIds.includes(q.id))
        : DATA.MCQ_QUESTIONS;
      const rightCount = targetPool.filter((q) => state.mcqAnswers[q.id] === q.answer).length;
      const pct = targetPool.length ? Math.round((rightCount / targetPool.length) * 100) : 0;
      banner.style.display = "block";
      banner.innerHTML = `Kết quả: <strong>${rightCount} / ${targetPool.length} câu đúng (${pct}%)</strong> — Đã mở khóa giải thích chi tiết &amp; lý do các phương án sai bên dưới.`;
    } else {
      banner.style.display = "none";
    }

    const container = document.getElementById("mcqList");
    if (!visible.length) {
      container.innerHTML = `<div class="card">Không có câu hỏi nào trong bộ lọc này (hoặc bạn đã trả lời đúng hết!).</div>`;
      return;
    }

    container.innerHTML = visible
      .map((q) => {
        const chosen = state.mcqAnswers[q.id];
        const isCorrect = state.mcqSubmitted && chosen === q.answer;
        return `
        <article class="question-card" data-qid="${q.id}">
          <div class="q-meta">
            <span class="q-badge">${escapeHtml(q.id)} · ${escapeHtml(q.category)}</span>
            <span>${state.mcqSubmitted ? (isCorrect ? "ĐÚNG (+1)" : "CHƯA ĐÚNG") : chosen !== undefined ? "Đã chọn" : "Chưa làm"}</span>
          </div>
          <p class="q-title">${escapeHtml(q.question)}</p>
          <div class="options-list">
            ${q.options
              .map((opt, idx) => {
                let cls = "opt-label";
                if (state.mcqSubmitted) {
                  if (idx === q.answer) cls += " correct";
                  else if (chosen === idx) cls += " wrong";
                } else if (chosen === idx) {
                  cls += " selected";
                }
                const letter = ["A", "B", "C", "D"][idx];
                return `
                <label class="${cls}">
                  <input type="radio" name="q_${q.id}" value="${idx}" ${chosen === idx ? "checked" : ""} ${state.mcqSubmitted ? "disabled" : ""} />
                  <span><strong>${letter}.</strong> ${escapeHtml(opt)}</span>
                </label>`;
              })
              .join("")}
          </div>
          ${
            state.mcqSubmitted
              ? `<div class="explain-box ${isCorrect ? "pass" : "fail"}">
                  <div><strong>Đáp án đúng: ${["A", "B", "C", "D"][q.answer]}</strong></div>
                  <p style="margin:0.35rem 0;"><strong>Giải thích kiến trúc:</strong> ${escapeHtml(q.explanation)}</p>
                  <p style="margin:0.35rem 0 0; color:var(--muted);"><strong>Vì sao các phương án khác sai:</strong> ${escapeHtml(q.whyOthersWrong)}</p>
                </div>`
              : ""
          }
        </article>`;
      })
      .join("");

    if (!state.mcqSubmitted) {
      container.querySelectorAll('input[type="radio"]').forEach((inp) => {
        inp.addEventListener("change", (e) => {
          const qid = e.target.name.replace("q_", "");
          state.mcqAnswers[qid] = Number(e.target.value);
          saveState();
          renderMcqList();
        });
      });
    }
  }

  document.getElementById("btnSubmitMcq").addEventListener("click", () => {
    state.mcqSubmitted = true;
    saveState();
    renderMcqList();
    window.scrollTo({ top: 0, behavior: "smooth" });
  });

  document.getElementById("btnResetMcq").addEventListener("click", () => {
    state.mcqAnswers = {};
    state.mcqSubmitted = false;
    onlyWrongMode = false;
    saveState();
    renderMcqFilters();
    renderMcqList();
  });

  document.getElementById("btnRetryWrong").addEventListener("click", () => {
    if (!state.mcqSubmitted) {
      alert("Hãy bấm 'Nộp bài & Chấm điểm' trước để biết những câu bạn làm sai.");
      return;
    }
    const wrongIds = DATA.MCQ_QUESTIONS.filter((q) => state.mcqAnswers[q.id] !== q.answer).map((q) => q.id);
    if (!wrongIds.length) {
      alert("Xuất sắc! Bạn không có câu nào sai.");
      return;
    }
    wrongIds.forEach((id) => delete state.mcqAnswers[id]);
    state.mcqSubmitted = false;
    examSubsetIds = wrongIds;
    onlyWrongMode = false;
    saveState();
    renderMcqFilters();
    renderMcqList();
  });

  document.getElementById("btnExamMode").addEventListener("click", () => {
    const shuffled = [...DATA.MCQ_QUESTIONS].sort(() => Math.random() - 0.5).slice(0, 12);
    examSubsetIds = shuffled.map((q) => q.id);
    onlyWrongMode = false;
    state.mcqSubmitted = false;
    shuffled.forEach((q) => delete state.mcqAnswers[q.id]);
    saveState();
    renderMcqFilters();
    renderMcqList();
  });

  // -------------------- Tab 3: Essay & Rubric Grader --------------------
  function gradeEssayItem(q, text) {
    const norm = normalizeVi(text);
    const results = q.rubric.map((r) => {
      const hit = r.keywords.some((kw) => norm.includes(normalizeVi(kw)));
      return { label: r.label, hit };
    });
    const hitCount = results.filter((r) => r.hit).length;
    const score10 = Math.round((hitCount / q.rubric.length) * 10 * 10) / 10;
    return { score10, hitCount, total: q.rubric.length, results };
  }

  function renderEssayList() {
    const wrap = document.getElementById("essayList");
    const gradedCount = Object.keys(state.essayGrades).length;
    document.getElementById("essaySummaryText").textContent = `Đã chấm: ${gradedCount} / ${DATA.ESSAY_QUESTIONS.length} câu`;

    wrap.innerHTML = DATA.ESSAY_QUESTIONS.map((q) => {
      const draft = state.essayDrafts[q.id] || "";
      const grade = state.essayGrades[q.id];
      const revealed = Boolean(state.essayRevealed[q.id]);

      return `
      <article class="question-card" data-eid="${q.id}">
        <div class="q-meta">
          <span class="q-badge">${escapeHtml(q.id)} · ${escapeHtml(q.persona)}</span>
          <span>${grade ? `Điểm Rubric: <strong>${grade.score10}/10</strong> (${grade.hitCount}/${grade.total} ý)` : "Chưa chấm"}</span>
        </div>
        <p class="q-title">${escapeHtml(q.title)}</p>
        <p style="margin:0 0 0.65rem; font-size:0.88rem; color:var(--muted);">${escapeHtml(q.prompt)}</p>
        <textarea class="essay-input" data-eid="${q.id}" placeholder="Nhập câu trả lời của bạn (nêu rõ cơ chế, tham số, tên service/file hoặc hậu quả nếu thiếu)...">${escapeHtml(draft)}</textarea>
        <div class="btn-group">
          <button class="btn btn-primary btn-grade-essay" data-eid="${q.id}" type="button">Nộp bài &amp; Chấm Rubric</button>
          <button class="btn btn-reveal-essay" data-eid="${q.id}" type="button">${revealed ? "Ẩn bài mẫu" : "Xem bài mẫu Senior"}</button>
        </div>

        ${
          grade
            ? `<div class="explain-box ${grade.score10 >= 7 ? "pass" : "fail"}">
                <div><strong>Đánh giá tự động Rubric: ${grade.score10} / 10 điểm</strong> (${grade.hitCount}/${grade.total} luận điểm kỹ thuật)</div>
                <ul class="rubric-list">
                  ${grade.results
                    .map(
                      (r) =>
                        `<li class="rubric-item ${r.hit ? "hit" : "miss"}">${r.hit ? "✓ Đã nêu:" : "✗ Còn thiếu:"} ${escapeHtml(r.label)}</li>`
                    )
                    .join("")}
                </ul>
              </div>`
            : ""
        }

        ${
          revealed || grade
            ? `<div class="explain-box" style="margin-top:0.65rem;">
                <p style="margin:0 0 0.45rem;"><strong>Bài trả lời mẫu (Senior / Production-Ready):</strong><br/>${escapeHtml(q.modelAnswer)}</p>
                <p style="margin:0 0 0.45rem; color:var(--accent);"><strong>Điểm ăn tiền so với RAG/Tenant phổ thông:</strong> ${escapeHtml(q.vsStandard)}</p>
                <p style="margin:0; color:var(--amber);"><strong>Câu hỏi vặn tiếp theo (Follow-up Trap):</strong> ${escapeHtml(q.followUpTrap)}</p>
              </div>`
            : ""
        }
      </article>`;
    }).join("");

    wrap.querySelectorAll("textarea.essay-input").forEach((ta) => {
      ta.addEventListener("input", (e) => {
        state.essayDrafts[e.target.dataset.eid] = e.target.value;
        saveState();
      });
    });

    wrap.querySelectorAll(".btn-grade-essay").forEach((btn) => {
      btn.addEventListener("click", () => {
        const q = DATA.ESSAY_QUESTIONS.find((item) => item.id === btn.dataset.eid);
        const draft = (state.essayDrafts[q.id] || "").trim();
        if (draft.length < 15) {
          alert("Hãy tự viết ít nhất 1–2 câu luận điểm trước khi bấm chấm điểm để nhớ lâu hơn!");
          return;
        }
        state.essayGrades[q.id] = gradeEssayItem(q, draft);
        state.essayRevealed[q.id] = true;
        saveState();
        renderEssayList();
      });
    });

    wrap.querySelectorAll(".btn-reveal-essay").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.eid;
        state.essayRevealed[id] = !state.essayRevealed[id];
        saveState();
        renderEssayList();
      });
    });
  }

  document.getElementById("btnSubmitAllEssays").addEventListener("click", () => {
    let gradedAny = false;
    DATA.ESSAY_QUESTIONS.forEach((q) => {
      const draft = (state.essayDrafts[q.id] || "").trim();
      if (draft.length >= 10) {
        state.essayGrades[q.id] = gradeEssayItem(q, draft);
        state.essayRevealed[q.id] = true;
        gradedAny = true;
      }
    });
    if (!gradedAny) {
      alert("Bạn chưa viết câu trả lời tự luận nào để chấm.");
      return;
    }
    saveState();
    renderEssayList();
  });

  document.getElementById("btnRevealAllEssays").addEventListener("click", () => {
    DATA.ESSAY_QUESTIONS.forEach((q) => {
      state.essayRevealed[q.id] = true;
    });
    saveState();
    renderEssayList();
  });

  // -------------------- Tab 4: Stats & Readiness --------------------
  function updateGlobalReadiness() {
    const mcqDone = state.mcqSubmitted
      ? DATA.MCQ_QUESTIONS.filter((q) => state.mcqAnswers[q.id] === q.answer).length
      : Object.keys(state.mcqAnswers).length * 0.5;
    const mcqPct = mcqDone / DATA.MCQ_QUESTIONS.length;

    const essaySum = Object.values(state.essayGrades).reduce((acc, g) => acc + g.score10 / 10, 0);
    const essayPct = essaySum / DATA.ESSAY_QUESTIONS.length;

    const overall = Math.round(((mcqPct * 0.55) + (essayPct * 0.45)) * 100);
    document.getElementById("globalReadiness").textContent = `Sẵn sàng: ${overall}%`;
  }

  function renderStats() {
    const cats = [...new Set(DATA.MCQ_QUESTIONS.map((q) => q.category))];
    const catRows = cats
      .map((c) => {
        const items = DATA.MCQ_QUESTIONS.filter((q) => q.category === c);
        const correct = state.mcqSubmitted ? items.filter((q) => state.mcqAnswers[q.id] === q.answer).length : 0;
        const pct = items.length ? Math.round((correct / items.length) * 100) : 0;
        return `
        <div style="margin-bottom:0.85rem;">
          <div style="display:flex; justify-content:space-between; font-weight:600; font-size:0.9rem;">
            <span>${escapeHtml(c)}</span>
            <span>${state.mcqSubmitted ? `${correct}/${items.length} (${pct}%)` : "Chưa nộp bài trắc nghiệm"}</span>
          </div>
          <div class="progress-bar-wrap"><div class="progress-bar-fill" style="width:${state.mcqSubmitted ? pct : 0}%"></div></div>
        </div>`;
      })
      .join("");

    const gradedEssays = Object.values(state.essayGrades);
    const avgEssay = gradedEssays.length
      ? (gradedEssays.reduce((s, g) => s + g.score10, 0) / gradedEssays.length).toFixed(1)
      : "0.0";

    const wrap = document.getElementById("statsContent");
    wrap.innerHTML = `
      <div class="grid-2">
        <div class="card">
          <h3 style="margin-top:0; color:var(--primary);">Tiến độ Trắc Nghiệm theo Nhóm Kiến thức</h3>
          ${catRows}
        </div>
        <div class="card">
          <h3 style="margin-top:0; color:var(--primary);">Tiến độ Tự Luận Phỏng Vấn</h3>
          <p>Số câu tự luận đã chấm Rubric: <strong>${gradedEssays.length} / ${DATA.ESSAY_QUESTIONS.length}</strong></p>
          <p>Điểm trung bình các câu đã viết: <strong>${avgEssay} / 10</strong></p>
          <p style="font-size:0.88rem; color:var(--muted);">
            Mục tiêu khuyến nghị trước buổi phỏng vấn: Trắc nghiệm đạt <strong>&ge; 85%</strong> (${DATA.MCQ_QUESTIONS.length} câu) và Tự luận đạt trung bình <strong>&ge; 8.0/10</strong> trên toàn bộ ${DATA.ESSAY_QUESTIONS.length} câu.
          </p>
          <button class="btn btn-danger" id="btnWipeAll" type="button">Xóa toàn bộ tiến độ để ôn lại</button>
        </div>
      </div>
      <div class="card" style="margin-top:1.1rem;">
        <h3 style="margin-top:0; color:var(--primary);">Tóm tắt 4 Điểm Đinh Cầm Tay Trước Giờ Phỏng Vấn</h3>
        <ul class="callout-list">
          <li><strong>Cách kể chuyện High-Level 60 giây (góp ý CV &amp; HR):</strong> Trình bày EKP ở mức kiến trúc &amp; kết quả: SaaS RAG &amp; MCP đa khách thuê trên VPS <strong>$0 / 1 GB RAM</strong>, nén ngữ cảnh tiết kiệm <strong>~40%</strong> token (RAGAS faithfulness/AR <strong>1.00</strong>), khóa Tenant ở DB Engine và mở rộng ReAct MCP Client — tránh sa đà đọc tên cờ hay file nội bộ ngay từ câu mở đầu.</li>
          <li><strong>Trục 3 dự án trên CV:</strong> Waterbase = BaaS 7 microservices (>=3 GB RAM, JSON Rule Engine); ARQ-RAG = Rust SIMD 4-bit Dense Retrieval-only (2 GB RAM); EKP = SaaS RAG + Agent Loop End-to-End 700 MB cap trên 1.0 GB RAM kế thừa <code>mmap</code> + nâng cấp bảo mật <code>FORCE RLS (NOBYPASSRLS)</code>, <code>Zero Raw Storage</code> &amp; SSRF/HITL Guard.</li>
          <li><strong>MCP, Agent Loop &amp; SKILL:</strong> EKP v2.7.1 vừa là <strong>MCP Server</strong> vừa là <strong>ReAct MCP Client</strong> thuần <code>asyncio</code> (không LangChain) hợp nhất <code>effort=fast|high</code> trên <code>/chat</code>, hỗ trợ gắn link MCP ngoài &amp; tự nhận diện link GitHub repo public qua <code>Git Trees</code>; tách bạch với <code>SKILL.md</code> (SOP Progressive Disclosure 3 tầng) và <code>AGENTS.md</code>.</li>
          <li><strong>CI/CD, Kiểm chứng 4 Trụ cột &amp; Trung thực kỹ thuật:</strong> Build Docker trên GitHub Actions gắn tag bất biến <code>APP_VERSION</code> (v2.7.1), auto-rollback <code>:rollback-*</code>; đạt <strong>91/91 pytest</strong>, <strong>59/59 endpoint</strong>, <strong>100% Tool Selection / Schema / Guardrail</strong> (<code>--mode real</code> Local &amp; VPS), và minh bạch giới hạn tồn đọng (TOCTOU <code>duplicate=8</code>, nén 93.53% HF-100, retry 108s khi chạm Free Tier).</li>
        </ul>
      </div>`;

    document.getElementById("btnWipeAll").addEventListener("click", () => {
      if (!confirm("Xóa toàn bộ đáp án trắc nghiệm và bài viết tự luận đã lưu?")) return;
      state.mcqAnswers = {};
      state.mcqSubmitted = false;
      state.essayDrafts = {};
      state.essayGrades = {};
      state.essayRevealed = {};
      examSubsetIds = null;
      onlyWrongMode = false;
      saveState();
      renderMcqFilters();
      renderMcqList();
      renderEssayList();
      renderStats();
    });
  }

  // Init
  applyTheme();
  renderDiffAndDiagrams();
  renderFoundFilters();
  renderFoundations();
  renderMcqFilters();
  renderMcqList();
  renderEssayList();
  updateGlobalReadiness();
})();
