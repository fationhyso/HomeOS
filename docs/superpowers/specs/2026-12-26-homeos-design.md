# HomeOS design

Date: 26 December 2026
Status: waiting for approval

Items marked **(call)** were decided while writing this document, not by the owner. Check those first.

## What we are building and why

HomeOS is a self-hosted home server system for people with more than one machine, such as a NAS at home and a Raspberry Pi at the office. It combines what CasaOS does (apps, files, storage, settings) with what Beszel does (monitoring, history, alerts), behind one new interface in the style of umbrelOS.

The owner asked for:

- a more modern, fluid interface than CasaOS, close to umbrelOS
- the same features CasaOS has today
- a way to choose a device, see its Docker containers, and install apps on several devices
- Beszel's monitoring
- wallpapers from Unsplash
- better animation than the first mockup

The visual target is `mockups/home-v2.html`.

## Goals

1. Everything the CasaOS interface can do today works in HomeOS. The checklist below is the test.
2. One sign-in controls every paired device.
3. An app can be installed on several devices in one action.
4. Each device shows live numbers, history up to 30 days, containers and alerts.
5. Motion can be interrupted and redirected at any point, and respects reduced-motion settings.

## Not included

- Monitor-only machines. Every device runs HomeOS.
- App folders, moving an app's data between devices, clustering or failover.
- Beszel features outside CPU, memory, disk, network, temperature, containers, container logs and alerts. SMART, GPU, ZFS, Proxmox, systemd and OAuth screens can follow later. **(call)**
- Several user accounts with different permissions. CasaOS works as a single-owner system and HomeOS keeps that.

## What would make this a failure

- A CasaOS feature is missing or harder to reach.
- Pairing lets someone reach a device without permission.
- One offline device slows down or blocks the others.
- The interface looks good in a mockup but stutters on an ordinary laptop or phone.

## Approaches considered

| Approach | Trade-off | Result |
|---|---|---|
| 1. Upgrade the existing interface | Features stay working, but it stays on Vue 2, which is no longer updated | Recommended, not chosen |
| 2. Write a new interface on CasaOS's engine | Cleanest result and most freedom for motion, but every screen must be rebuilt | **Chosen by the owner** |
| 3. Lightly restyle CasaOS and link to Beszel | Least work, but two logins, two designs, no shared installs | Rejected |

The risk of approach 2 is losing features. Two things control it: the checklist, and keeping the old interface available until the checklist passes.

## The parts

```
Browser
   |  one address, one sign-in
   v
HomeOS on the NAS
   |- CasaOS services          unchanged
   |- Beszel server and agent  unchanged, private to the machine
   |- HomeOS interface         new
   |- HomeOS device service    new
              |
              |  encrypted pairing link (home network or Tailscale)
              v
HomeOS on the Pi
   |- HomeOS device service, CasaOS services, Beszel agent
```

### 1. HomeOS interface (new)

- React, TypeScript and Vite, in `homeos-ui/`. **(call)** Beszel's interface is also React and MIT licensed, so chart and container-table code can be adapted with its notice kept.
- Motion uses one shared spring system, taken from the approach proven in the mockup.
- Uses the existing CasaOS server interfaces. No CasaOS service is modified.
- Reuses CasaOS's 31 translation files. New text starts in English and falls back to English elsewhere. **(call)**
- Keeps CasaOS's saved settings names (`system`, `wallpaper`, `widgets_config`, `app_order`), so existing choices carry over.
- During development it is served at `/next/` beside the old interface. It takes over `/` only once the checklist passes. **(call)**
- The old interface's usage events are not reproduced, because no HomeOS feature needs them. **(call)**

### 2. HomeOS device service (new)

A small Go program, in `homeos-devices/`, on every device. Go matches CasaOS and Beszel. **(call)** It handles pairing, passes requests to paired devices, and connects the interface to Beszel. It registers with the CasaOS gateway under `/v2/homeos`.

| Address | Purpose |
|---|---|
| `/v2/homeos/devices` | list, rename and remove devices |
| `/v2/homeos/pairing` | create or use a pairing code |
| `/v2/homeos/d/{device}/...` | pass a request or live connection to that device |
| `/v2/homeos/monitoring/...` | history, containers and alerts from Beszel |

