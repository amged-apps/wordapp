# كلمة واحدة — static installable bundle (PWA)

Drop this whole folder on any static host that serves HTTPS (GitHub Pages, Cloudflare Pages, Netlify). No build step, no keys, no server code.

Files:
- index.html — the app shell (Arabic RTL)
- app.css, app.js — UI
- engine.js, words.js — lookup engine and the bundled common-word fallback
- manifest.webmanifest — name, short name, theme #73a89a, background #ffffff, standalone, start_url ./index.html, scope ./
- sw.js — caches the app shell on first load so it opens and works offline; dictionary and translation calls always go to the network
- icons/icon-192.png, icons/icon-512.png, icons/icon-maskable-512.png

Host it (GitHub Pages, free):
1. Create a public repo, e.g. word-app.
2. Upload every file and the icons folder to the repo root.
3. Settings → Pages → Source: Deploy from a branch → main / (root) → Save.
4. Open https://<account>.github.io/word-app/ in Chrome on the phone.
5. Chrome menu → "Install app" (or "Add to Home screen"). It opens full screen with no browser bar and works offline.

Notes:
- Live lookups need a connection (Wiktionary, dictionaryapi.dev, Google translate free endpoint, MyMemory). Offline, the shell opens and the bundled common words still answer; anything else says it could not reach the dictionary instead of inventing a meaning.
- Service workers need HTTPS (localhost is exempt).
- Bump CACHE in sw.js when you change the shell files.
