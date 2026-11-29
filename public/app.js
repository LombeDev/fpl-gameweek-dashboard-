/* =========================================================================
   LIVE FPL ENDPOINT CONFIGURATION (NO DEFAULT TEAM ID)
   ========================================================================= */
const API_BASE = "/api";

const SESSION_KEY = "fpl.session"; // { teamId, leagueId } kept in localStorage, never in the URL
const THEME_MEDIA_QUERY = "(prefers-color-scheme: light)";

const appState = {
  teamId: null,
  gw: null,
  selectedLeagueId: null,
  standingsView: "Standard View",
  activePitchView: false,
  oppPitchView: true,
  selectedOpponentId: null,
  expandedLeagueEntryId: null, // Inline expand-down row in mini-league table
  col3Mode: "opponent",
  bottomSubTab: "other",
  expandedFixtureId: null,
  theme: "dark",

  // Live FPL API caches
  bootstrap: null,
  elementsById: new Map(),
  teamsById: new Map(),
  elementTypesById: new Map(),
  events: [],
  entry: null,
  history: null,
  picksData: null,
  oppPicksData: null,
  picksCacheByEntry: new Map(), // `${entryId}_${gw}` -> picksData
  livePlayersById: new Map(),
  standingsData: null,
  leagueEntryDetails: new Map(), // entryId -> { cap, chip, inPlay, toStart, gwNet }
  fixtures: []
};

let __deadlineIntervalId = null;

/* =========================================================================
   AUTOMATIC SYSTEM THEME SYNC (LIGHT / DARK, NO BUTTONS)
   ========================================================================= */
function syncSystemTheme() {
  const prefersLight =
    typeof window.matchMedia === "function" &&
    window.matchMedia(THEME_MEDIA_QUERY).matches;

  appState.theme = prefersLight ? "light" : "dark";
  document.documentElement.classList.toggle("light-mode", prefersLight);
  document.documentElement.style.colorScheme = prefersLight ? "light" : "dark";
}

function initSystemTheme() {
  syncSystemTheme();
  if (typeof window.matchMedia !== "function") return;

  const mediaQuery = window.matchMedia(THEME_MEDIA_QUERY);
  if (typeof mediaQuery.addEventListener === "function") {
    mediaQuery.addEventListener("change", syncSystemTheme);
  } else if (typeof mediaQuery.addListener === "function") {
    mediaQuery.addListener(syncSystemTheme);
  }
}

/* =========================================================================
   CENTERED GREEN LOADING SPINNER HELPER (NO "LOADING..." TEXT)
   ========================================================================= */
function renderCenteredSpinnerHtml(minHeightPx = 72) {
  return `
    <div class="fpl-spinner-wrap" style="min-height: ${minHeightPx}px;" role="status" aria-label="In progress">
      <div class="fpl-spinner-green"></div>
    </div>
  `;
}

function showCenterLoadingOverlay() {
  let overlay = document.getElementById("fpl-center-loading-overlay");
  if (!overlay) {
    overlay = document.createElement("div");
    overlay.id = "fpl-center-loading-overlay";
    overlay.style.cssText =
      "position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;background:rgba(17,19,23,0.68);backdrop-filter:blur(2px);";
    overlay.innerHTML = `<div class="fpl-spinner-green" style="width:40px;height:40px;border-width:4px;"></div>`;
    document.body.appendChild(overlay);
  }
  overlay.classList.remove("hidden");
  overlay.style.display = "flex";
}

function hideCenterLoadingOverlay() {
  const overlay = document.getElementById("fpl-center-loading-overlay");
  if (overlay) {
    overlay.classList.add("hidden");
    overlay.style.display = "none";
  }
}

/* =========================================================================
   FETCH & OFFICIAL FPL JERSEY HELPERS
   ========================================================================= */
async function fetchFplJson(endpointPath) {
  const cleanPath = endpointPath.startsWith("/") ? endpointPath : `/${endpointPath}`;
  const res = await fetch(`${API_BASE}${cleanPath}`, {
    headers: { Accept: "application/json" }
  });
  if (!res.ok) {
    throw new Error(`FPL API ${res.status} on ${cleanPath}`);
  }
  const type = res.headers.get("content-type") || "";
  if (!type.includes("json")) {
    throw new Error(
      `${API_BASE} is not being served by the Worker (got ${type || "no content type"}). Run it with "npm run dev" or deploy it to Cloudflare Pages.`
    );
  }
  return res.json();
}

async function fetchPicksCached(entryId, gw) {
  const key = `${entryId}_${gw}`;
  if (appState.picksCacheByEntry.has(key)) {
    return appState.picksCacheByEntry.get(key);
  }
  if (String(entryId) === String(appState.teamId) && appState.picksData && Number(appState.gw) === Number(gw)) {
    appState.picksCacheByEntry.set(key, appState.picksData);
    return appState.picksData;
  }
  const data = await fetchFplJson(`/entry/${entryId}/event/${gw}/picks/`);
  appState.picksCacheByEntry.set(key, data);
  return data;
}

function getOfficialShirtUrl(teamCode, isGoalkeeper = false) {
  if (!teamCode) return "";
  const suffix = isGoalkeeper ? `${teamCode}_1-66.png` : `${teamCode}-66.png`;
  return `https://fantasy.premierleague.com/dist/img/shirts/standard/shirt_${suffix}`;
}

function renderOfficialJerseyHtml(teamCode, isGoalkeeper = false, sizeClass = "w-4 h-4") {
  const url = getOfficialShirtUrl(teamCode, isGoalkeeper);
  const fallbackFill = isGoalkeeper ? "#eab308" : "#dc2626";
  return `
    <img
      src="${url}"
      alt="Kit"
      class="${sizeClass} object-contain inline-block shrink-0"
      onerror="this.onerror=null;this.src='data:image/svg+xml;utf8,<svg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 24 24%22><path d=%22M6 4L2 8l3 3 2-1.5V20h10V9.5L19 11l3-3-4-4-3 2c-1.2.8-4.8.8-6 0L6 4z%22 fill=%22${encodeURIComponent(fallbackFill)}%22 stroke=%22%23111%22 stroke-width=%221.5%22/></svg>';"
    />
  `;
}

function formatChipShort(chipName) {
  if (!chipName) return null;
  const map = {
    wildcard: "WC",
    freehit: "FH",
    bboost: "BB",
    "3xc": "TC"
  };
  return map[chipName] || String(chipName).toUpperCase();
}

function showToast(msg) {
  const banner = document.getElementById("toast-banner");
  const text = document.getElementById("toast-text");
  if (!banner || !text) return;
  text.textContent = msg;
  banner.classList.remove("hidden");
  clearTimeout(window.__toastTimer);
  window.__toastTimer = setTimeout(() => {
    banner.classList.add("hidden");
  }, 3000);
}

function setLoginError(msg) {
  const el = document.getElementById("login-error-msg");
  if (!el) return;
  if (!msg) {
    el.textContent = "";
    el.classList.add("hidden");
  } else {
    el.textContent = msg;
    el.classList.remove("hidden");
  }
}

function focusTeamIdInput() {
  const input = document.getElementById("team-id-input");
  if (input) input.focus();
}

/* =========================================================================
   GAMEWEEK DEADLINE COUNTDOWN
   ========================================================================= */
function getTargetDeadlineEvent() {
  if (!appState.events || !appState.events.length) return null;
  if (appState.gw) {
    const selectedEv = appState.events.find((e) => Number(e.id) === Number(appState.gw));
    if (selectedEv && selectedEv.deadline_time) return selectedEv;
  }
  return (
    appState.events.find((e) => e.is_next) ||
    appState.events.find((e) => e.is_current) ||
    appState.events[appState.events.length - 1]
  );
}

