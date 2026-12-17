# Protected video (DRM)

Trim plays Widevine-protected video (Netflix, Disney+, Prime Video, Spotify, BluTV/Max, Exxen…)
because it is built on [castLabs' Electron for Content Security](https://github.com/castlabs/electron-releases)
(`+wvcus` builds) instead of stock Electron. On first use Chromium's component updater downloads
Google's Widevine module into the profile (`WidevineCdm`, a few MB). Settings → Privacy →
"Protected video (DRM)" turns it off.

Streaming services also require a **VMP signature** on the executable (`Trim.exe.sig`), made by
castLabs' free EVS service. On Windows it has to be made **after** Authenticode signing and before
the installer is built.

## Signing a build

```sh
python -m pip install castlabs-evs
python -m castlabs_evs.account reauth -A <account> -P <password>   # once
npx electron-builder --win --dir --publish never                     # dist/win-unpacked
python -m castlabs_evs.vmp sign-pkg dist/win-unpacked
python -m castlabs_evs.vmp verify-pkg dist/win-unpacked
npx electron-builder --win nsis --prepackaged dist/win-unpacked --publish never
node scripts/finalize-release.js dist
```

The release workflow does the same when the repository has the secrets `EVS_ACCOUNT_NAME` and
`EVS_PASSWD`. Signatures are valid for about 3.5 years; each release gets a new one anyway.

## Electron version

castLabs publishes `+wvcus` builds a little after Electron's own releases, so Trim can lag a few
patch versions behind (45.5.0 instead of 45.7.0 when this was set up). `package.json` points
`electron` at the castLabs tag and `build.electronDist` at `node_modules/electron/dist`, so
electron-builder packages that binary instead of downloading stock Electron.
