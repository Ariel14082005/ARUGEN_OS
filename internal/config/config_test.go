// Test config Go: parsing env file dan prioritas environment.
package config

import (
	"os"
	"path/filepath"
	"testing"
)

func TestLoadFromEnvFile(t *testing.T) {
	dir := t.TempDir()
	env := filepath.Join(dir, "arugen.env")
	if err := os.WriteFile(env, []byte("# komentar\nPORT=8080\nARUGEN_DATA_DIR=\"/srv/data\"\nARUGEN_BACKEND_URL=http://127.0.0.1:4000\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("ARUGEN_ENV_FILE", env)
	t.Setenv("PORT", "") // kosong = kalah oleh file
	cfg := Load()
	if cfg.Addr != ":8080" {
		t.Errorf("Addr = %q, want :8080", cfg.Addr)
	}
	if cfg.DataDir != "/srv/data" {
		t.Errorf("DataDir = %q (kutip harus dibuang)", cfg.DataDir)
	}
	if cfg.BackendURL != "http://127.0.0.1:4000" {
		t.Errorf("BackendURL = %q", cfg.BackendURL)
	}
}

func TestEnvironmentWinsOverFile(t *testing.T) {
	dir := t.TempDir()
	env := filepath.Join(dir, "arugen.env")
	os.WriteFile(env, []byte("PORT=8080\n"), 0o600)
	t.Setenv("ARUGEN_ENV_FILE", env)
	t.Setenv("PORT", "9090")
	if got := Load().Addr; got != ":9090" {
		t.Errorf("Addr = %q, want :9090 (env menang)", got)
	}
}

func TestDefaultsWithoutFile(t *testing.T) {
	t.Setenv("ARUGEN_ENV_FILE", filepath.Join(t.TempDir(), "absent.env"))
	for _, k := range []string{"PORT", "ARUGEN_DATA_DIR", "ARUGEN_BACKEND_URL", "ARUGEN_LISTEN"} {
		t.Setenv(k, "")
	}
	cfg := Load()
	if cfg.DataDir != "/DATA" || cfg.Addr != ":3000" || cfg.BackendURL != "http://127.0.0.1:3001" {
		t.Errorf("default salah: %+v", cfg)
	}
}
