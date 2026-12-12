/* feed.js: the phone feed. Cards for the deadline, your team, upcoming fixtures, your rivals, the most transferred
   players and the top scorers this gameweek. Uses the snapshot, /api/picks, /api/gwstats, /api/me and /api/league.
   Each card runs on its own, so one failure leaves the rest working. Page key: feed. */
(() => {
  if (document.body.dataset.page !== "feed") return;

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const SHIRTS = "https://fantasy.premierleague.com/dist/img/shirts/standard";
  const REFRESH_MS = 60_000;

  const st = {
    snap: null,
    session: null,
    gw: 1,
    nextGw: 1,
    byId: new Map(),
    teamById: new Map(),
    stats: null,
  };

  const readyP = new Promise((resolve) =>
    document.addEventListener("fpl:ready", (e) => resolve(e.detail), { once: true }),
  );

  const put = (id, markup) => {
    const el = $(id);
    if (el) el.innerHTML = markup;
  };
  const pad = (n) => String(n).padStart(2, "0");
  const money = (tenths) => `£${(tenths / 10).toFixed(1)}m`;
  const short = (teamId) => st.teamById.get(teamId)?.short ?? "";
  const liveMap = () => window.FPL?.live?.() ?? new Map();

  function kickoffLabel(iso) {
    if (!iso) return "TBC";
    const d = new Date(iso);
    return `${d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })} ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
  }

  // Points for a player: the live feed during matches, otherwise the stored gameweek stats.
  function pointsOf(id, live) {
    const d = live.get(id);
    if (d) return d.p;
    return st.stats?.get(id)?.pts ?? 0;
  }

  async function api(path, options = {}) {
    const res = await fetch(`/api${path}`, options);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || `Request failed (${res.status})`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function readSession() {
    try {
      return JSON.parse(localStorage.getItem("fpl.session"));
    } catch {
      return null;
    }
  }

  function setNavCurrent() {
    document.querySelectorAll('nav a[href="/feed"]').forEach((a) => a.setAttribute("aria-current", "page"));
  }

  // Each card's body is filled by its own function, and a failure shows a short message in that card only.
  function card(key, fn) {
    Promise.resolve()
      .then(fn)
      .catch((err) => {
        console.error(`${key} failed:`, err);
        put(`fe-${key}-body`, `<p class="fe-empty">This card could not load. ${esc(err.message)}</p>`);
      });
  }

  // ---------- Deadline ----------
  function deadlineTarget() {
    const ev = st.snap.events.find((e) => e.next) ?? st.snap.events.find((e) => !e.finished);
    if (!ev) return null;
    const at = Date.parse(ev.deadline_time);
    return { id: ev.id, at };
  }

  function renderDeadline() {
    const d = deadlineTarget();
    if (!d) {
      put("fe-deadline", `<p class="fe-empty">No upcoming deadline.</p>`);
      return;
    }
    st.nextGw = d.id;
    put(
      "fe-deadline",
      `<div class="fe-head">
        <span class="fe-gwtag">Gameweek ${d.id}</span>
        <span class="fe-when">${esc(kickoffLabel(Number.isFinite(d.at) ? new Date(d.at).toISOString() : null))}</span>
      </div>
      <div class="fe-units" aria-live="off">
        <div><b data-u="d">--</b><small>Days</small></div>
        <div><b data-u="h">--</b><small>Hours</small></div>
        <div><b data-u="m">--</b><small>Mins</small></div>
        <div><b data-u="s">--</b><small>Secs</small></div>
      </div>`,
    );
    tickCountdown();
  }

  function tickCountdown() {
    const d = deadlineTarget();
    if (!d || !Number.isFinite(d.at)) return;
    let ms = Math.max(0, d.at - Date.now());
    const days = Math.floor(ms / 86400000);
    ms -= days * 86400000;
    const hours = Math.floor(ms / 3600000);
    ms -= hours * 3600000;
    const mins = Math.floor(ms / 60000);
    ms -= mins * 60000;
    const secs = Math.floor(ms / 1000);
    const set = (k, v) => {
      const el = document.querySelector(`[data-u="${k}"]`);
      if (el) el.textContent = pad(v);
    };
    set("d", days);
    set("h", hours);
    set("m", mins);
    set("s", secs);
  }

  // ---------- My team ----------
  async function renderTeam() {
    if (!st.session) {
      put(
        "fe-team-body",
        `<p class="fe-empty">Sign in with your FPL team ID to see your points, rank and team here.</p>
         <a class="fe-btn" href="/login">Sign in</a>`,
      );
      return;
    }
    const auth = { headers: { Authorization: `Bearer ${st.session.token}` } };
    const [meRes, picks] = await Promise.all([
      api("/me", auth),
      api(`/picks/${st.session.entryId}/${st.gw}`).catch(() => null),
    ]);
    const me = meRes.entry;
    const live = liveMap();
    const history = picks?.entry_history ?? {};
    const hit = Number(history.event_transfers_cost) || 0;
    const xi = (picks?.picks ?? []).filter((pk) => pk.position <= 11).sort((a, b) => a.position - b.position);

    let gw = 0;
    const cells = xi.map((pk) => {
      const p = st.byId.get(pk.element);
      const pts = pointsOf(pk.element, live) * (pk.multiplier ?? 1);
      gw += pts;
      const tag = pk.is_captain ? " (C)" : pk.is_vice_captain ? " (V)" : "";
      return `<div class="fe-chip"><b>${esc(p?.web_name ?? "")}${tag}</b><span>${pts} pts</span></div>`;
    });

    const bank = Number.isFinite(history.bank) ? money(history.bank) : "–";
    const value = Number.isFinite(history.value) ? money(history.value) : "–";
    const rank = me.summary_overall_rank ? Number(me.summary_overall_rank).toLocaleString() : "–";

    put(
      "fe-team-body",
      `<div class="fe-teamtop">
        <div><div class="fe-big">${gw}</div><small>Points this gameweek</small></div>
        <dl class="fe-kvs">
          <div><dt>GW net</dt><dd>${gw - hit}</dd></div>
          <div><dt>Overall</dt><dd>${Number(me.summary_overall_points ?? 0).toLocaleString()}</dd></div>
          <div><dt>Rank</dt><dd>${rank}</dd></div>
          <div><dt>Value</dt><dd>${value}</dd></div>
          <div><dt>Bank</dt><dd>${bank}</dd></div>
          <div><dt>Hits</dt><dd>${hit ? `−${hit}` : "0"}</dd></div>
        </dl>
      </div>
      <div class="fe-chips">${cells.join("") || `<p class="fe-empty">Your picks for this gameweek are not available yet.</p>`}</div>`,
    );
  }

  // ---------- Upcoming fixtures ----------
  function renderFixtures() {
    const list = st.snap.fixtures
      .filter((f) => f.gw === st.nextGw)
      .sort((a, b) => (a.kickoff ?? "~").localeCompare(b.kickoff ?? "~"))
      .slice(0, 8);
    if (!list.length) {
      put("fe-fixtures-body", `<p class="fe-empty">No fixtures found for this gameweek.</p>`);
      return;
    }
    put(
      "fe-fixtures-body",
      `<div class="fe-fxrow">${list
        .map(
          (f) => `<div class="fe-fx">
            <div class="fe-fxline"><b>${esc(short(f.home))}</b><span>v</span><b>${esc(short(f.away))}</b></div>
            <small>${esc(kickoffLabel(f.kickoff))}</small>
          </div>`,
        )
        .join("")}</div>`,
    );
  }

  // ---------- Rivals (your first classic league) ----------
  async function renderRivals() {
    if (!st.session) {
      put("fe-rivals-body", `<p class="fe-empty">Sign in to see your league rivals here.</p>`);
      return;
    }
    const auth = { headers: { Authorization: `Bearer ${st.session.token}` } };
    const { leagues } = await api("/me/leagues", auth);
    const first = leagues?.[0];
    if (!first) {
      put("fe-rivals-body", `<p class="fe-empty">You are not in a classic league yet.</p>`);
      return;
    }
    const data = await api(`/league/${first.id}?page=1`);
    const rows = (data.results ?? []).slice(0, 5);
    put(
      "fe-rivals-body",
      `<p class="fe-sub">${esc(data.league ?? first.name)}</p>
       <ol class="fe-rows">${rows
         .map(
           (r, i) => `<li class="fe-row">
             <span class="fe-rank">${r.rank ?? i + 1}</span>
             <div><div class="fe-name">${esc(r.team)}</div><div class="fe-sub">${esc(r.manager)}</div></div>
             <div class="fe-num">${Number(r.total) || 0}<small class="fe-sub">GW ${Number(r.gw) || 0}</small></div>
           </li>`,
         )
         .join("")}</ol>
       <a class="fe-btn" href="/leagues?id=${first.id}">Full table</a>`,
    );
  }

  // ---------- Most transferred in (this gameweek) ----------
  function renderTransfers() {
    const net = (p) => (Number(p.transfers_in) || 0) - (Number(p.transfers_out) || 0);
    const top = st.snap.players
      .slice()
      .sort((a, b) => net(b) - net(a))
      .slice(0, 8);
    put(
      "fe-transfers-body",
      `<ol class="fe-rows">${top
        .map((p) => {
          const n = net(p);
          return `<li class="fe-row">
            <div><div class="fe-name">${esc(p.web_name)}</div><div class="fe-sub">${esc(short(p.team))} · ${money(p.now_cost)}</div></div>
            <span class="fe-num ${n >= 0 ? "fe-up" : "fe-down"}">${n > 0 ? "+" : ""}${n.toLocaleString()}</span>
          </li>`;
        })
        .join("")}</ol>`,
    );
  }

  // ---------- Top points (this gameweek) ----------
  function renderPoints() {
    if (!st.stats) {
      put("fe-points-body", `<p class="fe-empty">Points are not available yet.</p>`);
      return;
    }
    const top = [...st.stats.entries()]
      .map(([id, e]) => ({ p: st.byId.get(id), pts: Number(e.pts) || 0, minutes: Number(e.minutes) || 0 }))
      .filter((x) => x.p && x.minutes > 0)
      .sort((a, b) => b.pts - a.pts)
      .slice(0, 8);
    put(
      "fe-points-body",
      `<ol class="fe-rows">${top
        .map(
          (x) => `<li class="fe-row">
            <div><div class="fe-name">${esc(x.p.web_name)}</div><div class="fe-sub">${esc(short(x.p.team))} · ${x.minutes} min</div></div>
            <span class="fe-num">${x.pts}</span>
          </li>`,
        )
        .join("")}</ol>`,
    );
  }

  async function loadStats(gw) {
    try {
      const data = await api(`/gwstats/${gw}`);
      return new Map((data.elements ?? []).map((e) => [e.id, e]));
    } catch {
      return null;
    }
  }

  function renderAll() {
    renderDeadline();
    card("fixtures", async () => renderFixtures());
    card("transfers", async () => renderTransfers());
    card("points", async () => renderPoints());
    card("team", renderTeam);
    card("rivals", renderRivals);
  }

  async function refreshLive() {
    st.stats = await loadStats(st.gw);
    card("points", async () => renderPoints());
    card("team", renderTeam);
  }

  function wire() {
    $("fe-menu-btn")?.addEventListener("click", () => {
      document.querySelector(".mn-burger")?.click();
    });
  }

  readyP.then(async (snap) => {
    if (!snap) {
      put("fe-note", "Could not load data. Try again shortly.");
      return;
    }
    st.snap = snap;
    st.byId = new Map(snap.players.map((p) => [p.id, p]));
    st.teamById = new Map(snap.teams.map((t) => [t.id, t]));
    const current = snap.events.find((e) => e.current) ?? snap.events.find((e) => e.next);
    st.gw = current?.id ?? 1;
    st.nextGw = st.gw;
    st.session = readSession();

    setNavCurrent();
    wire();
    st.stats = await loadStats(st.gw);
    renderAll();

    setInterval(tickCountdown, 1000);
    setInterval(refreshLive, REFRESH_MS);
  });
})();
