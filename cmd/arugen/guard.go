package main

// Guard untuk endpoint Go-only yang TIDAK punya padanan di server.js.
// Endpoint tersebut tidak melewati middleware auth milik server.js (Bearer +
// CSRF + RBAC), jadi tanpa guard ini /api/metrics (telemetri host) dan
// /api/docker/list (daftar container) terbuka tanpa autentikasi begitu binary
// Go dipakai sebagai front server. Guard ini fail-closed: bila token belum
// dikonfigurasi, endpoint menolak (503), bukan membuka akses.

import (
	"crypto/subtle"
	"net/http"
)

const apiTokenEnv = "ARUGEN_API_TOKEN"

func (s *server) requireAPIToken(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		expected := s.apiToken
		if expected == "" {
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{
				"error": "Endpoint dinonaktifkan: " + apiTokenEnv + " belum dikonfigurasi.",
			})
			return
		}
		h := r.Header.Get("Authorization")
		const prefix = "Bearer "
		if len(h) <= len(prefix) || h[:len(prefix)] != prefix {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "Akses ditolak: tidak ada token."})
			return
		}
		got := h[len(prefix):]
		// Bandingkan constant-time agar token tidak bisa ditebak per karakter.
		if subtle.ConstantTimeCompare([]byte(got), []byte(expected)) != 1 {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "Akses ditolak: token tidak valid."})
			return
		}
		next(w, r)
	}
}