function formatCountdownRemaining(deadlineIso) {
  if (!deadlineIso) return "Deadline: --";
  const targetMs = new Date(deadlineIso).getTime();
  if (Number.isNaN(targetMs)) return "Deadline: --";

  const diffMs = targetMs - Date.now();
  if (diffMs <= 0) {
    return "GW Deadline Passed";
  }

  const totalSec = Math.floor(diffMs / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;

  const pad = (n) => String(n).padStart(2, "0");
  if (days > 0) {
    return `GW Deadline: ${days}d ${pad(hours)}h ${pad(mins)}m ${pad(secs)}s`;
  }
  return `GW Deadline: ${pad(hours)}h ${pad(mins)}m ${pad(secs)}s`;
}

function updateDeadlineCountdown() {
  const el = document.getElementById("gw-deadline-countdown");
  if (!el) return;

  const ev = getTargetDeadlineEvent();
  if (!ev || !ev.deadline_time) {
    el.textContent = "Deadline: --";
    return;
  }

  const isPassed = new Date(ev.deadline_time).getTime() <= Date.now();
  el.textContent = `GW ${ev.id} · ${formatCountdownRemaining(ev.deadline_time)}`;
  el.title = `Deadline: ${new Date(ev.deadline_time).toLocaleString()}`;

  if (isPassed) {
    el.className = "text-[11px] font-semibold px-2 py-0.5 rounded bg-[#2b2e33] border border-[#3d424a] text-gray-300 whitespace-nowrap";
  } else {
    el.className = "text-[11px] font-semibold px-2 py-0.5 rounded bg-[#1b2e22] border border-[#2e6f40] text-[#4ade80] whitespace-nowrap";
  }
}

function startDeadlineTicker() {
  updateDeadlineCountdown();
  if (__deadlineIntervalId) clearInterval(__deadlineIntervalId);
  __deadlineIntervalId = setInterval(updateDeadlineCountdown, 1000);
}

/* =========================================================================
   LOGIN & TEAM ID ENTRY (STRICTLY REQUIRES AN ENTERED TEAM ID)
   ========================================================================= */
async function handleTeamIdSubmit() {
  const input = document.getElementById("team-id-input");
  const raw = (input ? input.value : "").trim();

  if (!/^\d+$/.test(raw)) {
    setLoginError("Please enter a valid numeric FPL Team ID (for example: 123456).");
    if (input) input.focus();
    return;
  }

  setLoginError("");
  await loadUserByTeamId(raw);
}

async function handleTeamNameSubmit() {
  const nameInput = document.getElementById("team-name-input");
  const idInput = document.getElementById("team-id-input");
  const rawName = (nameInput ? nameInput.value : "").trim();
  const rawId = (idInput ? idInput.value : "").trim();

  if (/^\d+$/.test(rawName)) {
    setLoginError("");
    await loadUserByTeamId(rawName);
    return;
  }
  if (/^\d+$/.test(rawId)) {
    setLoginError("");
    await loadUserByTeamId(rawId);
    return;
  }
  if (!rawName) {
    setLoginError("Enter your numeric FPL Team ID above to sign in.");
    if (idInput) idInput.focus();
    return;
  }

  setLoginError(
    `FPL's public API requires a numeric Team ID rather than searching by team name "${rawName}". Enter your Team ID in the first box.`
  );
  if (idInput) idInput.focus();
}

async function loadUserByTeamId(teamId, preferredLeagueId = null, preferredGw = null) {
  const btn = document.getElementById("login-go-btn");
  if (btn) btn.disabled = true;
  showCenterLoadingOverlay();

  try {
    if (!appState.bootstrap) {
      const boot = await fetchFplJson("/bootstrap-static/");
      appState.bootstrap = boot;
      appState.events = boot.events || [];
      appState.elementsById = new Map((boot.elements || []).map((el) => [el.id, el]));
      appState.teamsById = new Map((boot.teams || []).map((t) => [t.id, t]));
      appState.elementTypesById = new Map((boot.element_types || []).map((et) => [et.id, et]));
      populateGwSelector(appState.events);
    }

    const currentEvent =
      appState.events.find((e) => e.is_current) ||
      appState.events.find((e) => e.is_next) ||
      appState.events[appState.events.length - 1];

    const resolvedGw = preferredGw || (currentEvent ? currentEvent.id : 1);

    const [entryData, historyData] = await Promise.all([
      fetchFplJson(`/entry/${teamId}/`),
      fetchFplJson(`/entry/${teamId}/history/`)
    ]);

    appState.teamId = String(teamId);
    appState.entry = entryData;
    appState.history = historyData;
    appState.gw = resolvedGw;
    appState.selectedOpponentId = null;
    appState.expandedLeagueEntryId = null;
    appState.oppPicksData = null;
    appState.picksCacheByEntry.clear();

    const classicLeagues = (entryData.leagues && entryData.leagues.classic) || [];
    const miniLeagues = classicLeagues.filter((l) => l.league_type === "x");
    const leaguePool = miniLeagues.length > 0 ? miniLeagues : classicLeagues;

    if (preferredLeagueId && leaguePool.some((l) => String(l.id) === String(preferredLeagueId))) {
      appState.selectedLeagueId = String(preferredLeagueId);
    } else if (leaguePool.length > 0) {
      appState.selectedLeagueId = String(leaguePool[0].id);
    } else {
      appState.selectedLeagueId = null;
    }

    const gwSelect = document.getElementById("gw-selector");
    if (gwSelect) gwSelect.value = String(appState.gw);

    await loadGameweekAndLeagueData();
    startDeadlineTicker();

    document.getElementById("landing-view").classList.add("hidden");
    document.getElementById("dashboard-view").classList.remove("hidden");

    renderAllDashboardPanels();
    try {
      localStorage.setItem(SESSION_KEY, JSON.stringify({ teamId: appState.teamId, leagueId: appState.selectedLeagueId }));
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    } catch (_) {}

    showToast(`${entryData.name} (${entryData.player_first_name} ${entryData.player_last_name})`);
  } catch (err) {
    console.error(err);
    setLoginError(`Could not load Team ID "${teamId}": ${err.message}`);
    showToast("Team not found");
  } finally {
    hideCenterLoadingOverlay();
    if (btn) btn.disabled = false;
  }
}

async function loadGameweekAndLeagueData() {
  const gw = appState.gw;
  const teamId = appState.teamId;
  if (!gw || !teamId) return;

  const requests = [
    fetchFplJson(`/entry/${teamId}/event/${gw}/picks/`),
    fetchFplJson(`/event/${gw}/live/`),
    fetchFplJson(`/fixtures/?event=${gw}`)
  ];

  if (appState.selectedLeagueId) {
    requests.push(fetchFplJson(`/leagues-classic/${appState.selectedLeagueId}/standings/?page_standings=1`));
  }

  const [picksRes, liveRes, fixturesRes, standingsRes] = await Promise.all(requests);

  appState.picksData = picksRes;
  appState.picksCacheByEntry.set(`${teamId}_${gw}`, picksRes);
  appState.livePlayersById = new Map((liveRes.elements || []).map((el) => [el.id, el]));
  appState.fixtures = fixturesRes || [];
  appState.standingsData = standingsRes || null;
  appState.leagueEntryDetails.clear();

  updateDeadlineCountdown();
  await hydrateMiniLeagueDetails();

  if (appState.selectedOpponentId) {
    try {
      appState.oppPicksData = await fetchPicksCached(appState.selectedOpponentId, gw);
    } catch (_) {
      appState.oppPicksData = null;
    }
  }
}

async function hydrateMiniLeagueDetails() {
  const results = (appState.standingsData && appState.standingsData.standings && appState.standingsData.standings.results) || [];
  if (!results.length || !appState.gw) return;

  const fixtureByTeam = new Map();
  appState.fixtures.forEach((f) => {
    fixtureByTeam.set(f.team_h, f);
    fixtureByTeam.set(f.team_a, f);
  });

  const slice = results.slice(0, 25);
  await Promise.all(
    slice.map(async (row) => {
      try {
        const pData = await fetchPicksCached(row.entry, appState.gw);

        const starters = (pData.picks || []).filter((p) => p.position <= 11);
        const capPick = starters.find((p) => p.is_captain) || (pData.picks || []).find((p) => p.is_captain);
        const capEl = capPick ? appState.elementsById.get(capPick.element) : null;

        let inPlay = 0;
        let toStart = 0;

        starters.forEach((pk) => {
          const el = appState.elementsById.get(pk.element);
          if (!el) return;
          const fix = fixtureByTeam.get(el.team);
          if (!fix) return;
          if (fix.started && !fix.finished && !fix.finished_provisional) {
            inPlay += 1;
          } else if (!fix.started) {
            toStart += 1;
          }
        });

        const hist = pData.entry_history || {};
        const gwNet = typeof hist.points === "number"
          ? hist.points - (hist.event_transfers_cost || 0)
          : row.event_total;

        appState.leagueEntryDetails.set(String(row.entry), {
          cap: capEl ? capEl.web_name : "-",
          chip: formatChipShort(pData.active_chip),
          inPlay,
          toStart,
          gwNet
        });
      } catch (_) {
        appState.leagueEntryDetails.set(String(row.entry), {
          cap: "-",
          chip: null,
          inPlay: 0,
          toStart: 0,
          gwNet: row.event_total
        });
      }
    })
  );
}

function populateGwSelector(events) {
  const sel = document.getElementById("gw-selector");
  if (!sel || !events.length) return;
  sel.innerHTML = events
    .slice()
    .reverse()
    .map((ev) => `<option value="${ev.id}">GW ${ev.id}</option>`)
    .join("");
}

function switchToLanding() {
  appState.teamId = null;
  appState.entry = null;
  appState.history = null;
  appState.picksData = null;
  appState.standingsData = null;
  appState.selectedOpponentId = null;
  appState.expandedLeagueEntryId = null;
  appState.oppPicksData = null;

  document.getElementById("dashboard-view").classList.add("hidden");
  document.getElementById("landing-view").classList.remove("hidden");
  try {
    localStorage.removeItem(SESSION_KEY);
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
  } catch (_) {}
  const input = document.getElementById("team-id-input");
  if (input) {
    input.value = "";
    input.focus();
  }
  setLoginError("");
}

async function handleGwChange(newGw) {
  appState.gw = parseInt(newGw, 10);
  showCenterLoadingOverlay();
  try {
    await loadGameweekAndLeagueData();
    renderAllDashboardPanels();
  } finally {
    hideCenterLoadingOverlay();
  }
}

function copyShareLink() {
  if (!appState.teamId) return;
  const url = `${window.location.origin}${window.location.pathname}#team=${encodeURIComponent(appState.teamId)}&league=${encodeURIComponent(appState.selectedLeagueId || "")}&gw=${appState.gw}`;
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(url).catch(() => {});
  }
  showToast("Copied share link");
}

