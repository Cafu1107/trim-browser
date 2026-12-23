# Code signing policy

> **Status:** Trim's Windows installer is not signed yet. Trim has applied to the
> [SignPath Foundation](https://signpath.org) open source program. Once the application is
> approved, this page will say: *Free code signing provided by [SignPath.io](https://about.signpath.io),
> certificate by [SignPath Foundation](https://signpath.org).*

## What gets signed

Only files built from this repository's source code by its GitHub Actions workflow
([`.github/workflows/release.yml`](../.github/workflows/release.yml)):

- `Trim.exe`, the browser itself
- `Trim-Setup-<version>.exe`, the installer

Nothing built on a personal computer is signed, and no third-party binaries are signed with
this certificate. Electron and Chromium files that come from upstream keep their own signatures.

## Team

| Role | Members |
|---|---|
| Committers and reviewers | [cankaragoz11](https://github.com/cankaragoz11) |
| Approvers | [cankaragoz11](https://github.com/cankaragoz11) |

Every signing request is approved by hand. Two-factor authentication is required on the GitHub and SignPath accounts of everyone above.

## Privacy

Trim does not collect or send any data about you or how you use it. It has no account, no
telemetry and no server of its own. It connects to other computers only to do what a browser
does, plus these:

- **Updates:** it checks this repository's GitHub releases for a new version (can be turned off
  in Settings).
- **Filter and safety lists:** the ad and tracker filter lists (uBlock Origin, EasyList and
  others), the cookie notice lists and the harmful sites list are downloaded from their
  publishers, about once a day.
- **Only when you turn them on or ask:** search suggestions (sent to the search engine you
  chose), page translation (Google Translate), secure DNS (the DNS provider you chose), the
  leaked password check (Have I Been Pwned; only the first 5 characters of each password's
  SHA-1 hash leave the computer) and the Chrome Web Store for extensions.
- **Sync** (off until you set it up) writes an encrypted file into a folder you choose. Trim
  never sends it anywhere; carrying the file is the folder's job (for example OneDrive).

## Setting it up (for the maintainer)

1. Apply at <https://signpath.org/apply> with this repository.
2. In SignPath, create the project `trim-browser` with the signing policy `release-signing` and
   two artifact configurations:

   `app` (the packaged app folder, zipped by GitHub):

   ```xml
   <?xml version="1.0" encoding="utf-8"?>
   <artifact-configuration xmlns="http://signpath.io/artifact-configuration/v1">
     <zip-file>
       <pe-file path="Trim.exe">
         <authenticode-sign />
       </pe-file>
     </zip-file>
   </artifact-configuration>
   ```

   `installer`:

   ```xml
   <?xml version="1.0" encoding="utf-8"?>
   <artifact-configuration xmlns="http://signpath.io/artifact-configuration/v1">
     <zip-file>
       <pe-file path="Trim-Setup-*.exe">
         <authenticode-sign />
       </pe-file>
     </zip-file>
   </artifact-configuration>
   ```

3. Link the GitHub repository as a trusted build system in SignPath.
4. In this repository (Settings → Secrets and variables → Actions) add the variable
   `SIGNPATH_ORGANIZATION_ID` and the secret `SIGNPATH_API_TOKEN`.
5. Push a `v*` tag: the workflow builds, signs both files, checks the signatures, rebuilds
   `latest.yml` for the signed installer and puts everything on a draft release.

A signed installer shows a named publisher instead of "Unknown publisher". Windows SmartScreen
may still warn about a new file for a while, until enough people have downloaded it.
