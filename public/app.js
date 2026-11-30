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
  oppPitchView: false,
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

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/* =========================================================================
   AUTOMATIC SYSTEM THEME SYNC (LIGHT / DARK)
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
   CENTERED GREEN LOADING SPINNER HELPER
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
      src="${escapeHtml(url)}"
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
   LOGIN & TEAM ID ENTRY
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
      window.__fplBootstrapCache = boot;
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
      function buildPitchHtml(enrichedPicks, options = {}) {
  const showBench = options.showBench !== false;
  const starters = enrichedPicks.filter((p) => !p.isSub);
  const subs = enrichedPicks.filter((p) => p.isSub);

  const lines = [
    starters.filter((p) => p.pos === "GKP"),
    starters.filter((p) => p.pos === "DEF"),
    starters.filter((p) => p.pos === "MID"),
    starters.filter((p) => p.pos === "FWD")
  ];

  const renderCard = (p, isBench = false) => {
    const capCircle = p.isCap
      ? `<span class="lfpl-cap-circle" title="Captain">C</span>`
      : p.isVice
      ? `<span class="lfpl-cap-circle" style="background:#374151;" title="Vice Captain">V</span>`
      : "";

    const zeroRedCls = !isBench && p.displayPts === 0 && p.minutes === 0 ? " is-zero-red" : "";
    const leftPct = (p.selectedByPercent || 0).toFixed(1);
    const rightPct = ((p.selectedByPercent || 0) * (p.isCap ? 1.5 : 0.65)).toFixed(1);

    return `
      <div class="lfpl-card" title="${escapeHtml(p.name)} (${escapeHtml(p.teamShort)}) · ${p.displayPts} pts">
        <div class="lfpl-shirt-stage">
          ${capCircle}
          ${renderOfficialJerseyHtml(p.teamCode, p.isGoalkeeper, "w-9 h-8")}
        </div>
        <div class="lfpl-nameplate">${escapeHtml(p.name)}</div>
        <div class="lfpl-pts-strip${zeroRedCls}">${p.displayPts}</div>
        <div class="lfpl-pct-split">
          <div class="lfpl-pct-left">${leftPct}%</div>
          <div class="lfpl-pct-right">${rightPct}%</div>
        </div>
      </div>
    `;
  };

  return `
    <div class="lfpl-pitch-shell">
      <div class="lfpl-pitch-lines">
        <div class="lfpl-penalty-box-top"></div>
        ${lines
          .map((rowPlayers) =>
            rowPlayers.length
              ? `<div class="lfpl-pitch-row">${rowPlayers.map((p) => renderCard(p, false)).join("")}</div>`
              : ""
          )
          .join("")}
      </div>

      ${
        showBench && subs.length
          ? `
        <div class="lfpl-bench-box">
          <div class="lfpl-pitch-row">${subs.map((p) => renderCard(p, true)).join("")}</div>
        </div>
      `
          : ""
      }
    </div>
  `;
}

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
   ACTIVE MANAGER PANEL & SQUAD (WITH PITCH VIEW TOGGLE)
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

function buildPitchHtml(enrichedPicks) {
  const starters = enrichedPicks.filter((p) => !p.isSub);
  const subs = enrichedPicks.filter((p) => p.isSub);

  const lines = [
    starters.filter((p) => p.pos === "GKP"),
    starters.filter((p) => p.pos === "DEF"),
    starters.filter((p) => p.pos === "MID"),
    starters.filter((p) => p.pos === "FWD")
  ];

  const renderPitchSlot = (p, isBench = false) => {
    const capBadge = p.isCap
      ? `<span class="cap-badge">C</span>`
      : p.isVice
      ? `<span class="cap-badge" style="background:#374151;">V</span>`
      : "";

    return `
      <div class="flex flex-col items-center w-[64px] sm:w-[74px] text-center">
        <div class="relative flex items-center justify-center mb-0.5">
          ${renderOfficialJerseyHtml(p.teamCode, p.isGoalkeeper, "w-7 h-7 sm:w-8 sm:h-8")}
          ${capBadge ? `<span class="absolute -top-1 -right-2">${capBadge}</span>` : ""}
        </div>
        <div class="w-full bg-[#111317] text-white text-[10px] font-bold px-1 py-0.5 rounded-t truncate">
          ${escapeHtml(p.name)}
        </div>
        <div class="w-full ${isBench ? "bg-gray-200 text-gray-900" : "bg-[#00ff87] text-[#111317]"} text-[10px] font-extrabold px-1 py-0.5 rounded-b">
          ${p.displayPts} pts
        </div>
      </div>
    `;
  };

  return `
    <div class="rounded border border-[#255c39] bg-gradient-to-b from-[#237440] to-[#1b5e33] p-2.5 space-y-2.5">
      ${lines
        .map((rowPlayers) =>
          rowPlayers.length
            ? `<div class="flex flex-wrap justify-center gap-2">${rowPlayers.map((p) => renderPitchSlot(p, false)).join("")}</div>`
            : ""
        )
        .join("")}
      ${
        subs.length
          ? `
        <div class="pt-2 border-t border-white/20 bg-black/25 rounded p-1.5">
          <div class="text-[9.5px] font-bold uppercase tracking-wider text-gray-200 mb-1">Bench</div>
          <div class="flex flex-wrap justify-center gap-2">${subs.map((p) => renderPitchSlot(p, true)).join("")}</div>
        </div>
      `
          : ""
      }
    </div>
  `;
}

function renderActiveSquadViews() {
  const enriched = enrichPicksList(appState.picksData);
  const tbody = document.getElementById("active-squad-tbody");
  const pitchWrap = document.getElementById("active-squad-pitch-container");
  const listWrap = document.getElementById("active-squad-list-container");
  const toggleEl = document.getElementById("active-pitch-toggle");

  if (toggleEl) {
    toggleEl.classList.toggle("active", appState.activePitchView);
    toggleEl.setAttribute("aria-checked", String(appState.activePitchView));
  }

  if (listWrap) listWrap.classList.toggle("hidden", appState.activePitchView);
  if (pitchWrap) {
    pitchWrap.classList.toggle("hidden", !appState.activePitchView);
    if (appState.activePitchView) {
      pitchWrap.innerHTML = enriched.length
        ? buildPitchHtml(enriched)
        : `<div class="text-xs text-gray-400 py-4 text-center">No squad picks available for GW ${appState.gw}.</div>`;
    }
  }

  if (tbody) {
    tbody.innerHTML = enriched.length
      ? enriched
          .map((p) => {
            const subLabel = p.isSub ? `<span class="text-[10px] text-gray-400 ml-1">(SUB)</span>` : "";
            const capLabel = p.isCap
              ? `<span class="cap-badge ml-1">C</span>`
              : p.isVice
              ? `<span class="cap-badge ml-1" style="background:#374151;">V</span>`
              : "";
            return `
              <tr class="${p.isSub ? "opacity-75" : ""}">
                <td class="pl-2 py-1.5">
                  <div class="flex items-center gap-1.5">
                    ${renderOfficialJerseyHtml(p.teamCode, p.isGoalkeeper, "w-4 h-4")}
                    <span class="font-bold text-white truncate max-w-[110px]">${escapeHtml(p.name)}</span>
                    ${capLabel}${subLabel}
                  </div>
                </td>
                <td class="text-gray-300 text-[11px]">${escapeHtml(p.pos)} · ${escapeHtml(p.teamShort)}</td>
                <td class="text-right font-bold text-white">${p.displayPts}</td>
                <td class="text-right pr-2 text-gray-300 text-[11px]">${p.selectedByPercent.toFixed(1)}%</td>
              </tr>
            `;
          })
          .join("")
      : `<tr><td colspan="4" class="text-center py-4 text-gray-400">No picks loaded</td></tr>`;
  }
}

function toggleActivePitchView() {
  appState.activePitchView = !appState.activePitchView;
  renderActiveSquadViews();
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
    ? Math.round(lastThree.reduce((acc, s) => acc + (s.total_points || 0), 0) / lastThree.length)
    : null;

  const seasonsLink = document.getElementById("meta-seasons-link");
  const historySub = document.getElementById("meta-history-sub");
  if (seasonsLink) {
    seasonsLink.textContent = seasonsCount ? `${seasonsCount} Seasons` : "1st Season";
  }
  if (historySub) {
    historySub.textContent = avg3 ? ` (Last 3 Avg.: ${avg3.toLocaleString()})` : "";
  }

  const totalPts = entryHist.total_points ?? gwHist.total_points ?? entry.summary_overall_points ?? 0;
  const gwPts = entryHist.points ?? gwHist.points ?? entry.summary_event_points ?? 0;
  const transfersCost = entryHist.event_transfers_cost ?? gwHist.event_transfers_cost ?? 0;
  const transfersCount = entryHist.event_transfers ?? gwHist.event_transfers ?? 0;
  const bankVal = typeof entryHist.bank === "number" ? (entryHist.bank / 10).toFixed(1) : "0.0";
  const teamVal = typeof entryHist.value === "number"
    ? (entryHist.value / 10).toFixed(1)
    : (entry.last_deadline_value ? (entry.last_deadline_value / 10).toFixed(1) : "-");

  document.getElementById("meta-total-pts").textContent = Number(totalPts).toLocaleString();
  document.getElementById("meta-gw-pts").textContent = String(gwPts);
  document.getElementById("meta-transfers").textContent =
    transfersCost > 0 ? `${transfersCount} (-${transfersCost} pts)` : `${transfersCount} (Free)`;

  const overallRank = entryHist.overall_rank ?? gwHist.overall_rank ?? entry.summary_overall_rank;
  const gwRank = entryHist.rank ?? gwHist.rank ?? entry.summary_event_rank;
  document.getElementById("meta-live-rank").textContent = overallRank ? Number(overallRank).toLocaleString() : "-";
  document.getElementById("meta-gw-rank").textContent = gwRank ? `(GW: ${Number(gwRank).toLocaleString()})` : "";

  const activeChip = picksData && picksData.active_chip ? formatChipShort(picksData.active_chip) : null;
  const chipRowEl = document.getElementById("meta-chip-row");
  if (chipRowEl) {
    const usedChipsHtml = chipsPlayed
      .map((c) => `<span class="chip-pill">${escapeHtml(formatChipShort(c.name) || c.name)}</span>`)
      .join(" ");
    chipRowEl.innerHTML = `${
      activeChip ? `<span class="chip-pill">${escapeHtml(activeChip)}</span>` : `<span class="text-gray-400">None</span>`
    }${usedChipsHtml ? ` <span class="text-[11px] text-gray-300">(Used: ${usedChipsHtml})</span>` : ""}`;
  }

  document.getElementById("meta-team-value").textContent =
    teamVal !== "-" ? `${teamVal}m (${(Number(teamVal) - Number(bankVal)).toFixed(1)}m + ${bankVal}m bank)` : "-";

  const gwNet = Number(gwPts) - Number(transfersCost);
  document.getElementById("box-gw-net").textContent = String(gwNet);

  const results = (appState.standingsData && appState.standingsData.standings && appState.standingsData.standings.results) || [];
  const avgLeagueGw = results.length
    ? Math.round(results.reduce((s, r) => s + (r.event_total || 0), 0) / results.length)
    : 45;
  const diffSafety = gwNet - avgLeagueGw;
  const safetyEl = document.getElementById("box-safety");
  if (safetyEl) {
    safetyEl.textContent = `${avgLeagueGw} (${diffSafety >= 0 ? "+" : ""}${diffSafety})`;
  }

  renderActiveSquadViews();
  renderBottomSubTab();
}

/* =========================================================================
   BOTTOM SUB-TABS & COLUMN 3 (OPPONENT + MORE DROPDOWN)
   ========================================================================= */