/* =========================================================================
   MINI-LEAGUE SELECTOR & STANDINGS WITH INLINE EXPAND-DOWN PITCH VIEW
   ========================================================================= */
function getUserLeagues() {
  const classic = (appState.entry && appState.entry.leagues && appState.entry.leagues.classic) || [];
  const miniOnly = classic.filter((l) => l.league_type === "x");
  return miniOnly.length > 0 ? miniOnly : classic;
}

function getActiveLeagueMeta() {
  const leagues = getUserLeagues();
  return leagues.find((l) => String(l.id) === String(appState.selectedLeagueId)) || leagues[0] || null;
}

function renderLeagueDropdownList() {
  const container = document.getElementById("league-options-list");
  const ownerLabel = document.getElementById("league-menu-owner-label");
  const gwTag = document.getElementById("league-menu-gw-tag");
  if (!container) return;

  const leagues = getUserLeagues();
  if (ownerLabel) ownerLabel.textContent = `Your leagues (${leagues.length})`;
  if (gwTag) gwTag.textContent = `GW ${appState.gw || "-"}`;

  if (!leagues.length) {
    container.innerHTML = `<div class="p-3 text-xs text-gray-400">No classic mini-leagues returned for this team.</div>`;
    return;
  }

  container.innerHTML = leagues.map((lg) => {
    const isSelected = String(lg.id) === String(appState.selectedLeagueId);
    const rankDisplay = lg.entry_rank ? `#${Number(lg.entry_rank).toLocaleString()}` : "-";
    const lastRankDisplay = lg.entry_last_rank ? `Prev #${Number(lg.entry_last_rank).toLocaleString()}` : "";
    return `
      <button
        type="button"
        onclick="selectMiniLeague('${lg.id}')"
        class="w-full text-left px-3 py-2 flex items-center justify-between gap-2 text-xs transition cursor-pointer ${
          isSelected ? "bg-[#155785] text-white" : "hover:bg-[#2a2e35] text-gray-200"
        }"
      >
        <div class="min-w-0">
          <div class="font-bold truncate">${escapeHtml(lg.name)}</div>
        </div>
        <div class="text-right shrink-0">
          <div class="font-bold text-[11.5px]">${rankDisplay}</div>
          <div class="text-[10px] ${isSelected ? "text-blue-100" : "text-gray-400"}">${lastRankDisplay}</div>
        </div>
      </button>
    `;
  }).join("");
}

function toggleLeagueDropdown() {
  const menu = document.getElementById("league-dropdown-menu");
  if (!menu) return;
  renderLeagueDropdownList();
  menu.classList.toggle("hidden");
}

async function selectMiniLeague(leagueId) {
  appState.selectedLeagueId = String(leagueId);
  appState.expandedLeagueEntryId = null;
  const menu = document.getElementById("league-dropdown-menu");
  if (menu) menu.classList.add("hidden");
  showCenterLoadingOverlay();
  try {
    await loadGameweekAndLeagueData();
    renderAllDashboardPanels();
  } finally {
    hideCenterLoadingOverlay();
  }
}

function toggleStandingsViewMenu() {
  const menu = document.getElementById("standings-view-menu");
  if (menu) menu.classList.toggle("hidden");
}

function setStandingsView(viewName) {
  appState.standingsView = viewName;
  const label = document.getElementById("current-view-label");
  const menu = document.getElementById("standings-view-menu");
  if (label) label.textContent = viewName;
  if (menu) menu.classList.add("hidden");
  renderStandingsTable();
}

function renderMoveArrow(rank, lastRank) {
  if (!rank || !lastRank) return `<span class="text-gray-400 font-bold text-[11px]">—</span>`;
  if (rank < lastRank) return `<span class="text-[#36b359] font-extrabold text-[11px]">^</span>`;
  if (rank > lastRank) return `<span class="text-[#e05252] font-extrabold text-[11px]">v</span>`;
  return `<span class="text-gray-400 font-bold text-[11px]">—</span>`;
}

function enrichPicksList(picksData) {
  return ((picksData && picksData.picks) || []).map((pk) => {
    const info = getPlayerInfo(pk.element);
    return {
      ...info,
      positionSlot: pk.position,
      isCap: Boolean(pk.is_captain),
      isVice: Boolean(pk.is_vice_captain),
      isSub: pk.position > 11,
      displayPts: pk.position <= 11 ? info.pts * (pk.multiplier || 1) : info.pts
    };
  });
}

