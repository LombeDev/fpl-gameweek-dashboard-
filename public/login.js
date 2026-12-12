/* login.js: team ID sign-in, with the Existing user and New here tabs. Contract is unchanged:
   POST /api/auth/login { entryId } returns { token, entryId, name }, stored in localStorage as fpl.session.
   Page key: auth. Loads without the site navigation. Signed-in users go straight to the feed. */
(() => {
  if (document.body.dataset.page !== "auth") return;
  const $ = (id) => document.getElementById(id);
  const SESSION = "fpl.session";

  const expiry = (token) => {
    try {
      return JSON.parse(atob(token.split(".")[0].replace(/-/g, "+").replace(/_/g, "/"))).exp;
    } catch {
      return 0;
    }
  };

  function savedSession() {
    try {
      const s = JSON.parse(localStorage.getItem(SESSION));
      return s && Date.now() / 1000 < expiry(s.token) ? s : null;
    } catch {
      return null;
    }
  }

  const setMsg = (text) => {
    $("msg").textContent = text;
  };

  if (savedSession()) {
    location.replace("/feed");
    return;
  }

  function showTab(name) {
    const existing = name === "existing";
    $("tab-existing").setAttribute("aria-selected", String(existing));
    $("tab-new").setAttribute("aria-selected", String(!existing));
    $("panel-existing").hidden = !existing;
    $("panel-new").hidden = existing;
  }

  $("tab-existing").addEventListener("click", () => showTab("existing"));
  $("tab-new").addEventListener("click", () => showTab("new"));

  $("login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    setMsg("");

    const entryId = $("team-id").value.trim();
    if (!/^\d{1,9}$/.test(entryId)) {
      setMsg("Enter your numeric FPL team ID.");
      return;
    }

    const btn = $("submit");
    btn.disabled = true;
    btn.textContent = "Checking…";

    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entryId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Could not sign in (${res.status}).`);

      localStorage.setItem(SESSION, JSON.stringify({ token: data.token, entryId: data.entryId, name: data.name }));
      location.assign("/feed");
    } catch (err) {
      setMsg(err.message);
      btn.disabled = false;
      btn.textContent = "Sign in";
    }
  });
})();
