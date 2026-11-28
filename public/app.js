/* =========================================================================
   LIVE FPL ENDPOINT CONFIGURATION (CLOUDFLARE PAGES FUNCTIONS /api/fpl)
   ========================================================================= */
const FPL_BASE = "/api/fpl";

const appState = {
  teamId: null,
  gw: null,
  selectedLeagueId: null,
  standingsView: "Standard View",
  activePitchView: false,
  oppPitchView: true,
  selectedOpponentId: null,
  col3Mode: "opponent",
  bottomSubTab: "other",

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
  livePlayersById: new Map(),
  standingsData: null,
  leagueEntryDetails: new Map(), // entryId -> { cap, chip, inPlay, toStart, gwNet }
  fixtures: []
};

/* =========================================================================
   FETCH & OFFICIAL FPL SHIRT HELPERS
   ========================================================================= */
async function fetchFplJson(endpointPath) {
  const cleanPath = endpointPath.startsWith("/") ? endpointPath : `/${endpointPath}`;
  const res = await fetch(`${FPL_BASE}${cleanPath}`, {
    headers: { Accept: "application/json" }
  });
  if (!res.ok) {
    throw new Error(`FPL API ${res.status} on ${cleanPath}`);
  }
  return res.json();
}

function getOfficialShirtUrl(teamCode, isGoalkeeper = false) {
  if (!teamCode) return "";
  const suffix = isGoalkeeper ? `${teamCode}_1-66.png` : `${teamCode}-66.png`;
  return `https://fantasy.premierleague.com/dist/img/shirts/standard/shirt_${suffix}`;
}