function buildInlineLeaguePitchDrawer(entryId, row) {
  const cachedPicks = appState.picksCacheByEntry.get(`${entryId}_${appState.gw}`);
  const enriched = enrichPicksList(cachedPicks);

  if (!enriched.length) {
    return `<div class="league-expand-card">${renderCenteredSpinnerHtml(96)}</div>`;
  }

  const starters = enriched.filter((p) => !p.isSub);
  const subs = enriched.filter((p) => p.isSub);

  return `
    <div class="league-expand-card space-y-2">
      <div class="flex items-center justify-between gap-2 pb-1 border-b border-[#353941]">
        <div class="min-w-0">
          <div class="text-xs font-bold text-white truncate">
            ${escapeHtml(row.entry_name)} <span class="font-normal text-gray-400">(${escapeHtml(row.player_name)})</span>
          </div>
          <div class="text-[10.5px] text-gray-400">
            XI: ${starters.length} players · Bench: ${subs.length} players
          </div>
        </div>
        <button
          type="button"
          onclick="event.stopPropagation(); closeExpandedLeagueRow();"
          class="text-[10.5px] font-bold px-2 py-0.5 rounded bg-[#2b2e33] hover:bg-[#3a3f47] text-gray-200 border border-[#454b55] cursor-pointer shrink-0"
        >
          Collapse
        </button>
      </div>

      ${buildPitchHtml(enriched)}

      <div class="pt-1">
        <div class="text-[10px] font-bold uppercase tracking-wider text-gray-400 mb-1">
          Squad Players (${enriched.length})
        </div>
        <div class="flex flex-wrap gap-1">
          ${enriched.map((p) => `
            <span class="league-player-chip" title="${escapeHtml(p.name)} (${escapeHtml(p.teamShort)}) - ${p.displayPts} pts">
              ${renderOfficialJerseyHtml(p.teamCode, p.isGoalkeeper, "w-3.5 h-3.5")}
              <span class="font-semibold">${escapeHtml(p.name)}</span>
              ${p.isCap ? `<span class="cap-badge">C</span>` : ""}
              ${p.isVice ? `<span class="cap-badge bg-gray-700">V</span>` : ""}
              <span class="text-[#4ade80] font-bold">${p.displayPts}</span>
            </span>
          `).join("")}
        </div>
      </div>
    </div>
  `;
}

function closeExpandedLeagueRow() {
  appState.expandedLeagueEntryId = null;
  renderStandingsTable();
}

function renderStandingsTable() {
  const thead = document.getElementById("standings-thead");
  const tbody = document.getElementById("standings-tbody");
  const titleEl = document.getElementById("standings-league-title");
  const subEl = document.getElementById("standings-league-subtitle");
  const leagueBtnLabel = document.getElementById("selected-league-label");
  const leagueRankBadge = document.getElementById("selected-league-rank-badge");
  if (!thead || !tbody) return;

  const activeLeague = getActiveLeagueMeta();
  const standingsLeagueInfo = appState.standingsData && appState.standingsData.league;
  const results = (appState.standingsData && appState.standingsData.standings && appState.standingsData.standings.results) || [];

  const leagueName = (standingsLeagueInfo && standingsLeagueInfo.name) || (activeLeague && activeLeague.name) || "League";
  const userRank = activeLeague && activeLeague.entry_rank ? `#${Number(activeLeague.entry_rank).toLocaleString()}` : "-";

  if (titleEl) titleEl.textContent = leagueName;
  if (leagueBtnLabel) leagueBtnLabel.textContent = leagueName;
  if (leagueRankBadge) leagueRankBadge.textContent = userRank;
  if (subEl) subEl.textContent = `${results.length} managers shown`;

  const view = appState.standingsView;

  if (view === "Past Seasons") {
    const pastSeasons = (appState.history && appState.history.past) || [];
    thead.innerHTML = `
      <tr>
        <th class="text-left pl-2">Season</th>
        <th class="text-right">Points</th>
        <th class="text-right pr-2">Rank</th>
      </tr>
    `;
    tbody.innerHTML = pastSeasons.length
      ? pastSeasons.slice().reverse().map((s) => `
          <tr>
            <td class="pl-2 font-bold text-white">${escapeHtml(s.season_name)}</td>
            <td class="text-right font-semibold text-gray-200">${s.total_points}</td>
            <td class="text-right pr-2 text-[#3ea6ff]">${Number(s.rank).toLocaleString()}</td>
          </tr>
        `).join("")
      : `<tr><td colspan="3" class="text-center py-4 text-gray-400">No past seasons data</td></tr>`;
    return;
  }

  thead.innerHTML = `
    <tr>
      <th class="text-left pl-2">#</th>
      <th class="text-left">Captain / Chip</th>
      <th class="text-center leading-tight">In<br/>Play</th>
      <th class="text-center leading-tight">To<br/>Start</th>
      <th class="text-right leading-tight">GW<br/>Net</th>
      <th class="text-right pr-2">Total</th>
    </tr>
  `;

  if (!results.length) {
    tbody.innerHTML = `<tr><td colspan="6" class="text-center py-4 text-gray-400">No standings available</td></tr>`;
    return;
  }

  tbody.innerHTML = results.map((row) => {
    const entryKey = String(row.entry);
    const isUser = entryKey === String(appState.teamId);
    const isOpp = entryKey === String(appState.selectedOpponentId);
    const isExpanded = entryKey === String(appState.expandedLeagueEntryId);
    const rowClass = isUser ? "active-manager-row" : (isOpp ? "opponent-selected-row" : "");
    const details = appState.leagueEntryDetails.get(entryKey) || {
      cap: "-",
      chip: null,
      inPlay: 0,
      toStart: 0,
      gwNet: row.event_total
    };

    const mainRowHtml = `
      <tr class="${rowClass} cursor-pointer" onclick="selectOpponent('${row.entry}')">
        <td class="pl-2 align-top pt-1.5">
          <div class="font-bold text-white leading-none">${row.rank}</div>
          <div class="mt-1 leading-none">${renderMoveArrow(row.rank, row.last_rank)}</div>
        </td>
        <td class="min-w-[135px]">
          <div class="font-bold text-white text-[12px] leading-tight truncate max-w-[160px]">
            <span
              onclick="event.stopPropagation(); selectOpponent('${row.entry}')"
              class="hover:underline cursor-pointer"
              title="Expand &amp; view ${escapeHtml(row.entry_name)} pitch"
            >${escapeHtml(row.entry_name)}</span>
            <span
              onclick="event.stopPropagation(); selectOpponent('${row.entry}')"
              class="font-normal text-[11px] hover:underline cursor-pointer ${isUser ? "text-blue-100" : "text-gray-300"}"
              title="Expand &amp; view ${escapeHtml(row.player_name)}'s pitch"
            >(${escapeHtml(row.player_name)})</span>
          </div>
          <div class="flex items-center gap-1.5 mt-0.5 text-[11px] ${isUser ? "text-blue-100" : "text-gray-300"}">
            <span class="truncate max-w-[95px]">${escapeHtml(details.cap)}</span>
            ${details.chip ? `<span class="chip-pill">${escapeHtml(details.chip)}</span>` : ""}
          </div>
        </td>
        <td class="text-center text-gray-200">${details.inPlay}</td>
        <td class="text-center text-gray-200">
          <span class="cap-badge mr-0.5">C</span>${details.toStart}
        </td>
        <td class="text-right font-semibold text-gray-100">${details.gwNet}</td>
        <td class="text-right pr-2 font-bold text-white">${row.total}</td>
      </tr>
    `;

    const expandedRowHtml = isExpanded
      ? `<tr class="league-expand-row"><td colspan="6">${buildInlineLeaguePitchDrawer(entryKey, row)}</td></tr>`
      : "";

    return mainRowHtml + expandedRowHtml;
  }).join("");
}

/* =========================================================================
   ACTIVE MANAGER PANEL & SQUAD (FROM FPL ENTRY, HISTORY & PICKS ENDPOINTS)
   ========================================================================= */
function getPlayerInfo(elementId) {
  const el = appState.elementsById.get(elementId) || {};
  const live = appState.livePlayersById.get(elementId) || {};
  const team = appState.teamsById.get(el.team) || {};
  const posObj = appState.elementTypesById.get(el.element_type) || {};
  const liveStats = live.stats || {};
  const posShort = posObj.singular_name_short || "MID";

  return {
    id: elementId,
    name: el.web_name || `#${elementId}`,
    teamShort: team.short_name || "",
    teamCode: team.code || el.team_code || 0,
    pos: posShort,
    isGoalkeeper: posShort === "GKP",
    pts: typeof liveStats.total_points === "number" ? liveStats.total_points : (el.event_points || 0),
    minutes: liveStats.minutes || 0,
    selectedByPercent: parseFloat(el.selected_by_percent || "0") || 0,
    stats: liveStats
  };
}

