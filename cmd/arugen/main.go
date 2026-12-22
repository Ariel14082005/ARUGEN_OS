package main

// Entry point ARUGEN OS Go (Strangler Fig).
// Frontend public/ ditanam di binary; API yang belum diporting diteruskan ke
// server.js lama lewat reverse proxy sehingga 0% fitur hilang.

import (
	"flag"
	"log"
	"net/http"
	"time"

	"github.com/Ariel14082005/ARUGEN_OS/internal/config"
)

func main() {
	listen := flag.String("listen", "", "alamat listen (override config)")
	backend := flag.String("backend", "", "URL server.js lama (override config)")
	flag.Parse()

	cfg := config.Load()
	if *listen != "" {
		cfg.Addr = *listen
	}
	if *backend != "" {
		cfg.BackendURL = *backend
	}

	srv, err := newServer(cfg)
	if err != nil {
		log.Fatalf("arugen: %v", err)
	}

	httpSrv := &http.Server{
		Addr:              cfg.Addr,
		Handler:           srv.routes(),
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       60 * time.Second,
		WriteTimeout:      120 * time.Second,
		IdleTimeout:       120 * time.Second,
	}
	log.Printf("arugen(go): listen %s, backend %s", cfg.Addr, cfg.BackendURL)
	if err := httpSrv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
		log.Fatalf("arugen: serve: %v", err)
	}
}