Installing on several devices sends one normal CasaOS install per device. Each succeeds or fails independently, and the interface shows each result.

### 3. Beszel (unchanged)

- The server and agent are installed as pinned official releases and run as background services.
- The server listens only on the machine itself. The device service checks the CasaOS sign-in first, then signs in to Beszel using its trusted-header setting, limited to local connections.
- Each agent listens on a private local socket. The device service carries that connection through the pairing link, so Beszel opens no network port.
- Its own web interface is not exposed.

## Pairing and security

This is the riskiest part and gets its own review before release.

**Known hazard.** CasaOS services skip the sign-in check for requests that come from the machine itself. If the device service passed a remote request on as a local one, anyone reaching it could control the device.

**Rules**

1. Each device has its own key. Pairing stores each side's key on the other, and every later connection is checked against it.
2. The pairing code is shown on the device being added, to someone signed in there. It works once, expires after 5 minutes, and is cancelled after 5 wrong attempts.
3. The code must authenticate the key exchange, so someone on the network cannot sit in between. Use an established password-authenticated exchange, not a home-made one.
4. The receiving device rejects any unpaired request before anything reaches a CasaOS service.
5. Every passed-on request carries a valid CasaOS sign-in for the receiving device and the original source address. A test proves that a request without them is refused.
6. The receiving device keeps its own CasaOS sign-in. It is never sent to the controlling device.
7. Unpairing on either side deletes the key and closes open connections immediately.
8. Paired devices cannot be used to reach a third device.
9. Terminal, shutdown and uninstall work remotely, and their confirmation names the device.

**Direction.** The device you sign in to must be able to reach the other one. On the same network this just works. Between home and office, Tailscale is the recommended route. HomeOS never asks for a port to be opened on a router. **(call)**

**Trust.** Pairing gives the controlling device full control of the other. The pairing screen says so plainly.

## What people see

### Home

- Device switcher at the top, clock, search, widgets, apps, and a dock with Files, App Store, Devices, Account, Settings, and Terminal & Logs.
- Each device keeps its own wallpaper, app order and widgets, stored on that device.
- Switching slides between devices. Left and right arrow keys work too.
- With more devices than fit, the switcher scrolls sideways.
- The accent colour comes from the wallpaper, adjusted until text on it meets a 4.5:1 contrast ratio.
- With one device, the switcher shows only that device's name and the add button.

### Devices

- **Overview:** each device's status, CPU, memory, disk, network, temperature and alerts.
- **One device:** history for 1 hour, 12 hours, 24 hours, 1 week and 30 days, then its containers.
- **Containers:** status, CPU, memory, network, logs, terminal, start, stop and restart. This includes containers that were not installed through HomeOS. Those CasaOS cannot control are shown as view-only.
- **Alerts:** offline, CPU, memory, disk and temperature, per device, with adjustable limits. They appear in HomeOS and can also go to any notification service Beszel supports.

### App Store

- Install opens a device picker with the current device selected. **(call)** The mockup preselects both; a single default avoids accidental installs.
- Devices that cannot run the app are disabled, with the reason, using the store's own hardware information.
- Progress shows on the app's icon on each device.

### When things go wrong

| Situation | What happens |
|---|---|
| Device is offline | Its dot turns grey with "Last seen" and the time. Its page shows the last known numbers, clearly dated. Actions are disabled. Other devices are unaffected. |
| Connection drops mid-install | The install continues on the device. HomeOS checks the real result on reconnect. |
| Install works on one device only | Each result is listed separately, with Retry on the one that failed. |
| Paired device's sign-in has expired | "Sign in again on Office Pi", with steps. |
| Versions differ | Features the older device lacks are hidden, with a prompt to update it. |
| Beszel is not running | Live numbers still come from CasaOS. History says monitoring is unavailable. |

## Motion

- Springs drive position, size and scale. Anything moving can be grabbed or reversed and keeps its speed.
- Windows grow from the icon that opened them and return to it.
- Icons follow the pointer while dragged, and neighbours move aside.
- Only transform, opacity and clipping are animated on large surfaces.
- With reduced motion on, changes are immediate.
- With reduced transparency on, glass becomes solid.
- Target: 60 frames a second on a typical laptop with graphics acceleration. In a test browser without acceleration, device switching took 66 to 83 ms per frame, mostly from the full-screen wallpaper crossfade. So wallpapers are resized to the screen, and the crossfade becomes a simple cut when frames run slow.