function renderActiveTeamPanel() {
  const entry = appState.entry;
  const picksData = appState.picksData;
  const historyRows = (appState.history && appState.history.current) || [];
  const pastSeasons = (appState.history && appState.history.past) || [];
  const chipsPlayed = (appState.history && appState.history.chips) || [];

  if (!entry) return;

  const gwHist = historyRows.find((h) => Number(h.event) === Number(appState.gw)) || historyRows[historyRows.length - 1] || {};
  const entryHist = (picksData && picksData.entry_history) || gwHist || {};

  const fullTeamName = entry.name || "Team";
  const managerName = `${entry.player_first_name || ""} ${entry.player_last_name || ""}`.trim() || "Manager";

  document.getElementById("active-team-title").textContent = fullTeamName;
  document.getElementById("active-team-title").title = fullTeamName;
  document.getElementById("header-team-id-pill").textContent = `${fullTeamName} · ${managerName}`;
  document.getElementById("meta-name").textContent = managerName;

  const seasonsCount = pastSeasons.length;
  const lastThree = pastSeasons.slice(-3);
  const avg3 = lastThree.length
    ? Math.round(lastThree.reduce((acc, s) => acc + (s.total_points || 0), 0) / lastThree.length).toLocaleString()
    : "-";
  document.getElementById("meta-seasons-link").textContent = `${seasonsCount} Seasons`;
  document.getElementById("meta-history-sub").textContent = lastThree.length ? ` (Last ${lastThree.length} Avg.: ${avg3})` : "";

  const totalPts = entryHist.total_points ?? entry.summary_overall_points ?? "-";
  const gwPts = entryHist.points ?? entry.summary_event_points ?? 0;
  const transferCost = entryHist.event_transfers_cost || 0;
  const gwNet = gwPts - transferCost;

  document.getElementById("meta-total-pts").textContent = String(totalPts);
  document.getElementById("meta-gw-pts").textContent = `${gwPts} pts`;
  document.getElementById("meta-transfers").textContent = `${entryHist.event_transfers ?? 0} (${transferCost ? `-${transferCost} pts` : "0 pts"})`;

  const overallRank = entryHist.overall_rank ?? entry.summary_overall_rank;
  const gwRank = entryHist.rank ?? entry.summary_event_rank;
  document.getElementById("meta-live-rank").textContent = overallRank ? Number(overallRank).toLocaleString() : "-";
  document.getElementById("meta-gw-rank").textContent = gwRank ? `(GW: ${Number(gwRank).toLocaleString()})` : "";

  const activeChip = picksData && picksData.active_chip;
  const usedChipNames = chipsPlayed.map((c) => formatChipShort(c.name));
  const chipRowEl = document.getElementById("meta-chip-row");
  chipRowEl.innerHTML = `
    <span class="chip-pill">${escapeHtml(formatChipShort(activeChip) || "None")}</span>
    <span class="text-[11px] text-gray-300">(Used: ${usedChipNames.length ? escapeHtml(usedChipNames.join(", ")) : "None"})</span>
  `;

  const valM = entryHist.value ? (entryHist.value / 10).toFixed(1) : (entry.last_deadline_value ? (entry.last_deadline_value / 10).toFixed(1) : "-");
  const bankM = typeof entryHist.bank === "number" ? (entryHist.bank / 10).toFixed(1) : (typeof entry.last_deadline_bank === "number" ? (entry.last_deadline_bank / 10).toFixed(1) : "-");
  document.getElementById("meta-team-value").innerHTML = `${valM}m <span class="text-gray-300 font-normal">(Bank: ${bankM}m)</span>`;

  document.getElementById("box-gw-net").textContent = String(gwNet);

  const activeLeague = getActiveLeagueMeta();
  document.getElementById("box-safety").textContent = activeLeague && activeLeague.entry_rank
    ? `Rank #${Number(activeLeague.entry_rank).toLocaleString()}`
    : "-";

  const enrichedPicks = enrichPicksList(picksData).map((p) => ({
    ...p,
    imp: Math.round(p.selectedByPercent)
  }));

  const tbody = document.getElementById("active-squad-tbody");
  tbody.innerHTML = enrichedPicks.map((p) => {
    const subDividerClass = p.isSub ? "bg-[#23262b] border-t-2 border-[#4b515c]" : "";
    const statusLabel = p.minutes > 0 ? `${p.minutes}'` : p.teamShort;
    const statusHtml = p.minutes >= 90
      ? `<span class="status-done-pill">90' (${p.teamShort})</span>`
      : `<span class="text-gray-200 text-[11.5px]">${escapeHtml(statusLabel)}</span>`;

    return `
      <tr class="${subDividerClass}">
        <td class="pl-2">
          <div class="flex items-center gap-1.5">
            ${renderOfficialJerseyHtml(p.teamCode, p.isGoalkeeper, "w-4 h-4")}
            <span class="font-semibold text-white text-[12px] truncate max-w-[92px]">${escapeHtml(p.name)}</span>
            ${p.isCap ? `<span class="cap-badge" title="Captain">C</span>` : ""}
            ${p.isVice ? `<span class="cap-badge" title="Vice-Captain">V</span>` : ""}
          </div>
        </td>
        <td>${statusHtml}</td>
        <td class="text-right font-bold text-white">${p.displayPts}</td>
        <td class="text-right pr-2">${renderImpactBar(p.imp)}</td>
      </tr>
    `;
  }).join("");

  if (appState.activePitchView) {
    document.getElementById("active-squad-pitch-container").innerHTML = buildPitchHtml(enrichedPicks);
  }

  renderBottomSubTabTable(enrichedPicks);
}

function toggleActivePitchView() {
  appState.activePitchView = !appState.activePitchView;
  const toggle = document.getElementById("active-pitch-toggle");
  const listEl = document.getElementById("active-squad-list-container");
  const pitchEl = document.getElementById("active-squad-pitch-container");

  toggle.classList.toggle("active", appState.activePitchView);
  toggle.setAttribute("aria-checked", String(appState.activePitchView));

  if (appState.activePitchView) {
    listEl.classList.add("hidden");
    pitchEl.classList.remove("hidden");
    renderActiveTeamPanel();
  } else {
    listEl.classList.remove("hidden");
    pitchEl.classList.add("hidden");
  }
}

function buildPitchHtml(players) {
  const starters = players.filter((p) => !p.isSub);
  const subs = players.filter((p) => p.isSub);
  const gkp = starters.filter((p) => p.pos === "GKP");
  const def = starters.filter((p) => p.pos === "DEF");
  const mid = starters.filter((p) => p.pos === "MID");
  const fwd = starters.filter((p) => p.pos === "FWD");

  const renderCard = (p) => {
    const hasPlayed = p.minutes > 0;
    const ptsText = hasPlayed ? `${p.displayPts} pts` : (p.teamShort || "-");
    return `
      <div class="pitch-player-card" title="${escapeHtml(p.name)} (${escapeHtml(p.teamShort)})">
        <div class="pitch-shirt-wrap">
          ${renderOfficialJerseyHtml(p.teamCode, p.isGoalkeeper, "pitch-shirt-img")}
          ${p.isCap ? `<span class="pitch-cap-pin">C</span>` : ""}
          ${p.isVice ? `<span class="pitch-cap-pin" style="background:#4b5563;">V</span>` : ""}
        </div>
        <div class="pitch-name-plate">${escapeHtml(p.name)}</div>
        <div class="pitch-pts-plate ${hasPlayed ? "live-green" : ""}">${escapeHtml(ptsText)}</div>
      </div>
    `;
  };

  return `
    <div class="pitch-perspective-wrapper">
      <div class="pitch-row">${gkp.map(renderCard).join("")}</div>
      <div class="pitch-row">${def.map(renderCard).join("")}</div>
      <div class="pitch-row">${mid.map(renderCard).join("")}</div>
      <div class="pitch-row">${fwd.map(renderCard).join("")}</div>
    </div>
    <div class="mt-2 bg-[#23262b] border border-[#3d424a] rounded p-2">
      <div class="text-[10.5px] font-bold uppercase tracking-wider text-gray-400 mb-1.5">Substitutes Bench</div>
      <div class="flex justify-around gap-1 overflow-x-auto">${subs.map(renderCard).join("")}</div>
    </div>
  `;
}

