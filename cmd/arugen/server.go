package main

// Server Go fase 1: route yang sudah diporting (security header, static,
// health) + reverse proxy ke server.js untuk endpoint yang belum dipindah.

import (
	"encoding/json"
	"io/fs"
	"log"
	"net/http"
	"net/http/httputil"
	"net/url"
	"strings"

	"github.com/Ariel14082005/ARUGEN_OS/internal/config"
	"github.com/Ariel14082005/ARUGEN_OS/internal/web"
)

type server struct {
	cfg      config.Config
	proxy    *httputil.ReverseProxy
	backend  *url.URL
	apiToken string
}

func newServer(cfg config.Config) (*server, error) {
	u, err := url.Parse(cfg.BackendURL)
	if err != nil {
		return nil, err
	}
	p := httputil.NewSingleHostReverseProxy(u)
	// Jangan bocorkan header internal backend ke klien.
	p.ModifyResponse = func(r *http.Response) error {
		r.Header.Del("X-Powered-By")
		return nil
	}
	return &server{cfg: cfg, proxy: p, backend: u, apiToken: cfg.APIToken}, nil
}

func (s *server) routes() http.Handler {
	mux := http.NewServeMux()

	// Health milik Go (tidak diteruskan) agar load balancer cepat tahu status.
	mux.HandleFunc("/api/health", s.handleHealth)

	// Fase 2 Strangler Fig: endpoint yang sudah diporting penuh di Go.
	mux.HandleFunc("/api/metrics", s.requireAPIToken(s.handleMetrics))
	mux.HandleFunc("/api/docker/list", s.requireAPIToken(s.handleDockerList))

	// Static frontend dari //go:embed public/* (diporting penuh di Go).
	pub, err := fs.Sub(web.Files, "public")
	if err != nil {
		log.Fatalf("arugen: embed public: %v", err)
	}
	mux.Handle("/", http.FileServer(http.FS(pub)))

	// API yang belum diporting → reverse proxy ke server.js lama.
	mux.Handle("/api/", s.proxy)

	return s.securityHeaders(s.logRequests(mux))
}

func (s *server) securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'")
		next.ServeHTTP(w, r)
	})
}

func (s *server) logRequests(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Tidak pernah mencatat query string (bisa berisi token).
		log.Printf("%s %s", r.Method, r.URL.Path)
		next.ServeHTTP(w, r)
	})
}

func (s *server) handleHealth(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{"status": "ok", "impl": "go"})
}

// isAPIPath menandai request yang perlu diteruskan ke backend Node.
func (s *server) isAPIPath(p string) bool {
	return strings.HasPrefix(p, "/api/")
}
