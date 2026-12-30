# clouDStremio for Samsung Tizen TV (6.5+ / 2022+)

A lightweight, 10-foot **Tizen TV Web App (`.wgt`)** edition of **clouDStremio**, designed specifically for Samsung Tizen OS **6.5+ (2022–2026)** TVs with hardware-accelerated **Samsung AVPlay** playback.

## Features
- **Stremio Account Sync**: Sign in via **QR code (`link.stremio.com`)** or email/password to sync your addons and library — or use **Guest Mode** with Cinemeta and custom HTTP addons.
- **Cinema Hero & Shelves**: Auto-updating backdrop, logo, IMDb rating, year, runtime, Continue Watching, Library, and every enabled addon catalog.
- **Discover, Search & Library**: Browse Movies/Series by catalog and genre, search across addons, paste direct `http(s)` stream URLs, and manage your watchlist.
- **Smart Sources Drawer**: Addon filter tabs, quality/HDR/Dolby Vision/Atmos/size/seeders badges, automatic ranking favoring direct playable HTTP/HLS streams, and automatic fallback if a stream fails.
- **Hardware AVPlay Player**: Full 4K/HDR/MKV/MP4/HLS playback with embedded audio/subtitle tracks, external SRT/VTT subtitle overlay (custom size & color), playback speed (`0.5x–2x`), aspect modes (`Fit`/`Fill`/`Zoom`), resume playback, next-episode countdown, and Samsung remote media keys.
- **Custom HTTP Addons**: Add any Stremio HTTP addon URL (`https://` or `stremio://`), including **Ayzaanflix**, Comet, MediaFusion, or Torrentio+Debrid.
- **Accent Themes & TV Info**: 5 accent color palettes, 12/24-hour clock, spoiler blur toggle, and TV model/Tizen/firmware readout via `webapis.productinfo`.

> **Note about CloudStream (`.cs3`) & P2P torrents on Tizen OS**  
> Samsung Tizen Web Apps cannot run Android `.cs3` DEX plugins or native libtorrent daemons directly inside the browser sandbox. Use a **Stremio HTTP addon** (such as `Ayzaanflix`) or a **debrid-backed addon** for direct playable HTTP/HLS streams on Tizen TV.

## Build & Verify Locally
Requires Node.js 18+ and `zip`:

```bash
cd tizen
node tests/smoke.mjs
node scripts/build-wgt.mjs
```

Output: `tizen/dist/clouDStremio-Tizen-1.2.6.wgt`

## Sideloading to Samsung Tizen TV (6.5+)

### 1. Enable Developer Mode on your Samsung TV
1. Open **Apps** on the TV.
2. Press **`1 2 3 4 5`** on the remote.
3. Toggle **Developer Mode** to **ON**.
4. Enter your computer's local IP address (Host PC IP) and reboot the TV.

### 2. Sign & Install the `.wgt`
Samsung Tizen 6.5+ requires a distributor certificate tied to your TV's DUID:

- **Option A — Tizen Studio CLI / Device Manager**
  ```bash
  # Connect to your TV
  sdb connect <TV_IP>:26101

  # Sign with your Samsung author + distributor certificate profile
  tizen package -t wgt -s <YOUR_PROFILE> -o dist -- dist/clouDStremio-Tizen-1.2.6.wgt

  # Install on the TV
  tizen install -n dist/clouDStremio-Tizen-1.2.6.wgt -t <TV_DEVICE_NAME>
  ```
- **Option B — Apps2TV / TizenBrew Device Manager**
  Upload `clouDStremio-Tizen-1.2.6.wgt` and let the installer re-sign and push it to your TV automatically.

## Remote Shortcuts
| Key | Action |
|---|---|
| `Left` / `Right` / `Up` / `Down` | Navigate shelves, grids, buttons & seek |
| `OK` / `Enter` | Select / open / confirm |
| `Return` / `Back` | Close overlay, open sidebar, or go back |
| `Play` / `Pause` / `Play-Pause` | Toggle playback |
| `Rewind` / `Fast Forward` | Skip backward / forward (configurable) |
| `Caption` | Open Subtitle track drawer |
| `Stop` | Exit player |
| `Exit` | Close app |
