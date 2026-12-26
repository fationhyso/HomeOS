# HomeOS: what is left to do

Paused on 26 December 2026.

## Where things stand

- **Stage 1, home screen:** done, reviewed and tested.
- **Stage 2, part 1, App Store:** done and tested, including real installs on the test machine.
- **Stage 2, part 2, app settings and Custom Install:** half finished. The code is committed as work in progress. **It does not build yet** and has never been opened in a browser.
- Everything so far is on `main`.

## 1. Finish app settings and Custom Install (next)

The new code is in `homeos-ui/src/settings/`. Its 9 rule tests pass (70 in total).

- [ ] Fix the one type error: `composerize` has no type file. Add a small `.d.ts` declaring it. The build stops until this is done.
- [ ] Run the new browser tests, `homeos-ui/e2e/settings.spec.ts`. They have never been run, so expect some fixes.
- [ ] Rerun all browser tests in Chrome, Firefox, Safari's engine and phone size. The store, windows and app menu were changed too.
- [ ] Look at the form on a computer and a phone.
- [ ] Try it on real CasaOS: change a setting, a custom install, a taken port, an import, an export and editing tips.
- [ ] On real CasaOS, check that a password containing `$` survives both a new install and a later save. CasaOS changes `pa$1` to `pa$$1` when settings are saved. HomeOS has a fix, tested only against the fake engine.
- [ ] Check that joining an app to an existing Docker network works on real CasaOS.
- [ ] Update the test machine with `test-vm/deploy.sh`. It still runs the version before this form.

## 2. Rest of stage 2

- [ ] **Terminal & Logs:** for the server and for each app.
- [ ] **Files:** the biggest piece, and it needs its own plan. Browse, upload with pause, download, copy, move, delete, viewers, sharing, network and cloud storage, FilesDrop.
- [ ] **Storage:** list, create, format, remove, merge and drive health. Test only on spare virtual disks.
- [ ] **First-run setup.**
- [ ] **Importing older containers** that CasaOS did not install.
- [ ] **CasaOS's app loading page**, used for new and stopped apps, needs a HomeOS version.
- [ ] **Takeover:** move HomeOS from `/next/` to `/` once every item in the design's checklist passes. Built-in wallpaper addresses contain `/next/` and must be handled.
- [ ] Independent review of stage 2.

Files, Terminal, Storage Manager and importing older containers open in the original CasaOS until then.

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
- **Tests:** in `homeos-ui/`, `./run npx vitest run` for the rules and `./e2e.sh chromium` for the browser.
- **Design:** `docs/superpowers/specs/2026-12-26-homeos-design.md`
- **Stage 2 plan:** `docs/superpowers/plans/2026-12-26-stage-2-everything-else.md`
