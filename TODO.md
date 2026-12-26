# HomeOS: what is left to do

Paused on 26 December 2026.

## Where things stand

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
