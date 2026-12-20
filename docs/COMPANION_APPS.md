# Aplikasi Pendamping (Companion Apps)

Modul 7 (PHASE 0331–0350). Semua opsi **opsional** dan tidak boleh menambah RAM
saat mode headless.

## Browser ringan

| Opsi | Cara pasang | Catatan |
|---|---|---|
| GNOME Web / Epiphany | App Store → `epiphany` (kontainer linuxserver) | Butuh X11/Wayland → hanya mode appliance. Manifest sudah ada di `apps/epiphany/`. |
| Midori | Paket `.deb` x64/ARM64 dari github.com/goastian/midori-desktop/releases | Bukan kontainer: dipasang di image appliance (`build/03-appliance-desktop.sh`), bukan di daemon headless. |
| Dillo | Paket distro (tanpa JavaScript) | Hanya untuk dokumentasi statis lokal; tidak dipakai untuk dashboard. |

Aturan: di mode headless tidak ada browser yang dijalankan otomatis. Browser
hanya berkontribusi RAM saat user benar-benar memakainya.

## App Store pendamping

| Opsi | Image | Catatan |
|---|---|---|
| Maison | `ghcr.io/yundera/maison:latest` | Kompatibel dengan aplikasi CasaOS. Manifest: `apps/maison/manifest.json`. |
| Homeio | homeio.app | Layanan SaaS/eksternal: didokumentasikan, tidak di-bundle. |

App Store bawaan ARUGEN (`/api/apps/catalog`, manifest `apps/<id>/manifest.json`)
tetap menjadi sumber kebenaran tunggal; Maison/Homeio hanya pelengkap.
