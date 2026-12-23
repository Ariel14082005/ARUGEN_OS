package main

// Handler API fase 2 (telemetry & docker) yang sudah diporting ke Go.
// Endpoint yang belum diporting tetap diteruskan ke server.js.

import (
	"context"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"time"

	"github.com/Ariel14082005/ARUGEN_OS/internal/docker"
	"github.com/Ariel14082005/ARUGEN_OS/internal/telemetry"
)

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

// handleMetrics membaca /proc langsung: satu sampel 200ms untuk persen CPU.
func (s *server) handleMetrics(w http.ResponseWriter, r *http.Request) {
	a, err := telemetry.ReadCPU()
	if err != nil {
		writeJSON(w, 503, map[string]string{"error": "metrik CPU tidak tersedia"})
		return
	}
	time.Sleep(200 * time.Millisecond)
	b, _ := telemetry.ReadCPU()
	m, err := telemetry.ReadMem()
	if err != nil {
		writeJSON(w, 503, map[string]string{"error": "metrik memori tidak tersedia"})
		return
	}
	writeJSON(w, 200, map[string]any{
		"impl":      "go",
		"cpu":       map[string]any{"percent": telemetry.Percent(a, b)},
		"memory":    map[string]any{"total": m.Total, "used": m.Used(), "percent": m.Percent(), "swapTotal": m.SwapTotal, "swapFree": m.SwapFree},
		"temps":     telemetry.Temps(),
		"uptime":    telemetry.Uptime(),
		"sampledAt": time.Now().UTC().Format(time.RFC3339),
	})
}

func (s *server) handleDockerList(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
	defer cancel()
	list, err := docker.List(ctx)
	if err != nil {
		// Fallback: teruskan ke Node yang punya implementasi lengkap.
		s.proxy.ServeHTTP(w, r)
		return
	}
	writeJSON(w, 200, map[string]any{"impl": "go", "containers": list})
}

// handleSystemConfig memporting /api/system/config. Nilai dibaca dari config
// Go (ARUGEN_DATA_DIR / ARUGEN_APP_DATA), sama dengan services/paths.js.
func (s *server) handleSystemConfig(w http.ResponseWriter, r *http.Request) {
	dataDir := s.cfg.DataDir
	appData := os.Getenv("ARUGEN_APP_DATA")
	if appData == "" {
		appData = filepath.Join(dataDir, "app_data")
	}
	writeJSON(w, 200, map[string]any{
		"dataDir":      dataDir,
		"appData":      appData,
		"allowedRoots": []string{dataDir},
	})
}