function setBottomSubTab(tab) {
  appState.bottomSubTab = tab;
  const btnOther = document.getElementById("subtab-other-players");
  const btnTrans = document.getElementById("subtab-transfer-suggestions");
  if (tab === "other") {
    btnOther.className = "bg-[#2b2e33] text-white text-xs font-semibold px-3 py-1.5 rounded-t border-t border-x border-[#3d424a] cursor-pointer";
    btnTrans.className = "bg-[#1b1d21] hover:bg-[#26292e] text-gray-300 text-xs font-semibold px-3 py-1.5 rounded-t cursor-pointer";
  } else {
    btnTrans.className = "bg-[#2b2e33] text-white text-xs font-semibold px-3 py-1.5 rounded-t border-t border-x border-[#3d424a] cursor-pointer";
    btnOther.className = "bg-[#1b1d21] hover:bg-[#26292e] text-gray-300 text-xs font-semibold px-3 py-1.5 rounded-t cursor-pointer";
  }
  renderActiveTeamPanel();
}

function renderBottomSubTabTable(currentPicks = []) {
  const tbody = document.getElementById("bottom-players-tbody");
  if (!tbody || !appState.bootstrap) return;

  const ownedIds = new Set(currentPicks.map((p) => p.id));
  const allElements = appState.bootstrap.elements || [];

  const rows = appState.bottomSubTab === "other"
    ? allElements
        .filter((el) => !ownedIds.has(el.id))
        .sort((a, b) => parseFloat(b.selected_by_percent || 0) - parseFloat(a.selected_by_percent || 0))
        .slice(0, 8)
    : allElements
        .filter((el) => !ownedIds.has(el.id))
        .sort((a, b) => parseFloat(b.form || 0) - parseFloat(a.form || 0))
        .slice(0, 8);

  tbody.innerHTML = rows.map((el) => {
    const info = getPlayerInfo(el.id);
    const imp = Math.round(parseFloat(el.selected_by_percent || 0));
    const subMetric = appState.bottomSubTab === "other" ? `${imp}% Sel` : `Form ${el.form}`;
    return `
      <tr>
        <td class="pl-2 font-semibold text-white text-[12px]">
          <div class="flex items-center gap-1.5">
            ${renderOfficialJerseyHtml(info.teamCode, info.isGoalkeeper, "w-4 h-4")}
            <span>${escapeHtml(info.name)}</span>
          </div>
        </td>
        <td class="text-gray-300 text-[11px]">${escapeHtml(subMetric)}</td>
        <td class="text-right font-bold text-white">${info.pts}</td>
        <td class="text-right pr-2">${renderImpactBar(imp)}</td>
      </tr>
    `;
  }).join("");
}

/* =========================================================================
   COLUMN 3: OPPONENT COMPARISON & EXPAND-DOWN PITCH VIEW ON TEAM CLICK
   ========================================================================= */
async function selectOpponent(entryId) {
  const key = String(entryId);
  const alreadyExpanded = String(appState.expandedLeagueEntryId) === key;

  appState.selectedOpponentId = key;
  appState.expandedLeagueEntryId = alreadyExpanded ? null : key;
  appState.col3Mode = "opponent";
  appState.oppPitchView = true;

  const toggle = document.getElementById("opp-pitch-toggle");
  if (toggle) {
    toggle.classList.add("active");
    toggle.setAttribute("aria-checked", "true");
  }

  renderStandingsTable();

  const results = (appState.standingsData && appState.standingsData.standings && appState.standingsData.standings.results) || [];
  const oppRow = results.find((r) => String(r.entry) === key);

  const titleEl = document.getElementById("opponent-panel-title");
  const areaEl = document.getElementById("col3-content-area");
  if (titleEl) titleEl.textContent = oppRow ? oppRow.entry_name : `#${key}`;
  if (areaEl) areaEl.innerHTML = renderCenteredSpinnerHtml(140);

  if (appState.gw) {
    try {
      appState.oppPicksData = await fetchPicksCached(key, appState.gw);
    } catch (_) {
      appState.oppPicksData = null;
    }
  }

  renderStandingsTable();
  renderCol3Panel();
}

function toggleOppPitchView() {
  appState.oppPitchView = !appState.oppPitchView;
  const toggle = document.getElementById("opp-pitch-toggle");
  toggle.classList.toggle("active", appState.oppPitchView);
  toggle.setAttribute("aria-checked", String(appState.oppPitchView));
  renderCol3Panel();
}

function toggleMoreDropdown() {
  const menu = document.getElementById("more-dropdown-menu");
  if (menu) menu.classList.toggle("hidden");
}

function setCol3Mode(mode) {
  appState.col3Mode = mode;
  document.getElementById("more-dropdown-menu").classList.add("hidden");
  renderCol3Panel();
}

