// Package config memuat konfigurasi ARUGEN OS dari /etc/arugen/arugen.env
// (atau file lain via ARUGEN_ENV_FILE), dengan default aman.
package config

import (
	"bufio"
	"os"
	"strconv"
	"strings"
)

type Config struct {
	Addr       string // alamat listen, default :3000
	DataDir    string // default /DATA
	StateDir   string // default /var/lib/arugen
	EtcDir     string // default /etc/arugen
	BackendURL string // server.js lama yang diproksikan, default http://127.0.0.1:3001
	EnvFile    string
	APIToken   string // token Bearer untuk endpoint Go-only (metrics, docker list)
}

// parseEnv membaca KEY=VALUE sederhana (komentar #, kutip opsional).
func parseEnv(path string) map[string]string {
	out := map[string]string{}
	f, err := os.Open(path)
	if err != nil {
		return out
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		k, v, ok := strings.Cut(line, "=")
		if !ok {
			continue
		}
		k = strings.TrimSpace(k)
		v = strings.TrimSpace(v)
		v = strings.Trim(v, `"'`)
		out[k] = v
	}
	return out
}

func first(vals ...string) string {
	for _, v := range vals {
		if v != "" {
			return v
		}
	}
	return ""
}

func envInt(key string, def int) int {
	if v, err := strconv.Atoi(os.Getenv(key)); err == nil {
		return v
	}
	return def
}

// Load menggabungkan env file lalu environment proses (proses menang).
func Load() Config {
	envFile := first(os.Getenv("ARUGEN_ENV_FILE"), "/etc/arugen/arugen.env")
	fileVals := parseEnv(envFile)
	get := func(k string) string { return first(os.Getenv(k), fileVals[k]) }

	port := get("PORT")
	if port == "" {
		port = "3000"
	}
	backendPort := get("ARUGEN_BACKEND_PORT")
	if backendPort == "" {
		backendPort = "3001"
	}
	return Config{
		Addr:       first(get("ARUGEN_LISTEN"), ":"+port),
		DataDir:    first(get("ARUGEN_DATA_DIR"), "/DATA"),
		StateDir:   first(get("ARUGEN_STATE_DIR"), "/var/lib/arugen"),
		EtcDir:     first(get("ARUGEN_ETC_DIR"), "/etc/arugen"),
		BackendURL: first(get("ARUGEN_BACKEND_URL"), "http://127.0.0.1:"+backendPort),
		EnvFile:    envFile,
		APIToken:   get("ARUGEN_API_TOKEN"),
	}
}

var _ = envInt // disediakan untuk konfigurasi numerik berikutnya
