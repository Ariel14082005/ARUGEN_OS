# UI_UX_AUDIT — v5.8.x

Temuan pada dashboard sebelum redesign Midnight Slate:

1. **Token duplikat & tidak kanonik.** Warna didefinisikan langsung sebagai
   `--bg/--surface/--txt` tanpa skala semantik. → Diperbaiki: token kanonik
   (`--bg-primary`, `--bg-card`, `--status-*`), nama lama menjadi alias.
2. **Tema hanya 2 mode.** Tidak ada mode adaptive; `prefers-color-scheme`
   diabaikan sepenuhnya. → Diperbaiki: mode adaptive + listener perubahan.
3. **Flash tema saat reload.** `data-theme` baru diset setelah JS utama load.
   → Diperbaiki: inline script anti-flash di `<head>`.
4. **Tidak menghormati reduced-motion.** Transisi 150ms selalu aktif.
   → Diperbaiki: media query `prefers-reduced-motion`.
5. **Ikon merek generik.** Logo dashboard masih SVG generik. → Modul 2 sudah
   menyediakan logo resmi (assets/branding) untuk dipakai Modul 4.
6. **Status warna tidak konsisten** antar halaman (badge off/on beda nilai).
   → Token `--status-*` menjadi satu sumber.