function renderCol3Panel() {
  const titleEl = document.getElementById("opponent-panel-title");
  const areaEl = document.getElementById("col3-content-area");
  const toggleEl = document.getElementById("opp-pitch-toggle");
  if (!titleEl || !areaEl) return;

  if (toggleEl) {
    toggleEl.classList.toggle("active", appState.oppPitchView);
    toggleEl.setAttribute("aria-checked", String(appState.oppPitchView));
  }

  const results = (appState.standingsData && appState.standingsData.standings && appState.standingsData.standings.results) || [];

  if (appState.col3Mode === "stats") {
    titleEl.textContent = "League Totals";
    const topFive = results.slice(0, 5);
    areaEl.innerHTML = topFive.length
      ? `<div class="space-y-1.5">${topFive.map((r) => `
          <div class="flex justify-between bg-[#23262b] px-2.5 py-1.5 rounded border border-[#353941]">
            <span class="font-semibold text-white">#${r.rank} ${escapeHtml(r.entry_name)}</span>
            <span class="font-bold text-[#3ea6ff]">${r.total} pts</span>
          </div>
        `).join("")}</div>`
      : `<div class="text-gray-400">No league rows loaded.</div>`;
    return;
  }

  if (appState.col3Mode === "chips") {
    titleEl.textContent = "Chips Used";
    const chips = (appState.history && appState.history.chips) || [];
    areaEl.innerHTML = chips.length
      ? `<div class="space-y-1.5">${chips.map((c) => `
          <div class="flex justify-between bg-[#23262b] px-2.5 py-1.5 rounded border border-[#353941]">
            <span class="font-bold text-white">${escapeHtml(c.name)}</span>
            <span class="text-gray-300">GW ${c.event}</span>
          </div>
        `).join("")}</div>`
      : `<div class="text-gray-400">No chips recorded yet for this team.</div>`;
    return;
  }

  if (appState.col3Mode === "eo") {
    titleEl.textContent = "Top Owned Players";
    const topOwned = ((appState.bootstrap && appState.bootstrap.elements) || [])
      .slice()
      .sort((a, b) => parseFloat(b.selected_by_percent || 0) - parseFloat(a.selected_by_percent || 0))
      .slice(0, 8);
    areaEl.innerHTML = `<div class="space-y-1.5">${topOwned.map((el) => {
      const info = getPlayerInfo(el.id);
      return `
        <div class="flex justify-between bg-[#23262b] px-2.5 py-1.5 rounded border border-[#353941]">
          <span class="font-semibold text-white flex items-center gap-1.5">
            ${renderOfficialJerseyHtml(info.teamCode, info.isGoalkeeper, "w-4 h-4")}
            ${escapeHtml(info.name)}
          </span>
          <span class="font-bold text-[#3ea6ff]">${el.selected_by_percent}%</span>
        </div>
      `;
    }).join("")}</div>`;
    return;
  }

  const oppRow = results.find((r) => String(r.entry) === String(appState.selectedOpponentId));
  if (!oppRow) {
    titleEl.textContent = "Select Team";
    areaEl.innerHTML = `<div class="text-gray-300">Click on a team name or manager from your league to expand their pitch lineup and view their players.</div>`;
    return;
  }

  const userRow = results.find((r) => String(r.entry) === String(appState.teamId));
  const diff = userRow ? oppRow.total - userRow.total : null;
  const diffBadge = diff === null ? "" : (diff >= 0 ? `+${diff} pts ahead` : `${diff} pts behind`);
  const details = appState.leagueEntryDetails.get(String(oppRow.entry)) || {};

  titleEl.textContent = oppRow.entry_name;

  const oppPicks = enrichPicksList(appState.oppPicksData);

  areaEl.innerHTML = `
    <div class="space-y-2.5">
      <div class="bg-[#23262b] border border-[#3d424a] rounded p-2.5 space-y-1">
        <div class="flex items-center justify-between gap-2">
          <span class="font-bold text-white text-sm truncate">${escapeHtml(oppRow.entry_name)}</span>
          ${diffBadge ? `<span class="text-[11px] px-1.5 py-0.5 rounded font-bold shrink-0 ${diff >= 0 ? "bg-[#2e8b3c] text-white" : "bg-[#555960] text-gray-100"}">${diffBadge}</span>` : ""}
        </div>
        <div class="text-[11.5px] text-gray-300">Manager: <strong class="text-white">${escapeHtml(oppRow.player_name)}</strong></div>
        <div class="text-[11.5px] text-gray-300">
          Rank: <strong class="text-white">#${oppRow.rank}</strong> • GW Net: <strong class="text-[#3ea6ff]">${details.gwNet ?? oppRow.event_total}</strong> • Total: <strong class="text-white">${oppRow.total}</strong>
          ${details.chip ? `<span class="chip-pill ml-1">${escapeHtml(details.chip)}</span>` : ""}
        </div>
      </div>

      ${appState.oppPitchView && oppPicks.length ? buildPitchHtml(oppPicks) : `
        <div class="overflow-x-auto border border-[#3d424a] rounded">
          <table class="dense-table">
            <thead>
              <tr>
                <th class="text-left pl-2">Player</th>
                <th class="text-left">Role</th>
                <th class="text-right pr-2">Pts</th>
              </tr>
            </thead>
            <tbody>
              ${oppPicks.map((p) => `
                <tr class="${p.isSub ? "bg-[#23262b] border-t border-[#4b515c]" : ""}">
                  <td class="pl-2 font-semibold text-white">
                    <div class="flex items-center gap-1.5">
                      ${renderOfficialJerseyHtml(p.teamCode, p.isGoalkeeper, "w-4 h-4")}
                      <span>${escapeHtml(p.name)}</span>
                    </div>
                  </td>
                  <td class="text-gray-300 text-[11px]">${p.isCap ? "Captain" : (p.isVice ? "Vice" : (p.isSub ? "Bench" : p.pos))}</td>
                  <td class="text-right pr-2 font-bold text-white">${p.displayPts}</td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        </div>
      `}
    </div>
  `;
}

/* =========================================================================
   COLUMN 4: MY FEED & FIXTURES (FROM FPL LIVE & FIXTURES ENDPOINTS)
   ========================================================================= */
function renderImpactBar(imp) {
  const absVal = Math.min(100, Math.abs(imp));
  return `
    <div class="imp-track" title="Selection: ${imp}%">
      <div class="imp-fill-pos" style="width: ${absVal}%;"></div>
      <span class="imp-label">${imp}%</span>
    </div>
  `;
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderFeedAndMatches() {
  const summaryEl = document.getElementById("feed-impact-summary");
  const feedBody = document.getElementById("feed-tbody");
  const liveContainer = document.getElementById("matches-live-list");
  const upcomingContainer = document.getElementById("matches-upcoming-list");

  const activeLeague = getActiveLeagueMeta();
  if (summaryEl) {
    summaryEl.innerHTML = `GW <strong>${appState.gw}</strong>${activeLeague ? ` · <strong>${escapeHtml(activeLeague.name)}</strong>` : ""}`;
  }

  const pickedIds = new Set(((appState.picksData && appState.picksData.picks) || []).map((p) => p.element));
  const feedItems = [];

  pickedIds.forEach((elId) => {
    const info = getPlayerInfo(elId);
    const st = info.stats || {};
    if ((st.goals_scored || 0) > 0) {
      feedItems.push({ time: `GW ${appState.gw}`, player: info.name, club: info.teamShort, event: `${st.goals_scored} Goal(s)`, pts: `${info.pts} pts` });
    } else if ((st.assists || 0) > 0) {
      feedItems.push({ time: `GW ${appState.gw}`, player: info.name, club: info.teamShort, event: `${st.assists} Assist(s)`, pts: `${info.pts} pts` });
    } else if ((st.bonus || 0) > 0) {
      feedItems.push({ time: `GW ${appState.gw}`, player: info.name, club: info.teamShort, event: `${st.bonus} Bonus`, pts: `${info.pts} pts` });
    }
  });

  if (feedBody) {
    feedBody.innerHTML = feedItems.length
      ? feedItems.map((ev) => `
          <tr>
            <td class="pl-2 text-[11px] text-gray-300 whitespace-nowrap">${escapeHtml(ev.time)}</td>
            <td>
              <div class="font-bold text-white text-[12px]">${escapeHtml(ev.player)}</div>
              <div class="text-[10.5px] text-gray-400">${escapeHtml(ev.club)}</div>
            </td>
            <td class="text-[11.5px] font-semibold text-gray-100">${escapeHtml(ev.event)}</td>
            <td class="pr-2 text-right font-bold text-[#4ade80] text-[11.5px]">${escapeHtml(ev.pts)}</td>
          </tr>
        `).join("")
      : `<tr><td colspan="4" class="text-center py-4 text-gray-400">No goal, assist, or bonus events for your squad in GW ${appState.gw} yet.</td></tr>`;
  }

  const liveFixtures = appState.fixtures.filter((f) => f.started || f.finished);
  const upcomingFixtures = appState.fixtures.filter((f) => !f.started && !f.finished);

  if (liveContainer) {
    liveContainer.innerHTML = liveFixtures.length
      ? liveFixtures.map((f) => {
          const homeTeam = appState.teamsById.get(f.team_h);
          const awayTeam = appState.teamsById.get(f.team_a);
          const hName = (homeTeam && homeTeam.short_name) || f.team_h;
          const aName = (awayTeam && awayTeam.short_name) || f.team_a;
          const score = `${f.team_h_score ?? 0} - ${f.team_a_score ?? 0}`;
          const statusBadge = f.finished ? "FT" : "LIVE";
          return `
            <div class="px-2.5 py-2 flex items-center justify-between gap-2 bg-[#2b2e33]">
              <div class="flex items-center gap-2 min-w-0">
                <span class="font-semibold text-white truncate">${escapeHtml(hName)}</span>
                <span class="font-bold text-white bg-[#1b1d21] px-1.5 py-0.5 rounded text-[11px] shrink-0">${score}</span>
                <span class="font-semibold text-white truncate">${escapeHtml(aName)}</span>
              </div>
              <span class="status-done-pill shrink-0">${statusBadge}</span>
            </div>
          `;
        }).join("")
      : `<div class="px-2.5 py-2 text-gray-400">No live or finished fixtures for GW ${appState.gw}.</div>`;
  }

  if (upcomingContainer) {
    upcomingContainer.innerHTML = upcomingFixtures.length
      ? upcomingFixtures.map((f) => {
          const homeTeam = appState.teamsById.get(f.team_h);
          const awayTeam = appState.teamsById.get(f.team_a);
          const hName = (homeTeam && homeTeam.short_name) || f.team_h;
          const aName = (awayTeam && awayTeam.short_name) || f.team_a;
          const ko = f.kickoff_time ? new Date(f.kickoff_time).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "TBD";
          return `
            <div class="px-2.5 py-2 flex items-center justify-between gap-2 hover:bg-[#353941]">
              <div class="flex items-center gap-1.5 min-w-0 text-[12px]">
                <span class="font-semibold text-white truncate">${escapeHtml(hName)}</span>
                <span class="text-gray-400 font-bold text-[11px] shrink-0">vs</span>
                <span class="font-semibold text-white truncate">${escapeHtml(aName)}</span>
              </div>
              <div class="text-right text-[10.5px] text-gray-300 leading-tight shrink-0">${escapeHtml(ko)}</div>
            </div>
          `;
        }).join("")
      : `<div class="px-2.5 py-2 text-gray-400">No upcoming fixtures for GW ${appState.gw}.</div>`;
  }
}

/* =========================================================================
   TOOLTIPS & OUTSIDE CLICK HANDLERS
   ========================================================================= */
function initTooltips() {
  const tooltip = document.getElementById("floating-tooltip");
  if (!tooltip) return;

  document.addEventListener("mouseover", (e) => {
    const target = e.target.closest("[data-tooltip]");
    if (target) {
      tooltip.textContent = target.getAttribute("data-tooltip");
      tooltip.style.display = "block";
      positionTooltip(e);
    }
  });
  document.addEventListener("mousemove", (e) => {
    if (tooltip.style.display === "block") positionTooltip(e);
  });
  document.addEventListener("mouseout", (e) => {
    if (e.target.closest("[data-tooltip]")) tooltip.style.display = "none";
  });

  function positionTooltip(e) {
    const x = Math.min(window.innerWidth - 255, e.clientX + 12);
    const y = Math.min(window.innerHeight - 70, e.clientY + 12);
    tooltip.style.left = `${Math.max(8, x)}px`;
    tooltip.style.top = `${Math.max(8, y)}px`;
  }
}

document.addEventListener("click", (e) => {
  const menus = [
    { btn: "standings-view-btn", menu: "standings-view-menu" },
    { btn: "league-dropdown-btn", menu: "league-dropdown-menu" },
    { btn: "tab-more-btn", menu: "more-dropdown-menu" }
  ];
  menus.forEach(({ btn, menu }) => {
    const b = document.getElementById(btn);
    const m = document.getElementById(menu);
    if (m && !m.classList.contains("hidden") && !m.contains(e.target) && (!b || !b.contains(e.target))) {
      m.classList.add("hidden");
    }
  });
});

function renderAllDashboardPanels() {
  if (!appState.teamId || !appState.entry) return;
  renderLeagueDropdownList();
  renderStandingsTable();
  renderActiveTeamPanel();
  renderCol3Panel();
  renderFeedAndMatches();
}

document.addEventListener("DOMContentLoaded", () => {
  initSystemTheme();
  initTooltips();
  if (window.location.hash) {
    try {
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    } catch (_) {}
  }
  try {
    const rawSession = localStorage.getItem(SESSION_KEY);
    if (rawSession) {
      const saved = JSON.parse(rawSession);
      if (saved && saved.teamId && /^\d+$/.test(String(saved.teamId))) {
        loadUserByTeamId(String(saved.teamId), saved.leagueId || null);
      }
    }
  } catch (_) {}
});






const navItems = document.querySelectorAll('.mobile-bottom-nav .nav-item');

navItems.forEach((item) => {
  item.addEventListener('click', () => {
    navItems.forEach((link) => {
      link.classList.remove('active');
      link.removeAttribute('aria-current');
    });

    item.classList.add('active');
    item.setAttribute('aria-current', 'page');
  });
});





function toggleMobileMenu(forceOpen = null) {
  const menu = document.getElementById("mobile-drawer-menu");
  const btn = document.getElementById("mobile-hamburger-btn");
  const openIcon = document.getElementById("hamburger-icon-open");
  const closeIcon = document.getElementById("hamburger-icon-close");
  if (!menu || !btn) return;

  const isCurrentlyOpen = !menu.classList.contains("hidden");
  const nextOpen = typeof forceOpen === "boolean" ? forceOpen : !isCurrentlyOpen;

  menu.classList.toggle("hidden", !nextOpen);
  btn.setAttribute("aria-expanded", String(nextOpen));
  if (openIcon) openIcon.classList.toggle("hidden", nextOpen);
  if (closeIcon) closeIcon.classList.toggle("hidden", !nextOpen);
}

function highlightCurrentPageNav() {
  const currentFile = (window.location.pathname.split("/").pop() || "index.html").toLowerCase();
  document.querySelectorAll(".mobile-nav-link").forEach((link) => {
    const hrefFile = (link.getAttribute("href") || "").split("?")[0].toLowerCase();
    const isActive = hrefFile === currentFile || (currentFile === "" && hrefFile === "index.html");
    link.classList.toggle("active", isActive);
    if (isActive) {
      link.setAttribute("aria-current", "page");
    } else {
      link.removeAttribute("aria-current");
    }
  });
}

document.addEventListener("click", (e) => {
  const menu = document.getElementById("mobile-drawer-menu");
  const btn = document.getElementById("mobile-hamburger-btn");
  if (menu && !menu.classList.contains("hidden")) {
    if (!menu.contains(e.target) && (!btn || !btn.contains(e.target))) {
      toggleMobileMenu(false);
    }
  }
});

document.addEventListener("DOMContentLoaded", highlightCurrentPageNav);



let activePitchView = false;

function toggleActivePitchView() {
  activePitchView = !activePitchView;
  const toggleEl = document.getElementById("active-pitch-toggle");
  const listWrap = document.getElementById("active-squad-list-container");
  const pitchWrap = document.getElementById("active-squad-pitch-container");

  if (toggleEl) {
    toggleEl.classList.toggle("active", activePitchView);
    toggleEl.setAttribute("aria-checked", String(activePitchView));
  }
  if (listWrap) listWrap.classList.toggle("hidden", activePitchView);
  if (pitchWrap) {
    pitchWrap.classList.toggle("hidden", !activePitchView);
    if (activePitchView) {
      renderPitchIntoContainer("active-squad-pitch-container", window.currentActiveManagerPicks || []);
    }
  }
}

function renderPitchIntoContainer(containerId, picks = []) {
  const el = document.getElementById(containerId);
  if (!el) return;

  const sorted = [...picks].sort((a, b) => (a.position || 99) - (b.position || 99));
  const starters = sorted.filter((p) => (p.position || 1) <= 11);
  const bench = sorted.filter((p) => (p.position || 1) > 11);

  const lines = [1, 2, 3, 4].map((typeId) => starters.filter((p) => p.element_type === typeId));

  const cardHtml = (p, isBench = false) => {
    const badge = p.is_captain
      ? `<span class="pitch-cap-badge">C</span>`
      : p.is_vice_captain
      ? `<span class="pitch-cap-badge">V</span>`
      : "";
    const pts = isBench ? (p.points ?? 0) : (p.points ?? 0) * (p.is_captain ? 2 : 1);
    return `
      <div class="pitch-player-card">
        <div class="pitch-shirt-wrap">
          ${badge}
          <svg width="30" height="26" viewBox="0 0 36 32" aria-hidden="true">
            <path d="M10 4L3 9L7 15L10 12V28H26V12L29 15L33 9L26 4L22 7C20.5 8.5 15.5 8.5 14 7L10 4Z" fill="${p.shirtColor || "#dc2626"}" stroke="#111827" stroke-width="2"/>
          </svg>
        </div>
        <div class="pitch-name-tag">${p.name || "Player"}</div>
        <div class="pitch-pts-tag${isBench ? " is-sub" : ""}">${pts} pts</div>
      </div>
    `;
  };

  el.innerHTML = `
    <div class="fpl-pitch-board">
      ${lines.map((grp) => grp.length ? `<div class="pitch-line-row">${grp.map((p) => cardHtml(p, false)).join("")}</div>` : "").join("")}
      ${bench.length ? `
        <div class="pitch-bench-strip">
          <div class="pitch-bench-label">Bench</div>
          <div class="pitch-line-row">${bench.map((p) => cardHtml(p, true)).join("")}</div>
        </div>
      ` : ""}
    </div>
  `;
}
