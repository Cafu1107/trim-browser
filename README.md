<p align="center">
  <img src="assets/icon.png" width="96" alt="Trim icon">
</p>

<h1 align="center">Trim</h1>

<p align="center">
  A lean desktop browser that adapts to your machine.<br>
  Ads blocked out of the box, idle tabs put to sleep, and an interface you can shape the way you like.
</p>

<p align="center">
  <a href="https://github.com/Cafu1107/trim-browser/releases/latest/download/Trim-Setup-0.2.1.exe"><img src="https://img.shields.io/badge/Download_for_Windows-Trim_0.2.1-8f9bff?style=for-the-badge&logo=windows&logoColor=white" alt="Download Trim for Windows"></a>
  <br>
  <a href="https://cafu1107.github.io/trim-browser/">Website</a> · <a href="https://github.com/Cafu1107/trim-browser/releases/tag/v0.2.1">Release notes</a>
</p>

<p align="center">
  <a href="https://github.com/Cafu1107/trim-browser/releases/latest"><img src="https://img.shields.io/github/v/release/Cafu1107/trim-browser" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--3.0-blue" alt="License: GPL-3.0"></a>
  <img src="https://img.shields.io/badge/Electron-45-47848f?logo=electron&logoColor=white" alt="Electron 45">
  <img src="https://img.shields.io/badge/platform-Windows-0078d4?logo=windows&logoColor=white" alt="Platform: Windows">
  <img src="https://img.shields.io/badge/languages-EN%20%C2%B7%20TR%20%C2%B7%20DE%20%C2%B7%20ES-8f9bff" alt="Languages: English, Turkish, German, Spanish">
</p>

<p align="center">
  <img src="docs/screenshots/hero.png" alt="Trim in Advanced mode: vertical tabs in two colored groups, and Wikipedia and MDN side by side in split view">
</p>

## Setup

The installer asks nothing: one click installs Trim for your Windows account (no administrator rights) and opens it. Trim greets you with a welcome screen (language, install folder), then walks through six short screens, and each choice applies as you make it:

1. **Mode**: Optimize or Advanced (below), suggested from your RAM and CPU.
2. **Search engine**: Google, DuckDuckGo, Bing, Brave Search, Startpage, Ecosia, Qwant or Yandex. Settings also takes your own (any https address with `%s`).
3. **Looks**: theme, accent color, tabs on top or on the side, density, dark sites.
4. **Protection**: Off, Balanced (ads and trackers blocked, HTTPS-only) or Strict (also clears history and cookies on quit).
5. **On start**: where you left off, a new tab, or a page of your choice. Bookmarks can be imported from Chrome, Edge or Brave here.
6. **Default browser**: one button registers Trim and opens Windows' Default apps page to confirm it.

"Skip setup" keeps what you picked so far. Settings → About → "Run setup again" brings it back.

### Two modes

A mode is only a set of starting settings: every one of them can be changed on its own later.

| | **Optimize** | **Advanced** |
|---|---|---|
| Idle tabs sleep after | 10 min | 45 min |
| Tabs | on top | vertical sidebar |
| Command palette (Ctrl+K) | off | on |
| Floating page (rounded, framed content) | off | on |
| Animations | reduced | full |
| New tab page | simple | clock, ambient light, stats |

Ad and tracker blocking is on in both.

## Features

| | |
|---|---|
| ⚡ **Light on resources** | Idle tabs are unloaded to free memory; restored sessions open asleep. A task manager (Shift+Esc) shows the memory and CPU of every process. |
| 🛡️ **Private by default** | Ad and tracker blocking with the EasyList, EasyPrivacy and uBlock Origin lists, switchable per site. Tracking tags (`utm_`, `fbclid`, …) taken off links, and Global Privacy Control sent. HTTPS-only mode with a warning page. Optional clearing of history, cache and cookies on exit. Private windows. |
| 🔒 **Site panel** | Click the lock in the address bar: the connection, the site's camera, microphone, location and notification permissions, and a button that deletes its cookies and stored data. |
| 🗂️ **Tabs your way** | Vertical or horizontal tabs, pinned tabs, named and colored tab groups, split view with a draggable divider, command palette, reopen closed tabs. |
| 📖 **Reading** | Reader mode (F9) with font, size, width and light, dark or paper themes. Picture-in-picture for videos. |
| 🌙 **Dark sites** | With a dark theme, pages that have no dark mode of their own are darkened, so a white search page no longer flashes at night. Off per site from the right-click menu. |
| 🎨 **Looks** | System, Night, Day, Ocean, Forest, Ember and Sand themes, accent colors, compact density, new tab backgrounds (including your own image). |
| 🔖 **History and bookmarks** | Searchable history, bookmarks bar and folders, import from Chrome, Edge and Brave. |
| 🌍 **Languages** | English, Türkçe, Deutsch, Español. |
| 🔄 **Updates** | New versions download from GitHub Releases in the background and install on the next restart. Can be turned off in Settings. |

## Screenshots

| | |
|---|---|
| <img src="docs/screenshots/onboarding.png" alt="First run screen with the Optimize and Advanced mode cards"> | <img src="docs/screenshots/adblock.png" alt="Shield popover showing 17 ads and trackers blocked on a dictionary site"> |
| First run: pick a mode | Blocking stats and a per-site switch |
| <img src="docs/screenshots/reader.png" alt="Reader mode showing a Wikipedia article about hot air balloons"> | <img src="docs/screenshots/newtab.png" alt="New tab page in the Ocean theme with the aurora background"> |
| Reader mode | New tab, Ocean theme |

