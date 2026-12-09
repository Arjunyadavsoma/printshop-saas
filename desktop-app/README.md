# Printelyx Print Companion (Windows)

The Windows desktop client for **Printelyx** print shops. Links a shop PC to
the shop's cloud queue and prints incoming jobs automatically — controlled
from either the **web dashboard** or this app.

- **Self-contained single-file .exe** — no .NET runtime install needed. This
  is the fix for the old companion's #1 failure: "the exe won't open."
- **Token-based device linking** — paste one token from the web dashboard,
  stored DPAPI-encrypted on this PC only.
- **Crash-proof daemon** — offline server, bad downloads, printer jams: the
  app survives all of them, keeps jobs queued server-side, and recovers.
- **Remote control** — pause/resume, test print and restart from the web
  dashboard's device page, exactly like the reference agent.

---

## Getting the exe (recommended)

1. Push any change under `desktop-app/` to `main` (or ask the maintainer to).
2. GitHub → **Actions** → **Build Desktop App** → latest green run →
   **Artifacts** → download `Printelyx-Companion-Windows.zip`.
3. Unzip anywhere (keep the `sumatra/` folder next to the exe!) and run
   `PrintelyxCompanion.exe`.

For a shareable release, tag a commit (`git tag v1.0.0 && git push --tags`):
the workflow publishes a **GitHub Release** with the zip attached.

> **Windows SmartScreen** may warn on first run because the exe is unsigned.
> Click **More info → Run anyway**. Some antivirus products are slow to trust
> self-contained single-file exes; if a false positive blocks it, whitelist
> `PrintelyxCompanion.exe`.

## Pairing flow

1. Run the app. First launch shows **Link this PC to your shop**.
2. In the web dashboard (shopkeeper login) open **Printer Setup → Add
   printer**, copy the device token it shows.
3. Paste it into the app and press **Link**. The token is validated against
   the live API before it is stored.

Deep links `printelyx://pair?token=…` are registered per-user and prefill the
token field automatically.

## What it does while running

| Loop | Cadence | Purpose |
|---|---|---|
| Heartbeat | 15s | Device presence on the dashboard + rich diagnostics (`connectionState`, `updateState`) |
| Job poll | 3s | Pull `queued` jobs, atomically claim (`status=printing`), download, SHA-256 verify, print, report |
| Command poll | 10s | Remote controls from the web: `test_print`, `pause`, `resume`, `refresh_printers`, `restart_agent` |

Job semantics (identical to the reference Bun agent in
`mini-services/print-agent`):

- **Claim is atomic** — first agent to report `status:"printing"` wins;
  `skipped:true` means another agent took it, and this one backs off.
- **v1.2 task awareness** — when `taskDownloadUrl` is present the app prints
  the planner-imposed PDF (duplex/n-up already baked in) with the planner's
  settings, otherwise the original file with the order's settings.
- **Integrity** — every download is SHA-256-verified against the server hash
  before it can reach a printer.
- **Crash safety** — claimed-but-unreported jobs persist to
  `pendingReport.json` and re-report once on next start.

## Printing

PDFs are printed by a bundled **SumatraPDF** portable binary
(`sumatra/SumatraPDF.exe`) invoked as:

```
SumatraPDF.exe -print-to "<printer>" -print-settings "<copies>x,color|monochrome,duplex,paper=A4" -silent -exit-when-done "<file>"
```

This is the same battle-tested kiosk approach used across the print industry:
the Windows spooler handles trays, duplexers and scaling. If `sumatra/` is
missing the app shows a red banner with the fix instead of failing silently.

## Build it yourself

Requirements: .NET 10 SDK (Windows, or any OS — cross-build works).

```bash
cd desktop-app
dotnet build -c Release                    # compile check (any OS)
dotnet publish src/Printelyx.Companion -c Release -r win-x64 --self-contained true \
  /p:PublishSingleFile=true /p:IncludeNativeLibrariesForSelfExtract=true \
  /p:EnableCompressionInSingleFile=true -o publish
# then place SumatraPDF.exe under publish/sumatra/
```

CI does exactly this on every push under `desktop-app/**`
(`.github/workflows/build-desktop.yml`), plus a fast Linux compile-check job
on pull requests.

## App data

| Path (under `%APPDATA%\Printelyx`) | Contents |
|---|---|
| `config.json` | API base URL, printer, device name, preferences |
| `token.bin` | Device token, DPAPI-encrypted (CurrentUser) |
| `history.json` | Last 500 job results (re-print supported) |
| `logs/companion-YYYYMMDD.log` | Rolling logs, 7 days kept |
| `pendingReport.json` | Crash-safe outbox for status reports |

## Troubleshooting

- **"SumatraPDF is missing"** — re-download the zip and unzip it completely;
  keep `sumatra/` next to the exe.
- **"That token didn't work"** — tokens are shown once when generated on the
  dashboard; generate a fresh one in Printer Setup.
- **Test print works, real jobs don't** — check History for the per-job error
  (usually a checksum mismatch or the printer being offline).
- **Nothing arrives** — the dashboard's device page shows presence; if the
  device shows offline, the app is closed or the network is blocked.
- **Logs** — Settings → Open logs folder.

## Roadmap

- Socket.IO push (instant dispatch) on top of the 3s poll — REST polling is
  the primary transport today, exactly like the reference agent.
- In-app auto-update from GitHub Releases.
- Code signing certificate to silence SmartScreen.

## Architecture

Single WPF project, MVVM via `CommunityToolkit.Mvvm`, zero other runtime
dependencies:

```
src/Printelyx.Companion/
├── Models/        API DTOs (PendingJob, PendingCommand, AgentInfo…) + AppConfig/HistoryEntry
├── Services/      ApiClient (typed HTTP), JobOrchestrator (daemon loops),
│                  PrinterService (SumatraPDF), TokenStore (DPAPI),
│                  ConfigStore, HistoryStore, DeepLink, AutoStart,
│                  SingleInstance, TestPdf, Log
├── ViewModels/    Pairing / Main / Dashboard / Jobs / History / Settings
└── Views/         XAML: PairingWindow, MainWindow (sidebar) + 4 pages
```
