package main

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func okHandler() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusOK) }
}

// Endpoint Go-only (metrics, docker list) tidak melewati middleware auth
// server.js, jadi guard harus fail-closed.
func TestRequireAPIToken(t *testing.T) {
	cases := []struct {
		name   string
		token  string
		header string
		want   int
	}{
		{"token belum dikonfigurasi -> 503", "", "Bearer x", http.StatusServiceUnavailable},
		{"tanpa header -> 401", "secret", "", http.StatusUnauthorized},
		{"skema salah -> 401", "secret", "Basic secret", http.StatusUnauthorized},
		{"token salah -> 401", "secret", "Bearer wrong", http.StatusUnauthorized},
		{"prefix token benar tapi beda -> 401", "secret", "Bearer secre", http.StatusUnauthorized},
		{"token benar -> 200", "secret", "Bearer secret", http.StatusOK},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			s := &server{apiToken: c.token}
			req := httptest.NewRequest(http.MethodGet, "/api/metrics", nil)
			if c.header != "" {
				req.Header.Set("Authorization", c.header)
			}
			rec := httptest.NewRecorder()
			s.requireAPIToken(okHandler())(rec, req)
			if rec.Code != c.want {
				t.Fatalf("status = %d, ingin %d", rec.Code, c.want)
			}
		})
	}
}