function renderOfficialJerseyHtml(teamCode, isGoalkeeper = false, sizeClass = "w-5 h-5") {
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
  showToast(`Loading Team #${teamId} from FPL API...`);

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
    appState.oppPicksData = null;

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

    document.getElementById("landing-view").classList.add("hidden");
    document.getElementById("dashboard-view").classList.remove("hidden");

    renderAllDashboardPanels();
    try {
      const hashParts = [`team=${encodeURIComponent(appState.teamId)}`];
      if (appState.selectedLeagueId) hashParts.push(`league=${encodeURIComponent(appState.selectedLeagueId)}`);
      if (appState.gw) hashParts.push(`gw=${encodeURIComponent(appState.gw)}`);
      window.location.hash = hashParts.join("&");
    } catch (_) {}

    showToast(`Loaded ${entryData.name} (${entryData.player_first_name} ${entryData.player_last_name})`);
  } catch (err) {
    console.error(err);
    setLoginError(
      `Could not load Team ID "${teamId}". Verify the ID exists on FPL and that /api/fpl is active.`
    );
    showToast(`Failed to load Team #${teamId}`);
  } finally {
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
  appState.livePlayersById = new Map((liveRes.elements || []).map((el) => [el.id, el]));
  appState.fixtures = fixturesRes || [];
  appState.standingsData = standingsRes || null;
  appState.leagueEntryDetails.clear();

  // Hydrate mini-league managers' Captain, Chip, In Play, To Start, and GW Net
  await hydrateMiniLeagueDetails();

  if (appState.selectedOpponentId) {
    try {
      appState.oppPicksData = await fetchFplJson(`/entry/${appState.selectedOpponentId}/event/${gw}/picks/`);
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

  // Fetch picks for top 25 visible managers in parallel
  const slice = results.slice(0, 25);
  await Promise.all(
    slice.map(async (row) => {
      try {
        const pData = String(row.entry) === String(appState.teamId) && appState.picksData
          ? appState.picksData
          : await fetchFplJson(`/entry/${row.entry}/event/${appState.gw}/picks/`);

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
          chip: pData.active_chip ? formatChipShort(pData.active_chip) : null,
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

function formatChipShort(chipName) {
  const map = {
    wildcard: "WC",
    freehit: "FH",
    bboost: "BB",
    "3xc": "TC"
  };
  return map[chipName] || chipName.toUpperCase();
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
  appState.oppPicksData = null;

  document.getElementById("dashboard-view").classList.add("hidden");
  document.getElementById("landing-view").classList.remove("hidden");
  const input = document.getElementById("team-id-input");
  if (input) {
    input.value = "";
    input.focus();
  }
  setLoginError("");
}

async function handleGwChange(newGw) {
  appState.gw = parseInt(newGw, 10);
  showToast(`Loading Gameweek ${appState.gw}...`);
  await loadGameweekAndLeagueData();
  renderAllDashboardPanels();
}

function copyShareLink() {
  if (!appState.teamId) return;
  const url = `${window.location.origin}${window.location.pathname}#team=${encodeURIComponent(appState.teamId)}&league=${encodeURIComponent(appState.selectedLeagueId || "")}&gw=${appState.gw}`;
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(url).catch(() => {});
  }
  showToast(`Copied link for Team #${appState.teamId}`);
}

/* =========================================================================
   MINI-LEAGUE SELECTOR & RICH STANDINGS TABLE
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
  if (ownerLabel) ownerLabel.textContent = `Leagues for Team #${appState.teamId || "-"} (${leagues.length})`;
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
          <div class="text-[10.5px] ${isSelected ? "text-blue-100" : "text-gray-400"}">League ID: ${lg.id}</div>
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
  const menu = document.getElementById("league-dropdown-menu");
  if (menu) menu.classList.add("hidden");
  showToast("Loading league standings...");
  await loadGameweekAndLeagueData();
  renderAllDashboardPanels();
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
  const leagueId = (standingsLeagueInfo && standingsLeagueInfo.id) || (activeLeague && activeLeague.id) || "-";
  const userRank = activeLeague && activeLeague.entry_rank ? `#${Number(activeLeague.entry_rank).toLocaleString()}` : "-";

  if (titleEl) titleEl.textContent = leagueName;
  if (leagueBtnLabel) leagueBtnLabel.textContent = leagueName;
  if (leagueRankBadge) leagueRankBadge.textContent = userRank;
  if (subEl) subEl.textContent = `ID: ${leagueId} • ${results.length} Managers`;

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

  if (view === "Compact View") {
    thead.innerHTML = `
      <tr>
        <th class="text-left pl-2">#</th>
        <th class="text-left">Team / Manager</th>
        <th class="text-center">Cap</th>
        <th class="text-right">GW Net</th>
        <th class="text-right pr-2">Total</th>
      </tr>
    `;
    tbody.innerHTML = results.map((row) => {
      const isUser = String(row.entry) === String(appState.teamId);
      const isOpp = String(row.entry) === String(appState.selectedOpponentId);
      const rowClass = isUser ? "active-manager-row" : (isOpp ? "opponent-selected-row" : "");
      const details = appState.leagueEntryDetails.get(String(row.entry)) || { cap: "-", gwNet: row.event_total };

      return `
        <tr class="${rowClass} cursor-pointer" onclick="selectOpponent('${row.entry}')">
          <td class="pl-2 font-semibold">
            <div class="flex items-center gap-1">
              <span>${row.rank}</span>
              ${renderMoveArrow(row.rank, row.last_rank)}
            </div>
          </td>
          <td>
            <div class="font-bold text-white leading-tight truncate max-w-[130px] hover:underline">${escapeHtml(row.entry_name)}</div>
            <div class="text-[10.5px] text-gray-300 leading-tight truncate max-w-[130px] hover:underline">${escapeHtml(row.player_name)}</div>
          </td>
          <td class="text-center text-[11px] text-gray-200">${escapeHtml(details.cap)}</td>
          <td class="text-right font-semibold">${details.gwNet}</td>
          <td class="text-right pr-2 font-bold text-white">${row.total}</td>
        </tr>
      `;
    }).join("");
    return;
  }

  // Rich Standard / Season View with Captain, Chip, In Play, To Start, GW Net, Total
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
    const isUser = String(row.entry) === String(appState.teamId);
    const isOpp = String(row.entry) === String(appState.selectedOpponentId);
    const rowClass = isUser ? "active-manager-row" : (isOpp ? "opponent-selected-row" : "");
    const details = appState.leagueEntryDetails.get(String(row.entry)) || {
      cap: "-",
      chip: null,
      inPlay: 0,
      toStart: 0,
      gwNet: row.event_total
    };

    return `
      <tr class="${rowClass} cursor-pointer" onclick="selectOpponent('${row.entry}')">
        <td class="pl-2 align-top pt-1.5">
          <div class="font-bold text-white leading-none">${row.rank}</div>
          <div class="mt-1 leading-none">${renderMoveArrow(row.rank, row.last_rank)}</div>
        </td>
        <td class="min-w-[135px]">
          <div
            onclick="event.stopPropagation(); selectOpponent('${row.entry}')"
            class="font-bold text-white text-[12px] leading-tight truncate max-w-[155px] hover:underline cursor-pointer"
            title="Click to open ${escapeHtml(row.entry_name)} Pitch View"
          >
            ${escapeHtml(row.entry_name)}
            <span class="font-normal text-[11px] ${isUser ? "text-blue-100" : "text-gray-300"}">(${escapeHtml(row.player_name)})</span>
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
  }).join("");
}

/* =========================================================================
   ACTIVE MANAGER PANEL & PERSPECTIVE SVG PITCH WITH OFFICIAL JERSEYS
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

function buildOfficialPitchHtml(players) {
  const starters = players.filter((p) => !p.isSub);
  const subs = players.filter((p) => p.isSub);
  const gkp = starters.filter((p) => p.pos === "GKP");
  const def = starters.filter((p) => p.pos === "DEF");
  const mid = starters.filter((p) => p.pos === "MID");
  const fwd = starters.filter((p) => p.pos === "FWD");

  const renderPitchCard = (p) => {
    const shirtUrl = getOfficialShirtUrl(p.teamCode, p.isGoalkeeper);
    const hasPlayed = p.minutes > 0;
    const ptsText = hasPlayed ? `${p.displayPts} pts` : (p.teamShort || "-");
    return `
      <div class="pitch-player-card" title="${escapeHtml(p.name)} (${escapeHtml(p.teamShort)})">
        <div class="pitch-shirt-wrap">
          <img
            src="${shirtUrl}"
            alt="${escapeHtml(p.name)}"
            class="pitch-shirt-img"
            onerror="this.onerror=null;this.src='data:image/svg+xml;utf8,<svg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 24 24%22><path d=%22M6 4L2 8l3 3 2-1.5V20h10V9.5L19 11l3-3-4-4-3 2c-1.2.8-4.8.8-6 0L6 4z%22 fill=%22%23dc2626%22 stroke=%22%23111%22 stroke-width=%221.5%22/></svg>';"
          />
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
      <div class="pitch-row">${gkp.map(renderPitchCard).join("")}</div>
      <div class="pitch-row">${def.map(renderPitchCard).join("")}</div>
      <div class="pitch-row">${mid.map(renderPitchCard).join("")}</div>
      <div class="pitch-row">${fwd.map(renderPitchCard).join("")}</div>
    </div>
    <div class="mt-2 bg-[#23262b] border border-[#3d424a] rounded p-2">
      <div class="text-[10.5px] font-bold uppercase tracking-wider text-gray-400 mb-1.5">Substitutes Bench</div>
      <div class="flex justify-around gap-1 overflow-x-auto">${subs.map(renderPitchCard).join("")}</div>
    </div>
  `;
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
  document.getElementById("panel-team-id-badge").textContent = `#${appState.teamId}`;
  document.getElementById("header-team-id-pill").textContent = `Team ID: #${appState.teamId}`;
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
    <span class="chip-pill">${escapeHtml(activeChip ? formatChipShort(activeChip) : "None")}</span>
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

  const picks = (picksData && picksData.picks) || [];
  const enrichedPicks = picks.map((pk) => {
    const info = getPlayerInfo(pk.element);
    const mult = pk.multiplier || 1;
    const displayPts = pk.position <= 11 ? info.pts * mult : info.pts;
    return {
      ...info,
      positionSlot: pk.position,
      isCap: Boolean(pk.is_captain),
      isVice: Boolean(pk.is_vice_captain),
      isSub: pk.position > 11,
      displayPts,
      imp: Math.round(info.selectedByPercent)
    };
  });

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
    document.getElementById("active-squad-pitch-container").innerHTML = buildOfficialPitchHtml(enrichedPicks);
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
        <td class="pl-2">
          <div class="flex items-center gap-1.5">
            ${renderOfficialJerseyHtml(info.teamCode, info.isGoalkeeper, "w-4 h-4")}
            <span class="font-semibold text-white text-[12px]">${escapeHtml(info.name)}</span>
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
   COLUMN 3: CLICK TEAM / MANAGER NAME -> OPENS PITCH VIEW OF THAT TEAM
   ========================================================================= */
async function selectOpponent(entryId) {
  appState.selectedOpponentId = String(entryId);
  appState.col3Mode = "opponent";
  // Automatically open the team in Pitch View when clicked from the league table
  appState.oppPitchView = true;
  const toggle = document.getElementById("opp-pitch-toggle");
  if (toggle) {
    toggle.classList.add("active");
    toggle.setAttribute("aria-checked", "true");
  }

  renderStandingsTable();
  const titleEl = document.getElementById("opponent-panel-title");
  const areaEl = document.getElementById("col3-content-area");
  if (titleEl) titleEl.textContent = "Loading squad...";
  if (areaEl) areaEl.innerHTML = `<div class="text-gray-300 py-4 text-center">Loading official jerseys &amp; pitch view...</div>`;

  if (appState.gw) {
    try {
      appState.oppPicksData = String(entryId) === String(appState.teamId) && appState.picksData
        ? appState.picksData
        : await fetchFplJson(`/entry/${entryId}/event/${appState.gw}/picks/`);
    } catch (_) {
      appState.oppPicksData = null;
    }
  }
  renderCol3Panel();
}

function toggleOppPitchView() {
  appState.oppPitchView = !appState.oppPitchView;
  const toggle = document.getElementById("opp-pitch-toggle");
  if (toggle) {
    toggle.classList.toggle("active", appState.oppPitchView);
    toggle.setAttribute("aria-checked", String(appState.oppPitchView));
  }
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
    areaEl.innerHTML = `<div class="text-gray-300">Click on any team name or manager in the league table to view their pitch lineup and official jerseys.</div>`;
    return;
  }

  const userRow = results.find((r) => String(r.entry) === String(appState.teamId));
  const diff = userRow ? oppRow.total - userRow.total : null;
  const diffBadge = diff === null ? "" : (diff >= 0 ? `+${diff} pts ahead` : `${diff} pts behind`);
  const details = appState.leagueEntryDetails.get(String(oppRow.entry)) || {};

  titleEl.textContent = oppRow.entry_name;

  const oppPicks = ((appState.oppPicksData && appState.oppPicksData.picks) || []).map((pk) => {
    const info = getPlayerInfo(pk.element);
    return {
      ...info,
      isCap: Boolean(pk.is_captain),
      isVice: Boolean(pk.is_vice_captain),
      isSub: pk.position > 11,
      displayPts: pk.position <= 11 ? info.pts * (pk.multiplier || 1) : info.pts
    };
  });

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

      ${appState.oppPitchView && oppPicks.length ? buildOfficialPitchHtml(oppPicks) : `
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
   COLUMN 4: MY FEED & FIXTURES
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
    summaryEl.innerHTML = `Team <strong>#${appState.teamId}</strong> • GW <strong>${appState.gw}</strong>${activeLeague ? ` • League: <strong>${escapeHtml(activeLeague.name)}</strong>` : ""}`;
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
  initTooltips();
  const hash = window.location.hash.replace(/^#/, "");
  if (hash) {
    const params = new URLSearchParams(hash);
    const teamParam = params.get("team");
    const leagueParam = params.get("league");
    const gwParam = params.get("gw");
    if (teamParam && /^\d+$/.test(teamParam)) {
      loadUserByTeamId(teamParam, leagueParam, gwParam ? parseInt(gwParam, 10) : null);
    }
  }
});
