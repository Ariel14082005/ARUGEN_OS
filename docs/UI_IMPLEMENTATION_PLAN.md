# UI_IMPLEMENTATION_PLAN

Urutan per modul (selaras docs/PHASE_TRACKER_1000.md):

1. **M3 (selesai)** Design tokens + theme engine + anti-flash + reduced-motion.
2. **M4** Sidebar/nav redesign, komponen reusable (Button, Card, Table, Modal,
   Toast, Badge, Skeleton, Empty/Error state), splash/login/about dengan logo
   resmi Modul 2.
3. **M5** Dashboard hierarki info + status Live/Stale/Unavailable + health alerts.
4. **M6** File Manager, Storage, Backup/Updates.
5. **M7** Docker/Apps, App Store, browser ringan, App Store pendamping.
6. **M8** Network & VLAN dengan LOGO 2; Terminal; audit responsif 6 viewport.

Prinsip: tanpa dependency frontend baru (vanilla JS/CSS), bundle tetap kecil
untuk mode headless STB (< 500 MB RAM), satu file CSS terpusat, sumber
kebenaran tunggal untuk token.
