# HomeOS: what is left to do

Updated on 27 December 2026.

## Where things stand

HomeOS no longer uses CasaOS. It has its own engine (`homeos-engine/`) and runs as one container.
The owner chose this on 27 December 2026. It replaces "CasaOS services unchanged" in the original design.

- **Step 1, core:** done. Account and sign-in, live numbers, wallpapers, settings, and every Docker app with start, stop, restart, logs and terminal.
- **Added on request:** real app icons (and a picker), history charts, alerts with optional ntfy messages, and several devices paired over an encrypted link.
- **Step 2, apps:** done. App Store with extra sources, install, update, uninstall, settings and tips. Only apps HomeOS installed can be changed or removed.
- **Step 3, Files:** done. Browse, upload, download, copy, move, rename, delete, view pictures, video and music, edit text.
- **Step 3, Storage:** done. List drives, connect (remembered after a restart), disconnect, and erase as ext4 or exFAT. Tried on virtual disks only, not yet on a real one.
- **Step 4, moving over from CasaOS:** done. Settings copies the wallpaper, app order, links and running CasaOS apps. The owner had CasaOS removed from the first server on 27 December 2026.
- **Drive monitoring:** speed, activity, response time, space and temperature every minute, SMART health every hour, with alerts. Tested with made-up SMART reports only: the first server has just an SD card.
- **Weather:** next to the clock, from Open-Meteo. The place is rounded to about 10 km and nothing is asked before one is chosen.

## Known limits

- Uploading or sharing whole folders is not possible yet. Deleted files do not go to a bin.
- Apps from elsewhere (CasaOS, or your own Compose files) can be opened, started and stopped, but not changed or removed.
- The app catalogue is the public one at casaos.app, read directly. Other sources can be added.

## Rules the engine keeps

- Setup needs the code printed in the server's log, so nobody else on the network can claim a new HomeOS.
- Only home networks and Tailscale are answered. The port is published on IPv4 only, because Docker hides the sender over IPv6.
- HomeOS never lists or controls its own container.
- The server terminal's password is never part of an address or a log.
- Files may only change things under /DATA, /home, /mnt, /media and /srv, never the main folders themselves or anything holding a connected drive. The rest is view-only.
- Links inside the server's files are followed as the server would, never into HomeOS's own container.
- Never test the delete rules against the real disk. Use a Docker volume as `HOST_ROOT`.
- Erasing is only tested on virtual disks, in a container that cannot open real ones.
- Restart and shutdown are tested by the owner only.

## Useful to know

- **Start or update:** `docker compose up -d --build`, then http://<server>:8180
- **README pictures:** `homeos-ui/screenshots.mjs` takes them from the fake engine. Never use a real server for them.
- **Tests:** in `homeos-ui/`, `./run npx vitest run` and `PARTS=3 ./e2e.sh chromium phone` (4 parts overload a Pi 5). In `homeos-engine/`, `npm test` with Node 24.
- **Removed:** the tests against a real CasaOS (`e2e-real/`), which no longer apply. They remain in the git history.

---

# Before the change: notes from 26 December 2026

## Where things stood

- **Stage 1, home screen:** done, reviewed and tested.
- **Stage 2, App Store, app settings, Custom Install, and Terminal & Logs:** done, and tested on real CasaOS.
- Work since the first pause is on the branch `stage-2-settings`, not yet on `main`.

## 1. Known limits of what is done

- CasaOS writes the server terminal's password to the server's system log. The original interface has the same problem. The sign-in form says so; only a change to CasaOS can fix it.
- An app's terminal keeps the size it opened with. "Start again" uses the new size.
- Phones have no Esc, Tab or Ctrl keys for the terminal.
- Terminal & Logs is not offered for the ones under "Older apps".

## 2. Rest of stage 2

- [ ] **Files:** the biggest piece, and it needs its own plan. Browse, upload with pause, download, copy, move, delete, viewers, sharing, network and cloud storage, FilesDrop.
- [ ] **Storage:** list, create, format, remove, merge and drive health. Test only on spare virtual disks.
- [ ] **First-run setup.**
- [ ] **Importing older containers** that CasaOS did not install.
- [ ] **CasaOS's app loading page**, used for new and stopped apps, needs a HomeOS version.
- [ ] **Takeover:** move HomeOS from `/next/` to `/` once every item in the design's checklist passes. Built-in wallpaper addresses contain `/next/` and must be handled.
- [ ] Independent review of stage 2.

Files, Storage Manager and importing older containers open in the original CasaOS until then.

## 3. Stage 3: several devices

- [ ] Write the plan.
- [ ] A small service on each device for pairing and passing actions on.
- [ ] Switch between devices, and install an app on several at once.
- [ ] CasaOS signs everyone out when its user service restarts, so a paired device must sign in again by itself.
- [ ] Security review, and a test on a real Raspberry Pi.

## 4. Stage 4: monitoring with Beszel

- [ ] Write the plan.
- [ ] History charts, the container view and alerts.
- [ ] A Beszel agent already runs on this computer (port 45876). It has not been touched. Decide whether to reuse it.

## Small things left from the home screen

- [ ] Closing Settings hides the progress of a CasaOS update, and the page can reload too early.
- [ ] No dot on Settings when an update is available, and no release notes afterwards.
- [ ] The 12-hour clock has no AM/PM, and the choice is not shared with CasaOS.
- [ ] The dock can sit too close to the bottom bar on iPhones.
- [ ] Keyboard focus is not held on the restart screen.
- [ ] Very old wallpaper choices fall back to the default.
- [ ] Stricter tests: phone width, an app vanishing while dragged, and accent colours on the real wallpapers.
- [ ] Smoothness has not been measured on a real screen.

## Useful to know

- **Try it:** http://127.0.0.1:8180/next/ (`tester` / `homeos-test-1`), while the test machine runs.
- **Test machine:** start with `test-vm/start.sh`, stop with `docker stop homeos-test-vm`. It uses about 2 GB of memory.
- **Tests:** in `homeos-ui/`, `./run npx vitest run` for the rules and `./e2e.sh chromium` for the browser (four parts at once; `PARTS=2` uses less memory).
- **Tests on real CasaOS:** `RUN_IMAGE=mcr.microsoft.com/playwright:v1.66.1-noble RUN_ARGS="--ipc=host --network host" ./run npx playwright test -c playwright.real.config.ts --project=chromium settings`, then the same with `terminal`. Afterwards run `test-vm/clean.sh`.
  They need a Docker network `homeos-lan` and a server account `shelly` with password sign-in over SSH. Both exist on the current test machine.
- **Design:** `docs/superpowers/specs/2026-12-26-homeos-design.md`
- **Stage 2 plan:** `docs/superpowers/plans/2026-12-26-stage-2-everything-else.md`
