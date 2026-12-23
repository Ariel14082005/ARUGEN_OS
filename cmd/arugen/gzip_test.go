package main

// Test gzipHandler: memastikan negosiasi gzip benar-benar bekerja pada
// aset statis teks, dan tidak merusak request yang tidak mendukung gzip,
// file biner, atau partial content (Range).

import (
	"compress/gzip"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestGzipHandler(t *testing.T) {
	const payload = "body { color: red } .x{display:inline-flex}"

	cases := []struct {
		name       string
		path       string
		acceptEnc  string
		rangeHdr   string
		wantGzip   bool
		wantStatus int
	}{
		{"js dengan gzip", "/app.js", "gzip, deflate", "", true, http.StatusOK},
		{"css dengan gzip", "/style.css", "gzip", "", true, http.StatusOK},
		{"tanpa accept-encoding", "/app.js", "", "", false, http.StatusOK},
		{"accept-encoding lain", "/app.js", "br", "", false, http.StatusOK},
		{"gambar tidak dikompres", "/logo.png", "gzip", "", false, http.StatusOK},
		{"range tidak dikompres", "/app.js", "gzip", "bytes=0-9", false, http.StatusOK},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			next := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.Header().Set("Content-Type", "text/css; charset=utf-8")
				w.Header().Set("Content-Length", "40")
				_, _ = io.WriteString(w, payload)
			})

			s := &server{}
			h := s.gzipHandler(next)

			req := httptest.NewRequest(http.MethodGet, tc.path, nil)
			if tc.acceptEnc != "" {
				req.Header.Set("Accept-Encoding", tc.acceptEnc)
			}
			if tc.rangeHdr != "" {
				req.Header.Set("Range", tc.rangeHdr)
			}
			rec := httptest.NewRecorder()

			h.ServeHTTP(rec, req)

			if rec.Code != tc.wantStatus {
				t.Fatalf("status = %d, mau %d", rec.Code, tc.wantStatus)
			}

			ce := rec.Header().Get("Content-Encoding")
			if tc.wantGzip {
				if ce != "gzip" {
					t.Fatalf("Content-Encoding = %q, mau gzip", ce)
				}
				if rec.Header().Get("Content-Length") != "" {
					t.Fatalf("Content-Length masih ada (%q) padahal body di-gzip", rec.Header().Get("Content-Length"))
				}
				if !strings.Contains(rec.Header().Get("Vary"), "Accept-Encoding") {
					t.Fatalf("Vary tidak memuat Accept-Encoding: %q", rec.Header().Get("Vary"))
				}
				zr, err := gzip.NewReader(rec.Body)
				if err != nil {
					t.Fatalf("body bukan gzip valid: %v", err)
				}
				plain, err := io.ReadAll(zr)
				if err != nil {
					t.Fatalf("gagal baca body gzip: %v", err)
				}
				if string(plain) != payload {
					t.Fatalf("isi setelah dekompresi = %q, mau %q", string(plain), payload)
				}
			} else {
				if ce != "" {
					t.Fatalf("Content-Encoding = %q, mau kosong", ce)
				}
				if got := rec.Body.String(); got != payload {
					t.Fatalf("body = %q, mau %q", got, payload)
				}
			}
		})
	}
}

func TestIsGzippablePath(t *testing.T) {
	yes := []string{"/a.js", "/b.css", "/c.html", "/d.json", "/e.svg", "/f.txt", "/g.webmanifest", "/h.js.map"}
	no := []string{"/logo.png", "/photo.jpg", "/font.woff2", "/arch.zip", "/api/data", "/"}
	for _, p := range yes {
		if !isGzippablePath(p) {
			t.Errorf("isGzippablePath(%q) = false, mau true", p)
		}
	}
	for _, p := range no {
		if isGzippablePath(p) {
			t.Errorf("isGzippablePath(%q) = true, mau false", p)
		}
	}
}
