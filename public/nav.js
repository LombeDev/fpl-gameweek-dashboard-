(function () {
  const THEME_STORAGE_KEY = "fpl.theme.mode";
  const API_BASE = "/api";
  const DIRECT_FPL_BASE = "https://fantasy.premierleague.com/api";

  const GROUPS = [
    {
      id: "form",
      label: "FPL Form",
      items: [
        { label: "Your Team / Gameweek", href: "index.html", page: "team" },
        { label: "Player Compare", href: "player-compare.html", page: "compare" }
      ]
    },
    {
      id: "fdr",
      label: "Fixture Difficulty",
      items: [
        { label: "FDR Matrix (Season Ticker)", href: "fdr.html", page: "fdr" }
      ]
    },
    {
      id: "predictions",
      label: "Predictions",
      items: [
        { label: "Predicted Team Goals", href: "predicted-goals.html", page: "goals" },
        { label: "Price Changes Predictor", href: "prices.html", page: "prices" }
      ]
    },
    {
      id: "suggestions",
      label: "Suggestions",
      items: [
        { label: "Penalty Takers", href: "penalty-takers.html", page: "penalties" },
        { label: "Injuries & Doubtful Takers", href: "penalty-takers.html?filter=flagged", page: "flagged" }
      ]
    }
  ];

  const CRYSTAL_BALL_SVG = `
    <svg width="26" height="26" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <circle cx="16" cy="15" r="9" fill="#ffffff" stroke="#111827" stroke-width="2.2"/>
      <polygon points="16,10.5 19.5,13 18.2,17.2 13.8,17.2 12.5,13" fill="#111827"/>
      <path d="M9 12C6.5 13.5 5.5 16.5 7 19.5" stroke="#111827" stroke-width="2.2" stroke-linecap="round"/>
      <path d="M23 12C25.5 13.5 26.5 16.5 25 19.5" stroke="#111827" stroke-width="2.2" stroke-linecap="round"/>
      <path d="M10 25.5H22L20 23H12L10 25.5Z" fill="#111827"/>
      <path d="M16 4V7M14.5 5.5H17.5" stroke="#111827" stroke-width="1.8" stroke-linecap="round"/>
    </svg>
  `;

  let nextDeadline = null; // { gw: number, timeMs: number, localStr: string }
  let countdownInterval = null;

  function getCurrentPageKey() {
    const file = (window.location.pathname.split("/").pop() || "index.html").toLowerCase();
    const params = new URLSearchParams(window.location.search);

    if (file === "player-compare.html") return "compare";
    if (file === "predicted-goals.html") return "goals";
    if (file === "prices.html") return "prices";
    if (file === "fdr.html") return "fdr";
    if (file === "penalty-takers.html") {
      return params.get("filter") === "flagged" ? "flagged" : "penalties";
    }
    return "team";
  }

  function applyTheme(mode) {
    const clean = ["dark", "light", "system"].includes(mode) ? mode : "system";
    localStorage.setItem(THEME_STORAGE_KEY, clean);

    const prefersLight = window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches;
    const useLight = clean === "light" || (clean === "system" && prefersLight);

    document.documentElement.classList.toggle("light-theme", useLight);
    document.documentElement.style.colorScheme = useLight ? "light" : "dark";
  }

  function formatCountdownParts(diffMs) {
    if (diffMs <= 0) {
      return { text: "Deadline Passed", urgent: false };
    }
    const totalSec = Math.floor(diffMs / 1000);
    const days = Math.floor(totalSec / 86400);
    const hours = Math.floor((totalSec % 86400) / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;

    const pad = (n) => String(n).padStart(2, "0");
    const parts = [];
    if (days > 0) parts.push(`${days}d`);
    parts.push(`${pad(hours)}h`, `${pad(mins)}m`, `${pad(secs)}s`);

    return {
      text: parts.join(" "),
      urgent: diffMs < 6 * 3600 * 1000 // under 6 hours
    };
  }

  function updateCountdownDom() {
    const desktopBadge = document.getElementById("fpl-nav-gw-badge");
    const desktopTimer = document.getElementById("fpl-nav-gw-timer");
    const mobileTimer = document.getElementById("fpl-mobile-gw-timer");
    const wrap = document.getElementById("fpl-nav-gw-box");

    if (!nextDeadline) {
      if (desktopTimer) desktopTimer.textContent = "Syncing...";
      if (mobileTimer) mobileTimer.textContent = "GW --";
      return;
    }

    const diffMs = nextDeadline.timeMs - Date.now();
    const { text, urgent } = formatCountdownParts(diffMs);

    if (desktopBadge) desktopBadge.textContent = `GW${nextDeadline.gw}`;
    if (desktopTimer) {
      desktopTimer.textContent = text;
      desktopTimer.classList.toggle("is-urgent", urgent);
    }
    if (wrap) {
      wrap.title = `GW${nextDeadline.gw} Deadline: ${nextDeadline.localStr}`;
    }
    if (mobileTimer) {
      mobileTimer.textContent = `GW${nextDeadline.gw}: ${text}`;
    }
  }

  async function loadNextDeadline() {
    try {
      let data = window.__fplBootstrapCache || null;
      if (!data) {
        const res = await fetch(`${API_BASE}/bootstrap-static/`, { headers: { Accept: "application/json" } });
        if (res.ok) {
          data = await res.json();
        } else {
          const direct = await fetch(`${DIRECT_FPL_BASE}/bootstrap-static/`);
          if (!direct.ok) return;
          data = await direct.json();
        }
        window.__fplBootstrapCache = data;
      }

      const events = Array.isArray(data?.events) ? data.events : [];
      const now = Date.now();
      const target =
        events.find((e) => e.is_next) ||
        events.find((e) => e.deadline_time && new Date(e.deadline_time).getTime() > now) ||
        null;

      if (target && target.deadline_time) {
        const dt = new Date(target.deadline_time);
        nextDeadline = {
          gw: target.id,
          timeMs: dt.getTime(),
          localStr: dt.toLocaleString([], {
            weekday: "short",
            day: "numeric",
            month: "short",
            hour: "2-digit",
            minute: "2-digit"
          })
        };
      }
    } catch (_) {}

    updateCountdownDom();
    if (!countdownInterval) {
      countdownInterval = setInterval(updateCountdownDom, 1000);
    }
  }

  function closeAllDesktopMenus(exceptId = null) {
    document.querySelectorAll(".fpl-dd-menu").forEach((menu) => {
      menu.classList.toggle("is-open", menu.id === exceptId);
    });
    document.querySelectorAll(".fpl-nav-trigger[data-dd-btn]").forEach((btn) => {
      const targetId = btn.getAttribute("data-dd-btn");
      const open = targetId === exceptId;
      btn.classList.toggle("is-open", open);
      btn.setAttribute("aria-expanded", String(open));
    });
  }

  function toggleMobileDrawer(forceOpen = null) {
    const panel = document.getElementById("fpl-mobile-panel");
    const btn = document.getElementById("fpl-mobile-ham");
    const openIcon = document.getElementById("fpl-ham-open-svg");
    const closeIcon = document.getElementById("fpl-ham-close-svg");
    if (!panel || !btn) return;

    const currentlyOpen = panel.classList.contains("is-open");
    const nextOpen = typeof forceOpen === "boolean" ? forceOpen : !currentlyOpen;
    panel.classList.toggle("is-open", nextOpen);
    btn.setAttribute("aria-expanded", String(nextOpen));
    if (openIcon) openIcon.style.display = nextOpen ? "none" : "block";
    if (closeIcon) closeIcon.style.display = nextOpen ? "block" : "none";
  }

  function renderNav() {
    const mount = document.getElementById("shared-fpl-nav");
    if (!mount) return;

    const currentKey = getCurrentPageKey();
    const savedTheme = localStorage.getItem(THEME_STORAGE_KEY) || "system";

    const desktopGroupsHtml = GROUPS.map((grp) => {
      const hasActive = grp.items.some((it) => it.page === currentKey);
      const ddId = `fpl-dd-${grp.id}`;
      const itemsHtml = grp.items
        .map((it) => {
          const act = it.page === currentKey ? " active" : "";
          return `<a href="${it.href}" class="fpl-dd-item${act}">${it.label}</a>`;
        })
        .join("");

      return `
        <div class="fpl-nav-group">
          <button
            type="button"
            class="fpl-nav-trigger${hasActive ? " is-active" : ""}"
            data-dd-btn="${ddId}"
            aria-expanded="false"
            aria-controls="${ddId}"
          >
            <span>${grp.label}</span>
            <span class="fpl-caret">&#9662;</span>
          </button>
          <div id="${ddId}" class="fpl-dd-menu">
            ${itemsHtml}
          </div>
        </div>
      `;
    }).join("");

    const themeMenuHtml = `
      <div class="fpl-nav-group">
        <button
          type="button"
          class="fpl-nav-trigger"
          data-dd-btn="fpl-dd-theme"
          aria-expanded="false"
          aria-controls="fpl-dd-theme"
        >
          <span>Theme</span>
          <span class="fpl-caret">&#9662;</span>
        </button>
        <div id="fpl-dd-theme" class="fpl-dd-menu">
          <button type="button" data-set-theme="dark" class="fpl-dd-item${savedTheme === "dark" ? " active" : ""}">Dark Mode</button>
          <button type="button" data-set-theme="light" class="fpl-dd-item${savedTheme === "light" ? " active" : ""}">Light Mode</button>
          <button type="button" data-set-theme="system" class="fpl-dd-item${savedTheme === "system" ? " active" : ""}">System Default</button>
        </div>
      </div>
    `;

    const desktopCountdownHtml = `
      <div id="fpl-nav-gw-box" class="fpl-gw-countdown" title="Next FPL Gameweek Deadline">
        <span id="fpl-nav-gw-badge" class="fpl-gw-badge">GW--</span>
        <span>Deadline:</span>
        <span id="fpl-nav-gw-timer" class="fpl-gw-timer">Syncing...</span>
      </div>
    `;

    const mobileSectionsHtml = GROUPS.map((grp) => {
      const subId = `fpl-msub-${grp.id}`;
      const linksHtml = grp.items
        .map((it) => {
          const act = it.page === currentKey ? " active" : "";
          return `<a href="${it.href}" class="fpl-m-link${act}"><span>${it.label}</span><span>&rsaquo;</span></a>`;
        })
        .join("");

      return `
        <div>
          <button type="button" class="fpl-m-section-btn" data-msub-btn="${subId}" aria-expanded="true">
            <span>${grp.label}</span>
            <span class="fpl-caret">&#9662;</span>
          </button>
          <div id="${subId}" class="fpl-m-sublist">
            ${linksHtml}
          </div>
        </div>
      `;
    }).join("");

    const mobileThemeSectionHtml = `
      <div>
        <button type="button" class="fpl-m-section-btn" data-msub-btn="fpl-msub-theme" aria-expanded="true">
          <span>Theme</span>
          <span class="fpl-caret">&#9662;</span>
        </button>
        <div id="fpl-msub-theme" class="fpl-m-sublist">
          <button type="button" data-set-theme="dark" class="fpl-m-link${savedTheme === "dark" ? " active" : ""}">Dark Mode</button>
          <button type="button" data-set-theme="light" class="fpl-m-link${savedTheme === "light" ? " active" : ""}">Light Mode</button>
          <button type="button" data-set-theme="system" class="fpl-m-link${savedTheme === "system" ? " active" : ""}">System Default</button>
        </div>
      </div>
    `;

    mount.innerHTML = `
      <header class="fpl-nav-root">
        <div class="fpl-nav-bar">
          <a href="index.html" class="fpl-brand-box" aria-label="FPL Form Home">
            ${CRYSTAL_BALL_SVG}
          </a>

          <nav class="fpl-desktop-items" aria-label="Main navigation">
            ${desktopGroupsHtml}
            ${themeMenuHtml}
          </nav>

          ${desktopCountdownHtml}

          <div class="fpl-mobile-strip">
            <span class="fpl-mobile-title">FPL Form</span>
            <span id="fpl-mobile-gw-timer" class="fpl-mobile-gw">GW --</span>
            <button
              id="fpl-mobile-ham"
              type="button"
              class="fpl-mobile-ham"
              aria-label="Open menu"
              aria-expanded="false"
              aria-controls="fpl-mobile-panel"
            >
              <svg id="fpl-ham-open-svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">
                <line x1="3" y1="6" x2="21" y2="6" />
                <line x1="3" y1="12" x2="21" y2="12" />
                <line x1="3" y1="18" x2="21" y2="18" />
              </svg>
              <svg id="fpl-ham-close-svg" style="display:none" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </div>
        </div>

        <nav id="fpl-mobile-panel" class="fpl-mobile-panel" aria-label="Mobile menu">
          ${mobileSectionsHtml}
          ${mobileThemeSectionHtml}
        </nav>
      </header>
    `;

    updateCountdownDom();
  }

  document.addEventListener("click", (e) => {
    const ddBtn = e.target.closest("[data-dd-btn]");
    if (ddBtn) {
      e.preventDefault();
      e.stopPropagation();
      const targetId = ddBtn.getAttribute("data-dd-btn");
      const menu = document.getElementById(targetId);
      const willOpen = menu ? !menu.classList.contains("is-open") : false;
      closeAllDesktopMenus(willOpen ? targetId : null);
      return;
    }

    const hamBtn = e.target.closest("#fpl-mobile-ham");
    if (hamBtn) {
      e.preventDefault();
      e.stopPropagation();
      toggleMobileDrawer();
      return;
    }

    const mSubBtn = e.target.closest("[data-msub-btn]");
    if (mSubBtn) {
      e.preventDefault();
      const subId = mSubBtn.getAttribute("data-msub-btn");
      const sub = document.getElementById(subId);
      if (sub) {
        const willCollapse = !sub.classList.contains("is-collapsed");
        sub.classList.toggle("is-collapsed", willCollapse);
        mSubBtn.setAttribute("aria-expanded", String(!willCollapse));
      }
      return;
    }

    const themeBtn = e.target.closest("[data-set-theme]");
    if (themeBtn) {
      e.preventDefault();
      applyTheme(themeBtn.getAttribute("data-set-theme"));
      renderNav();
      return;
    }

    if (!e.target.closest(".fpl-nav-group")) {
      closeAllDesktopMenus(null);
    }

    if (e.target.closest("#fpl-mobile-panel a")) {
      toggleMobileDrawer(false);
      return;
    }

    const panel = document.getElementById("fpl-mobile-panel");
    if (panel && panel.classList.contains("is-open") && !panel.contains(e.target)) {
      toggleMobileDrawer(false);
    }
  });

  applyTheme(localStorage.getItem(THEME_STORAGE_KEY) || "system");

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => {
      renderNav();
      loadNextDeadline();
    });
  } else {
    renderNav();
    loadNextDeadline();
  }
})();