function setBottomSubTab(tab) {
  appState.bottomSubTab = tab;
  const otherBtn = document.getElementById("subtab-other-players");
  const trBtn = document.getElementById("subtab-transfer-suggestions");
  if (otherBtn) {
    otherBtn.className = tab === "other"
      ? "bg-[#2b2e33] text-white text-xs font-semibold px-3 py-1.5 rounded-t border-t border-x border-[#3d424a] cursor-pointer"
      : "bg-[#1b1d21] hover:bg-[#26292e] text-gray-300 text-xs font-semibold px-3 py-1.5 rounded-t cursor-pointer";
  }
  if (trBtn) {
    trBtn.className = tab === "transfers"
      ? "bg-[#2b2e33] text-white text-xs font-semibold px-3 py-1.5 rounded-t border-t border-x border-[#3d424a] cursor-pointer"
      : "bg-[#1b1d21] hover:bg-[#26292e] text-gray-300 text-xs font-semibold px-3 py-1.5 rounded-t cursor-pointer";
  }
  renderBottomSubTab();
}

function renderBottomSubTab() {
  const tbody = document.getElementById("bottom-players-tbody");
  if (!tbody) return;

  const ownedIds = new Set(((appState.picksData && appState.picksData.picks) || []).map((p) => p.element));
  const candidates = [...appState.elementsById.values()]
    .filter((el) => !ownedIds.has(el.id))
    .map((el) => getPlayerInfo(el.id))
    .sort((a, b) => (appState.bottomSubTab === "transfers" ? b.selectedByPercent - a.selectedByPercent : b.pts - a.pts))
    .slice(0, 6);

  tbody.innerHTML = candidates.length
    ? candidates
        .map((p) => `
          <tr>
            <td class="pl-2 py-1.5">
              <div class="flex items-center gap-1.5">
                ${renderOfficialJerseyHtml(p.teamCode, p.isGoalkeeper, "w-4 h-4")}
                <span class="font-bold text-white truncate max-w-[110px]">${escapeHtml(p.name)}</span>
              </div>
            </td>
            <td class="text-gray-300 text-[11px]">${escapeHtml(p.pos)} · ${escapeHtml(p.teamShort)}</td>
            <td class="text-right font-bold text-white">${p.pts}</td>
            <td class="text-right pr-2 text-gray-300 text-[11px]">${p.selectedByPercent.toFixed(1)}%</td>
          </tr>
        `)
        .join("")
    : `<tr><td colspan="4" class="text-center py-3 text-gray-400">No suggestions available</td></tr>`;
}

