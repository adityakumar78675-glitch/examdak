/* ExamDak Static Portal — Pure Client-Side Logic
 * Loads verified public alerts from data/alerts.json (no backend, no secrets).
 */

(() => {
  "use strict";

  const TELEGRAM_CHANNEL_URL = "https://t.me/ExamDak";
  const DATA_URL = "data/alerts.json";
  const INITIAL_COLUMN_LIMIT = 12;

  const CATEGORIES = [
    { slug: "job-form", label: "Latest Jobs", icon: "📢" },
    { slug: "admit-card", label: "Admit Cards", icon: "🎫" },
    { slug: "result", label: "Results", icon: "🏆" },
    { slug: "answer-key", label: "Answer Keys", icon: "📝" },
    { slug: "exam-update", label: "Exam Updates", icon: "📌" },
  ];

  const TAG_FILTERS = [
    { slug: "tag:Scholarship", label: "Scholarships", tag: "Scholarship", icon: "🎓" },
    { slug: "tag:SarkariYojana", label: "Sarkari Yojana", tag: "SarkariYojana", icon: "🏛️" },
  ];

  const CATEGORY_MAP = new Map(CATEGORIES.map((c) => [c.slug, c]));
  const TAG_FILTER_MAP = new Map(TAG_FILTERS.map((t) => [t.slug, t]));

  const state = {
    alerts: [],
    byId: new Map(),
    category: "all",
    query: "",
    expandedCols: new Set(),
    lastFocusEl: null,
  };

  // DOM references
  const els = {
    liveBadgeText: document.getElementById("live-badge-text"),
    tickerTrack: document.getElementById("ticker-track"),
    searchInput: document.getElementById("search-input"),
    searchClear: document.getElementById("search-clear"),
    filterPills: document.getElementById("filter-pills"),
    statsStrip: document.getElementById("stats-strip"),
    resultsMeta: document.getElementById("results-meta"),
    resultsMetaText: document.getElementById("results-meta-text"),
    resetFilters: document.getElementById("reset-filters"),
    alertsRoot: document.getElementById("alerts-root"),
    brandHome: document.getElementById("brand-home"),
    modal: document.getElementById("alert-modal"),
    modalBadges: document.getElementById("modal-badges"),
    modalClose: document.getElementById("modal-close"),
    modalTitle: document.getElementById("modal-title"),
    modalSubtitle: document.getElementById("modal-subtitle"),
    modalTableBody: document.getElementById("modal-table-body"),
    modalOfficialBox: document.getElementById("modal-official-box"),
    modalActions: document.getElementById("modal-actions"),
    modalTags: document.getElementById("modal-tags"),
    modalRelated: document.getElementById("modal-related"),
    modalRelatedList: document.getElementById("modal-related-list"),
    toast: document.getElementById("toast"),
    footerYear: document.getElementById("footer-year"),
  };

  let toastTimer = null;

  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function safeHttpUrl(raw) {
    if (!raw || typeof raw !== "string") return "";
    try {
      const parsed = new URL(raw.trim());
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        return parsed.href;
      }
    } catch {
      return "";
    }
    return "";
  }

  function getHost(url) {
    try {
      return new URL(url).hostname.replace(/^www\./i, "");
    } catch {
      return url;
    }
  }

  function formatDateIST(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    try {
      return d.toLocaleDateString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        timeZone: "Asia/Kolkata",
      });
    } catch {
      return d.toISOString().slice(0, 10);
    }
  }

  function statusTone(status) {
    const s = String(status || "").toLowerCase();
    if (!s) return "";
    if (/closing|last date|correction/.test(s)) return "status-red";
    if (/released|declared|applications open|active/.test(s)) return "status-emerald";
    if (/upcoming/.test(s)) return "status-amber";
    if (/exam city/.test(s)) return "status-blue";
    return "status-neutral";
  }

  function isUrgentStatus(status) {
    return /closing|last date|correction/i.test(String(status || ""));
  }

  function pickKeyDate(alert) {
    if (!Array.isArray(alert.dates) || alert.dates.length === 0) return null;
    const priority = ["Last Date", "Exam Date", "Admit Card Date", "Skill Test Date", "Mains Exam Date", "Pre Exam Date", "Start Date"];
    for (const key of priority) {
      const found = alert.dates.find((d) => d.label && d.label.toLowerCase().includes(key.toLowerCase()));
      if (found) return found;
    }
    return alert.dates[0];
  }

  function buildSearchText(alert) {
    const dateText = (alert.dates || []).map((d) => `${d.label} ${d.value}`).join(" ");
    const notesText = (alert.notes || []).join(" ");
    const tagsText = (alert.tags || []).join(" ");
    return [
      alert.title,
      alert.organization,
      alert.category,
      alert.status,
      alert.posts,
      alert.eligibility,
      alert.vacancies,
      dateText,
      notesText,
      tagsText,
      alert.officialUrl ? getHost(alert.officialUrl) : "",
    ]
      .join(" ")
      .toLowerCase();
  }

  function showToast(message) {
    if (!els.toast) return;
    els.toast.textContent = message;
    els.toast.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      els.toast.hidden = true;
    }, 2400);
  }

  function getShareUrl(alertId) {
    const base = window.location.href.split("#")[0];
    return `${base}#alert/${encodeURIComponent(alertId)}`;
  }

  function getFilteredAlerts() {
    const q = state.query.trim().toLowerCase();
    const terms = q ? q.split(/\s+/).filter(Boolean) : [];

    return state.alerts.filter((alert) => {
      if (state.category !== "all") {
        const tagFilter = TAG_FILTER_MAP.get(state.category);
        if (tagFilter) {
          const tags = Array.isArray(alert.tags) ? alert.tags : [];
          if (!tags.some((t) => String(t).toLowerCase() === tagFilter.tag.toLowerCase())) {
            return false;
          }
        } else if (alert.categorySlug !== state.category) {
          return false;
        }
      }
      if (terms.length === 0) return true;
      return terms.every((term) => alert._search.includes(term));
    });
  }

  function updateCounts() {
    const counts = { all: state.alerts.length };
    for (const cat of CATEGORIES) counts[cat.slug] = 0;
    for (const tf of TAG_FILTERS) counts[tf.slug] = 0;
    for (const a of state.alerts) {
      counts[a.categorySlug] = (counts[a.categorySlug] || 0) + 1;
      const tags = Array.isArray(a.tags) ? a.tags : [];
      for (const tf of TAG_FILTERS) {
        if (tags.some((t) => String(t).toLowerCase() === tf.tag.toLowerCase())) {
          counts[tf.slug] = (counts[tf.slug] || 0) + 1;
        }
      }
    }

    if (els.liveBadgeText) {
      els.liveBadgeText.textContent = `${counts.all} Verified Alerts`;
    }

    document.querySelectorAll("[data-count]").forEach((node) => {
      const key = node.getAttribute("data-count");
      node.textContent = String(counts[key] ?? 0);
    });

    for (const cat of CATEGORIES) {
      const statEl = document.getElementById(`stat-${cat.slug}`);
      if (statEl) statEl.textContent = String(counts[cat.slug] ?? 0);
    }
  }

  function renderTicker() {
    if (!els.tickerTrack || state.alerts.length === 0) return;
    const urgent = state.alerts.filter((a) => isUrgentStatus(a.status)).slice(0, 6);
    const latest = state.alerts.filter((a) => !isUrgentStatus(a.status)).slice(0, 6);
    const items = [...urgent, ...latest].slice(0, 12);
    if (items.length === 0) return;

    const html = items
      .map((a) => {
        const tag = isUrgentStatus(a.status)
          ? `<span class="ticker-tag urgent">${escapeHtml(a.status || "Urgent")}</span>`
          : `<span class="ticker-tag">${escapeHtml(a.category)}</span>`;
        return `<a class="ticker-item" href="#alert/${encodeURIComponent(a.id)}">${tag}<span>${escapeHtml(a.title)}</span></a>`;
      })
      .join("");

    // Duplicate track for seamless CSS loop
    els.tickerTrack.innerHTML = html + html;
  }

  function renderCompactRow(alert) {
    const tone = statusTone(alert.status);
    const keyDate = pickKeyDate(alert);
    const urgent = isUrgentStatus(alert.status);

    const chips = [];
    if (alert.status && tone) {
      chips.push(`<span class="status-badge ${tone}">${escapeHtml(alert.status)}</span>`);
    }
    if (alert.organization) {
      chips.push(`<span class="org-chip">${escapeHtml(alert.organization)}</span>`);
    }
    if (alert.vacancies) {
      chips.push(`<span class="vac-chip">${escapeHtml(alert.vacancies)} Posts</span>`);
    }
    if (keyDate) {
      const cls = urgent || /last date/i.test(keyDate.label) ? "date-chip urgent" : "date-chip";
      chips.push(
        `<span class="${cls}">${escapeHtml(keyDate.label)}: ${escapeHtml(keyDate.value)}</span>`
      );
    }

    return `
      <li class="alert-item">
        <a class="alert-link" href="#alert/${encodeURIComponent(alert.id)}">
          <span class="alert-link-title">${escapeHtml(alert.title)}</span>
          ${chips.length ? `<span class="alert-meta-row">${chips.join("")}</span>` : ""}
        </a>
      </li>
    `;
  }

  function renderExpandedCard(alert) {
    const cat = CATEGORY_MAP.get(alert.categorySlug);
    const tone = statusTone(alert.status);
    const keyDate = pickKeyDate(alert);
    const urgent = isUrgentStatus(alert.status);
    const pubDate = formatDateIST(alert.publishedAt);

    const details = [];
    if (alert.organization) {
      details.push(`<span class="org-chip">${escapeHtml(alert.organization)}</span>`);
    }
    if (alert.vacancies) {
      details.push(`<span class="vac-chip">${escapeHtml(alert.vacancies)} Vacancies</span>`);
    }
    if (alert.eligibility) {
      details.push(`<span>${escapeHtml(alert.eligibility)}</span>`);
    }
    if (keyDate) {
      const cls = urgent || /last date/i.test(keyDate.label) ? "date-chip urgent" : "date-chip";
      details.push(
        `<span class="${cls}">${escapeHtml(keyDate.label)}: ${escapeHtml(keyDate.value)}</span>`
      );
    }

    return `
      <a class="alert-card" data-cat="${escapeHtml(alert.categorySlug)}" href="#alert/${encodeURIComponent(alert.id)}">
        <div class="card-top">
          <span class="cat-label">${escapeHtml(cat ? `${cat.icon} ${cat.label}` : alert.category)}</span>
          ${alert.status && tone ? `<span class="status-badge ${tone}">${escapeHtml(alert.status)}</span>` : ""}
        </div>
        <h3 class="card-title">${escapeHtml(alert.title)}</h3>
        ${details.length ? `<div class="card-details">${details.join(" &middot; ")}</div>` : ""}
        <div class="card-bottom">
          <span>${pubDate ? `Posted ${escapeHtml(pubDate)}` : "Verified Alert"}</span>
          <span class="card-cta">View Details &rarr;</span>
        </div>
      </a>
    `;
  }

  function renderBoardView(filtered) {
    const grouped = new Map(CATEGORIES.map((c) => [c.slug, []]));
    for (const a of filtered) {
      const list = grouped.get(a.categorySlug);
      if (list) list.push(a);
    }

    const html = CATEGORIES.map((cat) => {
      const items = grouped.get(cat.slug) || [];
      const expanded = state.expandedCols.has(cat.slug);
      const visible = expanded ? items : items.slice(0, INITIAL_COLUMN_LIMIT);
      const remaining = items.length - visible.length;

      return `
        <section class="section-box" data-cat="${escapeHtml(cat.slug)}" aria-label="${escapeHtml(cat.label)}">
          <header class="section-head">
            <h2 class="section-title">
              <span aria-hidden="true">${cat.icon}</span>
              <span>${escapeHtml(cat.label)}</span>
            </h2>
            <span class="section-count">${items.length}</span>
          </header>
          <ul class="alert-list">
            ${
              visible.length > 0
                ? visible.map(renderCompactRow).join("")
                : `<li class="alert-item"><div class="alert-link"><span class="alert-meta-row">No alerts in this category.</span></div></li>`
            }
          </ul>
          ${
            items.length > INITIAL_COLUMN_LIMIT
              ? `<div class="section-foot">
                  <button type="button" class="btn-show-more" data-toggle-col="${escapeHtml(cat.slug)}">
                    ${expanded ? "Show Less" : `Show All ${items.length} (+${remaining} more)`}
                  </button>
                </div>`
              : ""
          }
        </section>
      `;
    }).join("");

    els.alertsRoot.innerHTML = `<div class="board-grid">${html}</div>`;
  }

  function renderAlerts() {
    const filtered = getFilteredAlerts();
    const isFiltering = state.category !== "all" || state.query.trim().length > 0;

    // Update active pill state
    els.filterPills.querySelectorAll(".pill").forEach((btn) => {
      const active = btn.getAttribute("data-category") === state.category;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
    });

    // Update results summary bar
    if (isFiltering) {
      const parts = [`Showing <strong>${filtered.length}</strong> of ${state.alerts.length} alerts`];
      if (state.category !== "all") {
        const cat = CATEGORY_MAP.get(state.category) || TAG_FILTER_MAP.get(state.category);
        if (cat) parts.push(`in <strong>${escapeHtml(cat.label)}</strong>`);
      }
      if (state.query.trim()) {
        parts.push(`matching &ldquo;<strong>${escapeHtml(state.query.trim())}</strong>&rdquo;`);
      }
      els.resultsMetaText.innerHTML = parts.join(" ");
      els.resultsMeta.hidden = false;
    } else {
      els.resultsMeta.hidden = true;
    }

    if (filtered.length === 0) {
      els.alertsRoot.innerHTML = `
        <div class="empty-state">
          <h2>No matching alerts found</h2>
          <p>Try another keyword (like SSC, RRB, Police, Result, Admit Card) or clear your filters.</p>
          <button type="button" class="btn-reset" id="empty-reset-btn">Show all ${state.alerts.length} alerts</button>
        </div>
      `;
      const btn = document.getElementById("empty-reset-btn");
      if (btn) btn.addEventListener("click", resetAllFilters);
      return;
    }

    if (!isFiltering) {
      renderBoardView(filtered);
    } else {
      els.alertsRoot.innerHTML = `<div class="expanded-grid">${filtered.map(renderExpandedCard).join("")}</div>`;
    }
  }

  function resetAllFilters() {
    state.category = "all";
    state.query = "";
    els.searchInput.value = "";
    els.searchClear.hidden = true;
    renderAlerts();
  }

  function openModal(alertId, pushHash = false) {
    const alert = state.byId.get(alertId);
    if (!alert) return;

    state.lastFocusEl = document.activeElement;
    const cat = CATEGORY_MAP.get(alert.categorySlug);
    const tone = statusTone(alert.status);
    const officialUrl = safeHttpUrl(alert.officialUrl);
    const tgPostUrl = alert.tgMessageId
      ? `${TELEGRAM_CHANNEL_URL}/${encodeURIComponent(String(alert.tgMessageId))}`
      : TELEGRAM_CHANNEL_URL;
    const shareUrl = getShareUrl(alert.id);
    const pubDate = formatDateIST(alert.publishedAt);

    // Badges
    els.modalBadges.innerHTML = [
      `<span class="modal-cat-badge">${escapeHtml(cat ? `${cat.icon} ${cat.label}` : alert.category)}</span>`,
      alert.status && tone
        ? `<span class="status-badge ${tone}">${escapeHtml(alert.status)}</span>`
        : "",
    ]
      .filter(Boolean)
      .join("");

    // Title & subtitle
    els.modalTitle.textContent = alert.title;
    const subParts = [];
    if (alert.organization) subParts.push(alert.organization);
    if (pubDate) subParts.push(`Posted ${pubDate}`);
    if (alert.tgMessageId) subParts.push(`Alert #${alert.tgMessageId}`);
    els.modalSubtitle.textContent = subParts.join(" · ");

    // Structured detail table rows
    const rows = [];
    if (alert.organization) {
      rows.push(["Organization", escapeHtml(alert.organization)]);
    }
    if (alert.vacancies) {
      rows.push([
        "Total Vacancies",
        `<span class="vac-highlight">${escapeHtml(alert.vacancies)} Posts</span>`,
      ]);
    }
    if (alert.posts) {
      rows.push(["Post(s)", escapeHtml(alert.posts)]);
    }
    if (alert.eligibility) {
      rows.push(["Eligibility", escapeHtml(alert.eligibility)]);
    }
    if (Array.isArray(alert.dates) && alert.dates.length > 0) {
      const items = alert.dates
        .map((d) => {
          const isLast = /last date/i.test(d.label);
          const valHtml = isLast
            ? `<span class="highlight-val">${escapeHtml(d.value)}</span>`
            : escapeHtml(d.value);
          return `<li><strong>${escapeHtml(d.label)}:</strong> ${valHtml}</li>`;
        })
        .join("");
      rows.push(["Important Dates", `<ul class="date-list">${items}</ul>`]);
    }
    if (Array.isArray(alert.notes) && alert.notes.length > 0) {
      const items = alert.notes.map((n) => `<li>${escapeHtml(n)}</li>`).join("");
      rows.push(["Important Notes", `<ul class="notes-list">${items}</ul>`]);
    }
    if (alert.status) {
      rows.push(["Status", escapeHtml(alert.status)]);
    }
    if (pubDate) {
      rows.push(["Alert Date", escapeHtml(pubDate)]);
    }

    els.modalTableBody.innerHTML = rows
      .map(([k, v]) => `<tr><th scope="row">${k}</th><td>${v}</td></tr>`)
      .join("");

    // Official link box
    if (officialUrl) {
      const host = getHost(officialUrl);
      els.modalOfficialBox.className = "official-box verified";
      els.modalOfficialBox.innerHTML = `
        <div class="official-box-text">
          <strong>Direct Official Government / Agency Portal</strong>
          <span class="official-host">${escapeHtml(host)}</span>
        </div>
        <a
          href="${escapeHtml(officialUrl)}"
          target="_blank"
          rel="noopener noreferrer"
          class="btn-official"
        >
          <span>Open Official Link</span>
          <span aria-hidden="true">&#8599;</span>
        </a>
      `;
    } else {
      els.modalOfficialBox.className = "official-box";
      els.modalOfficialBox.innerHTML = `
        <div class="official-box-text">
          <strong>Verify Directly on the Official Portal</strong>
          <span>This alert does not include a direct URL yet. Check the official government/agency portal directly — ExamDak never links to unofficial aggregator sites.</span>
        </div>
      `;
    }

    // Share & Telegram actions
    const waLines = [`*${alert.title}*`];
    if (alert.organization) waLines.push(`Org: ${alert.organization}`);
    if (alert.vacancies) waLines.push(`Vacancies: ${alert.vacancies}`);
    const keyDate = pickKeyDate(alert);
    if (keyDate) waLines.push(`${keyDate.label}: ${keyDate.value}`);
    if (officialUrl) waLines.push(`Official Link: ${officialUrl}`);
    waLines.push(`Details: ${shareUrl}`);
    waLines.push(`Telegram: ${TELEGRAM_CHANNEL_URL}`);
    const waUrl = `https://wa.me/?text=${encodeURIComponent(waLines.join("\n"))}`;

    els.modalActions.innerHTML = `
      <button type="button" class="btn-action" id="btn-copy-link">
        <span aria-hidden="true">&#128279;</span> Copy Link
      </button>
      <a
        href="${escapeHtml(waUrl)}"
        target="_blank"
        rel="noopener noreferrer"
        class="btn-action btn-whatsapp"
      >
        Share on WhatsApp
      </a>
      <a
        href="${escapeHtml(tgPostUrl)}"
        target="_blank"
        rel="noopener noreferrer"
        class="btn-action btn-tg-subtle"
      >
        View on Telegram (#${escapeHtml(String(alert.tgMessageId))})
      </a>
    `;

    const copyBtn = document.getElementById("btn-copy-link");
    if (copyBtn) {
      copyBtn.addEventListener("click", async () => {
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(shareUrl);
          } else {
            const ta = document.createElement("textarea");
            ta.value = shareUrl;
            ta.style.position = "fixed";
            ta.style.opacity = "0";
            document.body.appendChild(ta);
            ta.select();
            document.execCommand("copy");
            document.body.removeChild(ta);
          }
          showToast("Shareable alert link copied!");
        } catch {
          showToast("Could not copy automatically — copy URL from address bar.");
        }
      });
    }

    // Tags
    if (Array.isArray(alert.tags) && alert.tags.length > 0) {
      els.modalTags.innerHTML = alert.tags
        .map(
          (t) =>
            `<button type="button" class="tag-btn" data-tag="${escapeHtml(t)}">#${escapeHtml(t)}</button>`
        )
        .join("");
      els.modalTags.querySelectorAll(".tag-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
          const tag = btn.getAttribute("data-tag") || "";
          closeModal(true);
          state.category = "all";
          state.query = tag;
          els.searchInput.value = tag;
          els.searchClear.hidden = !tag;
          renderAlerts();
          window.scrollTo({ top: 0, behavior: "smooth" });
        });
      });
    } else {
      els.modalTags.innerHTML = "";
    }

    // Related alerts
    const related = state.alerts
      .filter((a) => a.categorySlug === alert.categorySlug && a.id !== alert.id)
      .slice(0, 4);
    if (related.length > 0) {
      els.modalRelatedList.innerHTML = related
        .map(
          (r) =>
            `<li><a href="#alert/${encodeURIComponent(r.id)}">${escapeHtml(r.title)}</a></li>`
        )
        .join("");
      els.modalRelated.hidden = false;
    } else {
      els.modalRelated.hidden = true;
    }

    els.modal.hidden = false;
    document.body.style.overflow = "hidden";
    els.modalClose.focus();

    if (pushHash) {
      const targetHash = `#alert/${encodeURIComponent(alert.id)}`;
      if (window.location.hash !== targetHash) {
        history.replaceState(null, "", targetHash);
      }
    }
  }

  function closeModal(clearHash = false) {
    if (els.modal.hidden) return;
    els.modal.hidden = true;
    document.body.style.overflow = "";
    if (clearHash && window.location.hash.startsWith("#alert/")) {
      history.replaceState(null, "", window.location.pathname + window.location.search);
    }
    if (state.lastFocusEl && typeof state.lastFocusEl.focus === "function") {
      state.lastFocusEl.focus();
    }
  }

  function handleHashRoute() {
    const hash = window.location.hash || "";
    if (hash.startsWith("#alert/")) {
      const id = decodeURIComponent(hash.slice("#alert/".length));
      if (state.byId.has(id)) {
        openModal(id, false);
        return;
      }
    }
    closeModal(false);
  }

  function bindEvents() {
    // Search input
    els.searchInput.addEventListener("input", () => {
      state.query = els.searchInput.value;
      els.searchClear.hidden = !state.query;
      renderAlerts();
    });

    els.searchClear.addEventListener("click", () => {
      state.query = "";
      els.searchInput.value = "";
      els.searchClear.hidden = true;
      els.searchInput.focus();
      renderAlerts();
    });

    // Category filter pills
    els.filterPills.addEventListener("click", (e) => {
      const btn = e.target.closest(".pill");
      if (!btn) return;
      state.category = btn.getAttribute("data-category") || "all";
      renderAlerts();
    });

    // Stats strip quick jump
    els.statsStrip.addEventListener("click", (e) => {
      const card = e.target.closest("[data-jump]");
      if (!card) return;
      const slug = card.getAttribute("data-jump");
      state.category = state.category === slug ? "all" : slug;
      renderAlerts();
      const target = document.getElementById("alerts-root");
      if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
    });

    // Reset button
    els.resetFilters.addEventListener("click", resetAllFilters);

    // Home brand click resets
    els.brandHome.addEventListener("click", (e) => {
      e.preventDefault();
      resetAllFilters();
      closeModal(true);
      window.scrollTo({ top: 0, behavior: "smooth" });
    });

    // Delegated click for Show More inside columns
    els.alertsRoot.addEventListener("click", (e) => {
      const toggleBtn = e.target.closest("[data-toggle-col]");
      if (!toggleBtn) return;
      const slug = toggleBtn.getAttribute("data-toggle-col");
      if (state.expandedCols.has(slug)) {
        state.expandedCols.delete(slug);
      } else {
        state.expandedCols.add(slug);
      }
      renderAlerts();
    });

    // Modal close events
    els.modalClose.addEventListener("click", () => closeModal(true));
    els.modal.addEventListener("click", (e) => {
      if (e.target === els.modal) closeModal(true);
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !els.modal.hidden) {
        closeModal(true);
      }
    });

    window.addEventListener("hashchange", handleHashRoute);
  }

  async function init() {
    if (els.footerYear) {
      els.footerYear.textContent = String(new Date().getFullYear());
    }
    bindEvents();

    try {
      const res = await fetch(DATA_URL, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (!Array.isArray(data)) throw new Error("Invalid alerts format");

      state.alerts = data.map((item) => ({
        ...item,
        _search: buildSearchText(item),
      }));
      state.byId = new Map(state.alerts.map((a) => [a.id, a]));

      updateCounts();
      renderTicker();
      renderAlerts();
      handleHashRoute();
    } catch (err) {
      console.error("Failed to load ExamDak alerts:", err);
      els.alertsRoot.innerHTML = `
        <div class="error-state">
          <h2>Unable to load alerts right now</h2>
          <p>
            Please refresh the page, or check live updates directly on our Telegram channel:
            <a href="${TELEGRAM_CHANNEL_URL}" target="_blank" rel="noopener noreferrer">t.me/ExamDak</a>.
          </p>
        </div>
      `;
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
