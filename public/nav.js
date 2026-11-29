(function () {
  const NAV_ITEMS = [
    { label: "Pick Team", href: "index.html", page: "pick" },
    { label: "Points", href: "index.html#points", page: "points" },
    { label: "Transfers", href: "player-compare.html", page: "transfers" },
    { label: "Leagues", href: "index.html#leagues", page: "leagues" },
    { label: "Help", href: "index.html#help", page: "help" },
    { label: "The Scout", href: "predicted-goals.html", page: "scout" },
    { label: "Price Changes", href: "prices.html", page: "prices" },
    { label: "Status", href: "penalty-takers.html", page: "status" },
    { label: "Fixtures", href: "fdr.html", page: "fixtures" },
    { label: "Injuries", href: "penalty-takers.html?filter=flagged", page: "injuries" }
  ];

  function resolveActivePage() {
    const file = (window.location.pathname.split("/").pop() || "index.html").toLowerCase();
    const params = new URLSearchParams(window.location.search);

    if (file === "prices.html") return "prices";
    if (file === "fdr.html") return "fixtures";
    if (file === "player-compare.html") return "transfers";
    if (file === "predicted-goals.html") return "scout";
    if (file === "penalty-takers.html") {
      return params.get("filter") === "flagged" ? "injuries" : "status";
    }
    return "points";
  }

  function setDrawerOpen(forceOpen = null) {
    const drawer = document.getElementById("fpl-mobile-drawer");
    const btn = document.getElementById("fpl-hamburger-btn");
    const openSvg = document.getElementById("fpl-ham-open");
    const closeSvg = document.getElementById("fpl-ham-close");
    if (!drawer || !btn) return;

    const isOpen = !drawer.classList.contains("hidden");
    const nextOpen = typeof forceOpen === "boolean" ? forceOpen : !isOpen;

    drawer.classList.toggle("hidden", !nextOpen);
    btn.setAttribute("aria-expanded", String(nextOpen));
    if (openSvg) openSvg.classList.toggle("hidden", nextOpen);
    if (closeSvg) closeSvg.classList.toggle("hidden", !nextOpen);
  }

  function renderSharedNav() {
    const mount = document.getElementById("shared-fpl-nav");
    if (!mount) return;

    const activePage = resolveActivePage();

    const desktopHtml = NAV_ITEMS.map((item) => {
      const activeCls = item.page === activePage ? " active" : "";
      const currentAttr = item.page === activePage ? ' aria-current="page"' : "";
      return `<a href="${item.href}" class="fpl-nav-tab${activeCls}"${currentAttr}>${item.label}</a>`;
    }).join("");

    const mobileHtml = NAV_ITEMS.map((item) => {
      const activeCls = item.page === activePage ? " active" : "";
      const currentAttr = item.page === activePage ? ' aria-current="page"' : "";
      return `<a href="${item.href}" class="fpl-mobile-link${activeCls}"${currentAttr}><span>${item.label}</span><span class="opacity-60 text-xs">&rsaquo;</span></a>`;
    }).join("");

    mount.innerHTML = `
      <div class="fpl-topnav-wrap">
        <div class="fpl-topnav-inner">
          <nav class="fpl-desktop-nav" aria-label="Primary desktop navigation">
            ${desktopHtml}
          </nav>

          <div class="fpl-mobile-bar">
            <a href="index.html" class="fpl-mobile-brand">FPL GAMEWEEK</a>
            <button
              id="fpl-hamburger-btn"
              type="button"
              class="fpl-hamburger-btn"
              aria-label="Toggle navigation menu"
              aria-expanded="false"
              aria-controls="fpl-mobile-drawer"
            >
              <svg id="fpl-ham-open" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                <line x1="3" y1="6" x2="21" y2="6" />
                <line x1="3" y1="12" x2="21" y2="12" />
                <line x1="3" y1="18" x2="21" y2="18" />
              </svg>
              <svg id="fpl-ham-close" class="hidden" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </div>
        </div>

        <nav id="fpl-mobile-drawer" class="fpl-mobile-drawer hidden" aria-label="Mobile navigation">
          ${mobileHtml}
        </nav>
      </div>
    `;

    document.getElementById("fpl-hamburger-btn")?.addEventListener("click", (e) => {
      e.stopPropagation();
      setDrawerOpen();
    });

    document.querySelectorAll("#fpl-mobile-drawer a").forEach((a) => {
      a.addEventListener("click", () => setDrawerOpen(false));
    });
  }

  document.addEventListener("click", (e) => {
    const drawer = document.getElementById("fpl-mobile-drawer");
    const btn = document.getElementById("fpl-hamburger-btn");
    if (drawer && !drawer.classList.contains("hidden") && !drawer.contains(e.target) && (!btn || !btn.contains(e.target))) {
      setDrawerOpen(false);
    }
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", renderSharedNav);
  } else {
    renderSharedNav();
  }
})();