## Wallpapers

- Ships with the seven Unsplash photos in the mockup, plus CasaOS's own. Photographers are credited in the picker.
- Photos are stored in HomeOS, so nothing is fetched from Unsplash while it runs.
- Uploading your own and using an image from Files both stay, as in CasaOS.
- Searching Unsplash inside HomeOS is not included. It needs an account key and follows separate API rules.

## Feature checklist

Drawn from the 118 files and all server calls in the current interface. Each line needs a passing test before the new interface replaces the old one.

**Getting in:** first-run welcome and account creation; sign in; sign out; automatic sign-in renewal.

**Home:** clock with 12/24-hour switch; CPU with temperature and power; memory; usage by app; storage and USB drives with eject; network graph with interface choice; choose which widgets show; search with five engines; recommended cards, Syncthing card and notices; news feed with consent; background menu.

**Apps:** open; start; stop; restart; uninstall with the option to delete data; reorder; "new" marker; tips; settings; check for updates and update; export as Compose; rebuild older apps; import containers not made by CasaOS; add, edit and delete external links; launch check page.

**App Store:** browse; categories; search; details and screenshots; compatibility; install with progress; custom install; import from Compose and Docker command; edit ports, volumes, environment, devices, commands and resources; port conflict check; extra store sources; choose install location.

**Files:** grid and list; breadcrumbs; sidebar; upload files and folders by button and drag, with pause and progress; refresh; download; new file and folder; rename; copy; cut; paste with overwrite or skip; copy path; delete; details and size; multi-select; operation progress and cancel; image, video, PDF, Word, Excel, code and Markdown viewers; FilesDrop; share a folder and manage shares; network storage; cloud storage; mounted drives; set image as wallpaper.

**Storage:** list drives and storage; create; format; remove; merge storages, with the backup warnings and typed "I AM SURE" confirmation kept; drive health.

**Settings:** search bar; search engine; language; web port; wallpaper; other Docker apps; news; recommended apps; USB automount with the Raspberry Pi warning; update with release notes; restart; shut down.

**Account:** name; password; avatar.

**Terminal & Logs:** system terminal; container terminal; container logs; CasaOS logs with download.

**About:** feedback, Discord, GitHub, share, and CasaOS and Beszel credits.

## Credits and licences

CasaOS is Apache 2.0 and Beszel is MIT. HomeOS keeps both notices and credits both in About. It uses its own name and logo. CasaOS community links stay, labelled as CasaOS, until HomeOS has its own. **(call)**

## Order of work

Each stage ends with something to try. Each gets its own plan.

1. **Home.** New project, sign-in, home screen, dock, widgets, wallpapers, motion, app controls, settings and account.
2. **Everything else in CasaOS.** App Store, custom installs, Files, Storage, Terminal & Logs, first run. Ends when the checklist passes and the new interface takes over.
3. **Devices.** Device service, pairing, switching, remote control, installing on several. Ends with the security review.
4. **Monitoring.** Beszel, history, container view and alerts.

## Testing

- All work is tested in isolated virtual machines, never against the owner's running system. Two are used for device work. CasaOS changes disks and system services, so containers alone are not a fair test.
- Raspberry Pi builds are also tried on a real Pi before stage 3 is called finished.
- Checklist items get automated browser tests. The device service gets tests for every pairing and security rule.
- Each stage is checked by keyboard, at phone size, with reduced motion, and in Firefox, Chrome and Safari.

## To confirm early

- How long CasaOS sign-ins can be renewed after a device has been offline (start of stage 3).
  Found in stage 1: CasaOS creates a new signing key whenever its user service starts, so a restart ends every sign-in at once. The receiving device's own service must be able to sign in again by itself after a restart, or pairing would break at every reboot.
- That terminals, uploads and live updates all pass through the pairing link (start of stage 3).
- That Beszel's released versions behave as its current source does (start of stage 4).

## Left to the builder

Component structure, styling approach, state handling, test tools, exact spring values, internal data formats, and packaging, within the rules above.