<p align="center">
  <img src="docs/screenshots/settings.png" width="70%" alt="Settings page in the Day theme with mode, performance and theme sections">
</p>

## Getting started

1. Download [Trim-Setup-0.2.1.exe](https://github.com/Cafu1107/trim-browser/releases/latest/download/Trim-Setup-0.2.1.exe) (Windows 10/11, 64-bit).
2. Run it. If Windows shows "Windows protected your PC", click **More info → Run anyway** (see the FAQ). It installs in a few seconds and opens Trim.
3. Answer the setup screens, or press Enter on each one to take the suggested choice.

Your profile (settings, history, bookmarks, session) is stored in `%APPDATA%\Trim`. Uninstalling keeps it.

<details>
<summary><b>Keyboard shortcuts</b></summary>

| Keys | Action |
|---|---|
| Ctrl+T / Ctrl+Shift+T | New tab / reopen closed tab |
| Ctrl+N / Ctrl+Shift+N | New window / new private window |
| Ctrl+W / Ctrl+Shift+W | Close tab / close window |
| Ctrl+Tab, Ctrl+1…9 | Switch tabs |
| Ctrl+L, Alt+D, F6 | Address bar |
| Ctrl+K | Command palette |
| Ctrl+F | Find in page |
| Ctrl+D | Bookmark this page |
| Ctrl+Shift+B | Bookmarks bar |
| Ctrl+H / Ctrl+Shift+O | History / bookmarks |
| Ctrl+J | Downloads |
| F9, Ctrl+Alt+R | Reader mode |
| Shift+Esc | Task manager |
| Ctrl+, | Settings |
| Ctrl+Shift+, | Switch between vertical and horizontal tabs |
| Ctrl+Shift+Del | Clear browsing data |
| Ctrl + / − / 0 | Zoom |
| F11 / F12 | Full screen / developer tools |

</details>

## FAQ

**Why does Windows warn "Windows protected your PC"?**
The installer is not code-signed yet (a certificate costs money), so SmartScreen does not know it. Click **More info → Run anyway**. The source is all here, and each release is built from the tagged commit.

**Does Netflix, Disney+ or Spotify work?**
Not yet. They need Widevine DRM, which plain Electron does not include.

**Can I install Chrome extensions?**
No. Ad blocking is built in instead.

**Is it lighter than Chrome?**
Trim uses Chromium too, so a page costs about the same. The savings come from sleeping tabs, sessions that restore asleep and blocked ads. Settings shows how much memory Trim uses and how many tabs are asleep.

**Does it work on macOS or Linux?**
Electron runs there, but Trim is built and tested on Windows only.

<details>
<summary><b>For developers</b></summary>

Run from source with [Node.js](https://nodejs.org) 20 or newer:

```
git clone https://github.com/Cafu1107/trim-browser.git
cd trim-browser
npm install
npm start
npm test                     # translation check + 24 end-to-end scenarios
npm run test:one -- split    # a single scenario
npm run dist                 # installer in dist/
```

The scenarios in `test/scenarios/` drive the real app against a throwaway profile and save window screenshots to `test/shots/`. The ad blocking test downloads the filter lists once and caches them.

- Separate profile for development: `TRIM_PROFILE=C:\path\to\profile npm start`
- New UI text goes into all four files in `src/i18n/`; `npm test` fails on a missing key.
- App icon: edit `assets/icon.svg`, then `npx electron scripts/make-icon.js`.
- README screenshots (needs internet): `TRIM_SHOTS=docs/screenshots node test/run.js readme`

```
src/main/     app core, windows, tabs, ad blocking, permissions, settings
src/ui/       browser interface (tabs, address bar, menus, onboarding)
src/pages/    trim:// pages: new tab, settings, history, bookmarks, reader, task manager
src/preload/  bridges between pages and the app
src/i18n/     en, tr, de, es
```

</details>

## Contributing

Bug reports and ideas are welcome in [Issues](https://github.com/Cafu1107/trim-browser/issues). For pull requests, run `npm test` first.

## License

[GPL-3.0](LICENSE)

---

### Türkçe

Bilgisayarına göre ayarlanan hafif bir masaüstü tarayıcı. İlk açılışta RAM ve işlemciye bakıp **Optimize** (boşta kalan sekmeleri 10 dakikada uyutur, sade arayüz) ya da **Gelişmiş** (dikey sekmeler, komut paleti, yüzen sayfa) modunu önerir; her ayar sonradan tek tek değiştirilebilir.

Reklam ve izleyici engelleme, linklerden izleme eklerini temizleme, adres çubuğunda site paneli (izinler, site verilerini silme), yalnızca HTTPS modu, sabitlenmiş sekmeler, sekme grupları, bölünmüş ekran, okuma modu, sitelere otomatik koyu mod, otomatik güncelleme, görev yöneticisi, temalar, Chrome/Edge/Brave'den yer imi aktarma ve gizli pencere içerir. Arayüz Türkçe, İngilizce, Almanca ve İspanyolca. [Kurulum dosyasını indir](https://github.com/Cafu1107/trim-browser/releases/latest/download/Trim-Setup-0.2.1.exe) (Windows 10/11, 64 bit). İmzasız olduğu için Windows "Bilgisayarınız korundu" uyarısı verirse **Ek bilgi → Yine de çalıştır**'a tıkla.
