# HomeOS

**A calm home screen for your home server.** Install and run your apps, watch over the machine and its drives, manage your files, and look after several servers from one page, on a computer or a phone.

HomeOS runs as a single Docker container on a Raspberry Pi or any 64-bit Linux computer. It has its own engine and its own sign-in, and needs no other server software besides Docker.

![The HomeOS home screen with the clock, weather, live numbers and apps](docs/screenshots/home.png)

## What it does

- **Apps:** every Docker app on the server appears with its icon. Open, start, stop and restart it, read its logs or use its terminal.
- **App Store:** install, update, change and remove apps from a public catalogue, or paste your own Compose file.
- **Monitoring:** charts for processor, memory, temperature, storage and network, from the last hour to the last 30 days, and the use of each app.
- **Drives:** speed, activity, response time, space and temperature of each drive, and its own health report (SMART) every hour.
- **Alerts:** on the home screen, and on your phone through [ntfy](https://ntfy.sh) if you like. HomeOS warns when something runs hot or full, a drive is wearing out, or another device goes offline.
- **Files:** browse, upload, download, copy, move, rename, preview and edit.
- **Drive tools:** connect, disconnect and erase drives. Connected drives come back after a restart.
- **Several devices:** pair other computers that run HomeOS with a one-time code and switch between them. The link is encrypted.
- **Your own look:** wallpapers, app order, icons, links, weather and many languages.

## Screenshots

| Monitoring | Drive health |
|---|---|
| ![Charts for processor, memory, temperature, storage and network](docs/screenshots/monitoring.png) | ![A hard drive with its health, space, speed and response time](docs/screenshots/drives.png) |
| **Files** | **Weather** |
| ![The file manager](docs/screenshots/files.png) | ![The six-day forecast](docs/screenshots/weather.png) |

<p align="center"><img src="docs/screenshots/phone.png" alt="HomeOS on a phone" width="280"></p>

The pictures show a demo with made-up data.

## Install

You need 64-bit Linux with [Docker](https://docs.docker.com/engine/install/) and its Compose plugin.

```sh
git clone -b standalone-app https://github.com/fationhyso/HomeOS.git
cd HomeOS
docker compose up -d --build
docker logs homeos
```

The last command shows a **setup code**. Open `http://<your server>:8180`, enter the code, and choose a username and password.

- **Update:** `git pull && docker compose up -d --build`
- **Stop and remove:** `docker compose down`. Your apps keep running, and your HomeOS settings are kept. Add `-v` to delete the settings too, including the setup files of apps installed from the App Store.
- **Other ports:** set `HOMEOS_PORT` (the page, normally 8180) and `LINK_PORT` (paired devices, normally 8181) in a file called `.env` next to `compose.yaml`.

## Keep it safe

HomeOS manages Docker and can reach the whole disk, so whoever signs in has the powers of an administrator.

- It only answers home networks and Tailscale. Do not open its ports to the internet.
- The page uses plain HTTP. For access from outside, use a VPN such as Tailscale.
- System folders are view-only in Files, and the drive the server runs from can never be erased.
- Deleted files are gone at once. There is no bin, so keep backups.

## What leaves your network

- The app catalogue and app icons are downloaded from their public sources.
- The weather comes from [Open-Meteo](https://open-meteo.com/). It gets your place search and the position rounded to about 10 km, and nothing before you use it.
- Alerts are sent only to an address you enter.

## Good to know

- Apps you started yourself, outside HomeOS, can be opened, started and stopped, but not changed or removed.
- SD cards do not report their health. Some USB cases hide the health report of the drive inside.
- Uploading whole folders is not possible yet.

## For developers

| Folder | What it is |
|---|---|
| `homeos-ui/` | The page: React, TypeScript and Vite |
| `homeos-engine/` | The engine: Node 24 and TypeScript, with SQLite for the history |

```sh
cd homeos-ui
./run npm ci                       # once
./run npx vitest run               # rules
PARTS=3 ./e2e.sh chromium phone    # the page in a real browser, against a fake engine

cd ../homeos-engine                # needs Node 24
npm ci && npm test
```

[TODO.md](TODO.md) lists what is left and the rules the engine keeps.

## Thanks

HomeOS uses translations and icons from [CasaOS](https://github.com/IceWhaleTech/CasaOS), by IceWhale and its community (Apache 2.0), and reads its public app catalogue. App icons come from [Dashboard Icons](https://github.com/homarr-labs/dashboard-icons). Drive monitoring was inspired by [Beszel](https://github.com/henrygd/beszel).