async function selectOpponent(entryId) {
  const key = String(entryId);
  appState.selectedOpponentId = key;
  appState.expandedLeagueEntryId = appState.expandedLeagueEntryId === key ? null : key;
  appState.col3Mode = "opponent";

  try {
    appState.oppPicksData = await fetchPicksCached(key, appState.gw);
  } catch (_) {
    appState.oppPicksData = null;
  }

  renderStandingsTable();
  renderCol3Opponent();
}

function toggleOppPitchView() {
  appState.oppPitchView = !appState.oppPitchView;
  renderCol3Opponent();
}

function renderCol3Opponent() {
  const toggleEl = document.getElementById("opp-pitch-toggle");
  const titleEl = document.getElementById("opponent-panel-title");
  const area = document.getElementById("col3-content-area");
  if (!area) return;

  if (toggleEl) {
    toggleEl.classList.toggle("active", appState.oppPitchView);
    toggleEl.setAttribute("aria-checked", String(appState.oppPitchView));
  }

  const results = (appState.standingsData && appState.standingsData.standings && appState.standingsData.standings.results) || [];
  const oppRow = results.find((r) => String(r.entry) === String(appState.selectedOpponentId));

  if (!oppRow) {
    if (titleEl) titleEl.textContent = "Select Team";
    area.innerHTML = `Click on a team from your league to compare with your own team.`;
    return;
  }

  if (titleEl) titleEl.textContent = oppRow.entry_name || "Opponent";
  const oppPicks = enrichPicksList(appState.oppPicksData);

  area.innerHTML = `
    <div class="space-y-2.5">
      <div class="flex items-center justify-between border-b border-[#2c3037] pb-2">
        <div>
          <div class="font-bold text-white">${escapeHtml(oppRow.entry_name)}</div>
          <div class="text-[11px] text-gray-400">${escapeHtml(oppRow.player_name)} · Rank #${oppRow.rank}</div>
        </div>
        <div class="text-right">
          <div class="text-sm font-extrabold text-[#4ade80]">${oppRow.event_total} pts</div>
          <div class="text-[10.5px] text-gray-400">Total: ${oppRow.total}</div>
        </div>
      </div>

      ${
        appState.oppPitchView && oppPicks.length
          ? buildPitchHtml(oppPicks)
          : oppPicks.length
          ? `
          <table class="dense-table">
            <thead>
              <tr>
                <th class="text-left pl-1">Player</th>
                <th class="text-left">Pos</th>
                <th class="text-right pr-1">Pts</th>
              </tr>
            </thead>
            <tbody>
              ${oppPicks.map((p) => `
                <tr>
                  <td class="pl-1 py-1 font-semibold text-white">${escapeHtml(p.name)}${p.isCap ? ` <span class="cap-badge">C</span>` : ""}</td>
                  <td class="text-gray-400 text-[11px]">${escapeHtml(p.pos)}</td>
                  <td class="text-right pr-1 font-bold text-white">${p.displayPts}</td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        `
          : `<div class="text-gray-400 py-3 text-center">No picks loaded for this manager.</div>`
      }
    </div>
  `;
}

function toggleMoreDropdown() {
  const menu = document.getElementById("more-dropdown-menu");
  if (menu) menu.classList.toggle("hidden");
}

function setCol3Mode(mode) {
  appState.col3Mode = mode;
  document.getElementById("more-dropdown-menu")?.classList.add("hidden");
  const area = document.getElementById("col3-content-area");
  const heading = document.getElementById("opponent-panel-title");
  if (!area) return;

  const titles = {
    opponent: appState.selectedOpponentId ? "Opponent Comparison" : "Select Team",
    statistics: "Statistics",
    highlights: "Highlights",
    "in-play": "In Play",
    "league-race": "League Race",
    settings: "Settings"
  };
  if (heading && titles[mode]) heading.textContent = titles[mode];

  if (mode === "opponent") {
    renderCol3Opponent();
    return;
  }

  const results = (appState.standingsData && appState.standingsData.standings && appState.standingsData.standings.results) || [];

  if (mode === "statistics") {
    const capCounts = new Map();
    appState.leagueEntryDetails.forEach((d) => {
      if (d.cap && d.cap !== "-") capCounts.set(d.cap, (capCounts.get(d.cap) || 0) + 1);
    });
    const topCaps = [...capCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
    area.innerHTML = `
      <div class="space-y-2">
        <div class="font-bold text-white">League Captaincy &amp; Stats</div>
        ${
          topCaps.length
            ? topCaps.map(([name, cnt]) => `<div class="flex justify-between py-1 border-b border-[#2c3037]"><span>${escapeHtml(name)}</span><span class="font-bold text-[#4ade80]">${cnt} managers</span></div>`).join("")
            : `<div class="text-gray-400">No captaincy data available.</div>`
        }
      </div>
    `;
  } else if (mode === "highlights") {
    const topScorers = [...appState.elementsById.values()]
      .map((el) => {
        const live = appState.livePlayersById.get(el.id);
        const pts = typeof live?.stats?.total_points === "number" ? live.stats.total_points : (el.event_points || 0);
        return { name: el.web_name, pts };
      })
      .sort((a, b) => b.pts - a.pts)
      .slice(0, 6);
    area.innerHTML = `
      <div class="space-y-2">
        <div class="font-bold text-white">GW ${appState.gw || ""} Top Scorers</div>
        ${topScorers.map((p) => `<div class="flex justify-between py-1 border-b border-[#2c3037]"><span>${escapeHtml(p.name)}</span><span class="font-bold text-[#4ade80]">${p.pts} pts</span></div>`).join("")}
      </div>
    `;
  } else if (mode === "in-play") {
    const liveFixtures = (appState.fixtures || []).filter((f) => f.started && !f.finished);
    area.innerHTML = `
      <div class="space-y-2">
        <div class="font-bold text-white">Matches In Play (${liveFixtures.length})</div>
        ${
          liveFixtures.length
            ? liveFixtures.map((f) => {
                const h = appState.teamsById.get(f.team_h)?.short_name || f.team_h;
                const a = appState.teamsById.get(f.team_a)?.short_name || f.team_a;
                return `<div class="flex justify-between py-1 border-b border-[#2c3037]"><span>${escapeHtml(h)} vs ${escapeHtml(a)}</span><span class="font-bold text-[#00ff87]">${f.team_h_score ?? 0} - ${f.team_a_score ?? 0}</span></div>`;
              }).join("")
            : `<div class="text-gray-400">No live matches in progress right now.</div>`
        }
      </div>
    `;
  } else if (mode === "league-race") {
    const leader = results[0];
    const me = results.find((r) => String(r.entry) === String(appState.teamId));
    const gap = leader && me ? leader.total - me.total : 0;
    area.innerHTML = `
      <div class="space-y-2">
        <div class="font-bold text-white">League Race</div>
        <div class="flex justify-between py-1 border-b border-[#2c3037]"><span>Leader</span><span class="font-bold text-white">${leader ? escapeHtml(leader.entry_name) : "-"} (${leader?.total ?? 0})</span></div>
        <div class="flex justify-between py-1 border-b border-[#2c3037]"><span>Your Gap to 1st</span><span class="font-bold text-[#3ea6ff]">${gap > 0 ? `-${gap} pts` : "0 pts (1st)"}</span></div>
      </div>
    `;
  } else if (mode === "settings") {
    area.innerHTML = `
      <div class="space-y-2.5">
        <div class="font-bold text-white">Dashboard Settings</div>
        <div class="text-gray-300">Active Team ID: <span class="font-bold text-white">${escapeHtml(appState.teamId || "-")}</span></div>
        <button type="button" onclick="switchToLanding()" class="px-3 py-1.5 rounded bg-[#007acc] hover:bg-[#006bb3] text-white font-bold text-xs cursor-pointer">
          Change Team ID
        </button>
      </div>
    `;
  }
}

/* =========================================================================
   COLUMN 4: MY FEED & MATCHES
   ========================================================================= */
function renderFeedAndMatches() {
  const feedTbody = document.getElementById("feed-tbody");
  const feedSummary = document.getElementById("feed-impact-summary");
  const liveList = document.getElementById("matches-live-list");
  const upcomingList = document.getElementById("matches-upcoming-list");

  const squadIds = new Set(((appState.picksData && appState.picksData.picks) || []).map((p) => p.element));
  const events = [];

  squadIds.forEach((elId) => {
    const info = getPlayerInfo(elId);
    const st = info.stats || {};
    if ((st.goals_scored || 0) > 0) {
      events.push({ time: `GW${appState.gw}`, player: info.name, label: `Goal (x${st.goals_scored})`, pts: st.goals_scored * 4 });
    }
    if ((st.assists || 0) > 0) {
      events.push({ time: `GW${appState.gw}`, player: info.name, label: `Assist (x${st.assists})`, pts: st.assists * 3 });
    }
    if ((st.bonus || 0) > 0) {
      events.push({ time: `GW${appState.gw}`, player: info.name, label: `Bonus`, pts: st.bonus });
    }
  });

  if (feedSummary) {
    feedSummary.textContent = events.length
      ? `${events.length} key scoring/bonus actions in GW ${appState.gw}`
      : `Live GW ${appState.gw} squad feed`;
  }

  if (feedTbody) {
    feedTbody.innerHTML = events.length
      ? events.slice(0, 15).map((ev) => `
          <tr>
            <td class="pl-2 py-1 text-[11px] text-gray-400">${escapeHtml(ev.time)}</td>
            <td class="py-1 font-semibold text-white">${escapeHtml(ev.player)}</td>
            <td class="py-1 text-gray-300 text-[11px]">${escapeHtml(ev.label)}</td>
            <td class="text-right pr-2 py-1 font-bold text-[#4ade80]">+${ev.pts}</td>
          </tr>
        `).join("")
      : `<tr><td colspan="4" class="text-center py-4 text-gray-400">No goal, assist, or bonus events yet</td></tr>`;
  }

  const liveOrDone = (appState.fixtures || []).filter((f) => f.started || f.finished);
  const upcoming = (appState.fixtures || []).filter((f) => !f.started);

  const fmtFix = (f) => {
    const h = appState.teamsById.get(f.team_h)?.short_name || f.team_h;
    const a = appState.teamsById.get(f.team_a)?.short_name || f.team_a;
    const score = f.started
      ? `${f.team_h_score ?? 0} - ${f.team_a_score ?? 0}`
      : (f.kickoff_time ? new Date(f.kickoff_time).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "TBD");
    return `
      <div class="px-2.5 py-1.5 flex items-center justify-between text-xs">
        <span class="font-semibold text-gray-200">${escapeHtml(h)} vs ${escapeHtml(a)}</span>
        <span class="font-bold ${f.started && !f.finished ? "text-[#00ff87]" : "text-gray-300"}">${escapeHtml(score)}</span>
      </div>
    `;
  };

  if (liveList) {
    liveList.innerHTML = liveOrDone.length
      ? liveOrDone.map(fmtFix).join("")
      : `<div class="px-2.5 py-2 text-gray-400">None</div>`;
  }

  if (upcomingList) {
    upcomingList.innerHTML = upcoming.length
      ? upcoming.map(fmtFix).join("")
      : `<div class="px-2.5 py-2 text-gray-400">None</div>`;
  }
}

/* =========================================================================
   MASTER RENDER & BOOTSTRAP INITIALIZATION
   ========================================================================= */
function renderAllDashboardPanels() {
  renderStandingsTable();
  renderActiveTeamPanel();
  if (appState.col3Mode === "opponent") {
    renderCol3Opponent();
  } else {
    setCol3Mode(appState.col3Mode);
  }
  renderFeedAndMatches();
}

document.addEventListener("click", (e) => {
  if (!e.target.closest("#league-dropdown-btn") && !e.target.closest("#league-dropdown-menu")) {
    document.getElementById("league-dropdown-menu")?.classList.add("hidden");
  }
  if (!e.target.closest("#standings-view-btn") && !e.target.closest("#standings-view-menu")) {
    document.getElementById("standings-view-menu")?.classList.add("hidden");
  }
  if (!e.target.closest("#tab-more-btn") && !e.target.closest("#more-dropdown-menu")) {
    document.getElementById("more-dropdown-menu")?.classList.add("hidden");
  }
});

document.addEventListener("DOMContentLoaded", async () => {
  initSystemTheme();

  try {
    const saved = JSON.parse(localStorage.getItem(SESSION_KEY) || "null");
    if (saved && saved.teamId && /^\d+$/.test(String(saved.teamId))) {
      await loadUserByTeamId(String(saved.teamId), saved.leagueId || null);
    } else {
      const boot = await fetchFplJson("/bootstrap-static/");
      appState.bootstrap = boot;
      window.__fplBootstrapCache = boot;
      appState.events = boot.events || [];
      startDeadlineTicker();
    }
  } catch (_) {}
});
