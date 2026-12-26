# HomeOS stage 2: everything else in CasaOS

**Goal:** nothing opens the original interface any more, so HomeOS can take its place.
**Design:** `docs/superpowers/specs/2026-12-26-homeos-design.md` (stage 2 and the feature checklist)
**Order:** App Store first, because it is what the owner reached for first.

## Ground rules
- No CasaOS service is modified. The original interface stays available until every checklist item passes.
- Until its HomeOS version exists, anything that opens the original interface says so.
- Each part starts with failing tests, runs against real CasaOS in the test machine, and ends with a local commit.
- Choosing which devices to install on waits for stage 3.

## Parts
1. **App Store.** Featured apps, categories, maker filter, search, details, screenshots, memory needed, and whether it runs on this device. Install with tips first and progress on the button; open when installed. Extra store sources: add, remove, link to more.
   Tests: search and filters; an app that cannot run here says why; a used port offers another one instead of failing; progress and errors show in the store; a source that fails says so; the store not answering offers a retry.
2. **App settings and custom install.** One form for both: image, title, icon, web address, network, ports, folders, variables, devices, commands, memory, CPU share, restart, privileges, capabilities, container name. Import from Compose and Docker command, export, port check, and tips editing.
   Tests: opening and saving without changes leaves the Compose file the same in meaning, including parts the form does not show; apps with several services keep them all.
3. **Terminal & Logs.** Terminal and logs for the server, and for each app.
4. **Files.** Browse, upload with pause, download, copy, move, delete, viewers, sharing, network and cloud storage, FilesDrop. Split into its own plan when reached: it is as large as the rest together.
   Tests: names with spaces, quotes and other alphabets; an interrupted upload resumes; overwrite asks first.
5. **Storage.** List, create, format, remove, merge and drive health, keeping every warning and typed confirmation. Tested only on spare virtual disks.
6. **First run, import of older containers, and the takeover.** HomeOS moves from `/next/` to `/`, after the whole checklist passes.

## Problems to test on purpose
- The store list is several megabytes: it opens quickly the second time and searching does not stutter.
- Store text and pictures come from strangers: nothing in them can run or leave the page unasked.
- The person closes the store while something installs: progress continues on the home screen.
- Two apps want the same port.
- The app's name or description is missing in the chosen language.
