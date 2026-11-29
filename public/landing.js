/* Kopala FPL Gameweek: landing validation + feature showcase.
   Load AFTER app.js. It calls your existing handleTeamIdSubmit() / handleTeamNameSubmit()
   only once the input has passed validation. */
(function () {
  'use strict';

  // Edit this list: one entry per screenshot. Put images in assets/screens/.
  var FEATURES = [
    { title: 'Live league standings', text: 'Points, rank movement and bonus update as matches play out.', img: 'assets/screens/standings.png' },
    { title: 'Squad and pitch view', text: 'Switch between a compact list and a full pitch for any manager.', img: 'assets/screens/squad.png' },
    { title: 'Opponent comparison', text: 'Click any rival to see shared players, differentials and captaincy.', img: 'assets/screens/compare.png' },
    { title: 'Live feed and matches', text: 'Every goal, assist and bonus point, with the exact impact on your score.', img: 'assets/screens/feed.png' }
  ];
  var STORE_KEY = 'kopala_last_team_id';
  var $ = function (s) { return document.querySelector(s); };

  var idForm = $('#lp-id-form'), nameForm = $('#lp-name-form');
  var idInput = $('#team-id-input'), nameInput = $('#team-name-input');
  var idErr = $('#team-id-error'), nameErr = $('#team-name-error');
  var goBtn = $('#login-go-btn'), serverErr = $('#login-error-msg');
  var remember = $('#lp-remember');
  if (!idForm || !idInput) return;

  /* ---------- validation ---------- */
  function parseId(raw) {
    var v = String(raw || '').trim();
    var m = v.match(/entry\/(\d+)/i);            // accepts a pasted FPL link
    return (m ? m[1] : v).replace(/[\s,]/g, '');
  }
  function checkId(raw) {
    var s = parseId(raw);
    if (!s) return { msg: 'Enter your Team ID to continue.' };
    if (!/^\d+$/.test(s)) return { msg: 'Team ID uses numbers only, for example 123456.' };
    if (s.length > 8) return { msg: 'That is too long. Team IDs have 8 digits at most.' };
    if (s.charAt(0) === '0') return { msg: 'A Team ID cannot start with 0.' };
    return { ok: true, value: s };
  }
  function checkName(raw) {
    var s = String(raw || '').replace(/\s+/g, ' ').trim();
    if (!s) return { msg: 'Enter your team name to search.' };
    if (/^\d+$/.test(s)) return { msg: 'That looks like a Team ID. Use the Team ID tab.' };
    if (s.length < 3) return { msg: 'Use at least 3 characters.' };
    if (s.length > 50) return { msg: 'Team names are 50 characters at most.' };
    return { ok: true, value: s };
  }

  function show(input, errEl, res) {
    var wrap = input.parentNode;
    errEl.textContent = res.ok ? '' : res.msg;
    input.setAttribute('aria-invalid', res.ok ? 'false' : 'true');
    wrap.classList.toggle('is-valid', !!res.ok);
  }
  function clear(input, errEl) {
    errEl.textContent = '';
    input.removeAttribute('aria-invalid');
    input.parentNode.classList.remove('is-valid');
  }
  function bind(input, errEl, check) {
    var touched = false;
    input.addEventListener('blur', function () { if (input.value) { touched = true; show(input, errEl, check(input.value)); } });
    input.addEventListener('input', function () {
      hideServerError();
      if (input === idInput && /entry\/\d+/i.test(input.value)) input.value = parseId(input.value);
      if (touched) show(input, errEl, check(input.value)); else if (!input.value) clear(input, errEl);
    });
    return function () { touched = true; };
  }
  var touchId = bind(idInput, idErr, checkId);
  var touchName = bind(nameInput, nameErr, checkName);

  function hideServerError() { if (serverErr) { serverErr.classList.add('hidden'); } }
  function fail(input) {
    input.focus();
    var c = input.closest('.lp-row'); c.classList.remove('shake'); void c.offsetWidth; c.classList.add('shake');
  }

  /* ---------- submit (calls your existing handlers after validation) ---------- */
  idForm.addEventListener('submit', function (e) {
    e.preventDefault();
    if (goBtn.disabled) return;
    hideServerError(); touchId();
    var r = checkId(idInput.value);
    show(idInput, idErr, r);
    if (!r.ok) return fail(idInput);
    idInput.value = r.value;
    try { remember.checked ? localStorage.setItem(STORE_KEY, r.value) : localStorage.removeItem(STORE_KEY); } catch (_) {}
    if (typeof handleTeamIdSubmit === 'function') handleTeamIdSubmit();
  });
  nameForm.addEventListener('submit', function (e) {
    e.preventDefault();
    hideServerError(); touchName();
    var r = checkName(nameInput.value);
    show(nameInput, nameErr, r);
    if (!r.ok) return fail(nameInput);
    nameInput.value = r.value;
    if (typeof handleTeamNameSubmit === 'function') handleTeamNameSubmit();
  });

  /* app.js may overwrite the button label while loading; keep our markup and let CSS show the spinner */
  var labelHTML = '<span class="lp-btn-label">Load team</span>';
  new MutationObserver(function (_, obs) {
    if (!goBtn.querySelector('.lp-btn-label')) { obs.disconnect(); goBtn.innerHTML = labelHTML; obs.observe(goBtn, { childList: true }); }
  }).observe(goBtn, { childList: true });

  /* ---------- tabs: Team ID / Team name ---------- */
  function setMode(mode) {
    var isId = mode === 'id';
    $('#lp-tab-id').setAttribute('aria-selected', isId);
    $('#lp-tab-name').setAttribute('aria-selected', !isId);
    idForm.hidden = !isId; nameForm.hidden = isId;
    hideServerError();
    (isId ? idInput : nameInput).focus();
  }
  $('#lp-tab-id').addEventListener('click', function () { setMode('id'); });
  $('#lp-tab-name').addEventListener('click', function () { setMode('name'); });

  function focusForm(e) { if (e) e.preventDefault(); setMode('id'); idInput.scrollIntoView({ block: 'center' }); }
  $('#lp-logo').addEventListener('click', focusForm);
  $('#lp-nav-cta').addEventListener('click', focusForm);

  try { var saved = localStorage.getItem(STORE_KEY); if (saved && !idInput.value) idInput.value = saved; } catch (_) {}

  /* ---------- feature showcase ---------- */
  var tabsEl = $('#lp-tabs'), wrap = $('#lp-shot-wrap'), box = $('#lp-lightbox');
  function pick(i) {
    var f = FEATURES[i];
    [].forEach.call(tabsEl.children, function (b, n) { b.setAttribute('aria-selected', n === i); b.tabIndex = n === i ? 0 : -1; });
    wrap.innerHTML = '';
    var img = new Image();
    img.className = 'lp-shot'; img.alt = f.title + ' screenshot'; img.loading = 'lazy';
    img.onload = function () { wrap.innerHTML = ''; wrap.appendChild(img); };
    img.onerror = function () { wrap.innerHTML = '<div class="lp-empty"><p>Screenshot coming soon.<br>Add <code>' + f.img + '</code></p></div>'; };
    img.onclick = function () { box.querySelector('img').src = img.src; box.showModal(); };
    img.src = f.img;
  }
  FEATURES.forEach(function (f, i) {
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'lp-tab'; b.setAttribute('role', 'tab');
    b.innerHTML = '<b></b><span></span>';
    b.firstChild.textContent = f.title; b.lastChild.textContent = f.text;
    b.addEventListener('click', function () { pick(i); });
    b.addEventListener('keydown', function (e) {
      var d = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
      if (d) { e.preventDefault(); var n = (i + d + FEATURES.length) % FEATURES.length; pick(n); tabsEl.children[n].focus(); }
    });
    tabsEl.appendChild(b);
  });
  box.addEventListener('click', function () { box.close(); });
  pick(0);
})();
