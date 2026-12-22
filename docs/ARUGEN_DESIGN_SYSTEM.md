# ARUGEN DESIGN SYSTEM — Midnight Slate

Identitas visual ARUGEN_OS: modern, tenang, teknis. Dua tema dengan token
yang sama, diganti hanya lewat `data-theme` di `<html>`.

## Token Warna (kanonik, public/style.css)

| Token | Dark (Midnight Slate) | Light (Calm Slate) | Fungsi |
|---|---|---|---|
| `--bg-primary` | #0F172A | #F1F5F9 | Latar halaman |
| `--bg-secondary` | #111C2E | #E9EFF5 | Latar sekunder / sidebar |
| `--bg-card` | #1E293B | #FFFFFF | Kartu / surface |
| `--bg-hover` | #27364B | #E2E8F0 | Hover / aktif |
| `--border-primary` | #334155 | #DCE4EC | Garis / pemisah |
| `--color-primary` | #2DD4BF | #0F766E | Aksen utama (teal) |
| `--text-primary` | #E2E8F0 | #1E293B | Teks utama |
| `--status-online` | #16A34A | #16A34A | Sukses / aktif |
| `--status-offline` | #DC2626 | #DC2626 | Gagal / mati |
| `--status-warning` | #D97706 | #D97706 | Peringatan |
| `--status-info` | #2563EB | #2563EB | Informasi |
| `--status-processing` | #0D9488 | #0D9488 | Sedang proses |
| `--status-disabled` | #64748B | #64748B | Nonaktif |
| `--accent-ai` | #8B5CF6 | #7C3AED | Khusus subsistem AI/NEUTRON (violet, selektif) |

Nama token lama (`--bg`, `--surface`, `--txt`, `--line`, ...) tetap ada sebagai
*alias* ke token baru agar CSS lama tidak perlu di-rename massal.

## Mode Tema

- `light`, `dark` — dipilih eksplisit (dikunci).
- `adaptive` — mengikuti `prefers-color-scheme`, diperbarui live.
- Default: dark (Midnight Slate). Persistensi: `localStorage['arugen-theme']`.
- Anti-flash: script inline di `<head>` menetapkan `data-theme` sebelum paint
  pertama; transisi dimatikan sampai frame pertama (`html.theme-saving`).

## Aksesibilitas

- `prefers-reduced-motion: reduce` mematikan animasi/transisi.
- Kontras target: WCAG 2.2 AA (teks utama ≥ 4.5:1).
- Fokus keyboard selalu terlihat (`--focus`).

## Logo System (PHASE 11-20)

### Asset Inventory
| Asset | Dimensions | Format | Usage |
|-------|-----------|--------|-------|
| `arugen-primary-full.webp` | 1280x711 | WEBP | Header, sidebar, login |
| `arugen-primary-symbol.webp` | 256x142 | WEBP | Navigation, compact UI |
| `arugen-network-symbol.webp` | 256x138 | WEBP | Network page hero |
| `arugen-primary-original.png` | 2736x1520 | PNG | Source/original |

### CSS Classes
```css
/* Primary logo - full width for header/sidebar */
.logo-primary { width: 100%; max-width: 200px; height: auto; object-fit: contain; }

/* Compact secondary logo - for navigation and small spaces */
.logo-secondary { width: 48px; height: 48px; object-fit: contain; }

/* Mini logo - for toolbars and compact UI */
.logo-mini { width: 32px; height: 32px; object-fit: contain; }
```

### Responsive Behavior
- **Desktop (>=900px)**: Primary logo max-width 200px, secondary 48x48
- **Tablet (640-899px)**: Primary logo max-width 150px, secondary 36x36
- **Mobile (<640px)**: Primary logo max-width 120px, secondary 28x28

### Placement Rules
1. **Sidebar**: Primary logo with text (`.logo-with-text`)
2. **Login/Welcome**: Secondary logo (`.logo-secondary`)
3. **Network Hero**: Primary logo (`.logo-primary`)
4. **Toolbar/Compact**: Mini logo (`.logo-mini`)

### Accessibility
- Focus states: 2px solid outline with 2px offset
- Alt text: "ARUGEN OS" for brand logos
- Contrast: Meets WCAG 2.2 AA requirements

### Design Principles
1. **Consistency**: Same logo style across all surfaces
2. **Hierarchy**: Primary for main branding, secondary for navigation
3. **Scalability**: Responsive sizing system
4. **Clarity**: Maintains readability at all sizes
