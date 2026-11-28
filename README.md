# FPL Gameweek Dashboard

Live FPL mini-league dashboard on Cloudflare Pages: plain HTML/CSS/JS in `public/`, plus one Pages Function that proxies the FPL API.

```
public/                       static site (index.html, styles.css, app.js) - edit directly, no build step
functions/api/[[route]].js    Pages Function for /api/*: allow-listed, cached proxy to fantasy.premierleague.com
wrangler.toml                 Pages config (output dir: public)
```

## Run locally
```
npm install
npm run dev        # http://localhost:8788
```

## Deploy
Connect the repo to Cloudflare Pages with **no build command** and output directory `public`
(or run `npm run deploy`). Functions in `functions/` are picked up automatically.

## Why a function?
The FPL API sends no CORS headers, so browsers can't call it directly. `public/app.js` calls `/api/...` on the same
origin and the function forwards a read-only allow-list of endpoints with short edge caching.
