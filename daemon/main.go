package main

// Entry point helper daemon arugen-sys.
// Protokol: JSON-RPC 2.0 per baris di atas Unix socket (lihat docs/DAEMON_PROTOCOL.md).
// Ringkas & tanpa dependency eksternal agar binary statis < 10 MB.

import (
	"log"
	"os"
	"os/signal"
	"syscall"
)

func main() {
	sock := os.Getenv("ARUGEN_SOCK")
	if sock == "" {
		sock = "/run/arugen-sys.sock"
	}

	srv, err := newServer(sock)
	if err != nil {
		log.Fatalf("arugen-sys: gagal start: %v", err)
	}
	defer srv.close()

	sig := make(chan os.Signal, 1)
	signal.Notify(sig, syscall.SIGINT, syscall.SIGTERM)

	go func() {
		<-sig
		srv.close()
		os.Exit(0)
	}()

	log.Printf("arugen-sys: listening on %s", sock)
	if err := srv.serve(); err != nil {
		log.Fatalf("arugen-sys: serve: %v", err)
	}
}
