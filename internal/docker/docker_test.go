package docker

import (
	"context"
	"testing"
)

func TestActionValidation(t *testing.T) {
	ctx := context.Background()
	// Aksi destruktif di luar allowlist harus ditolak sebelum menyentuh CLI.
	if err := Action(ctx, "x", "rm"); err == nil {
		t.Error("aksi 'rm' harus ditolak")
	}
	if err := Action(ctx, "", "start"); err == nil {
		t.Error("nama kosong harus ditolak")
	}
}

func TestNameValidation(t *testing.T) {
	ctx := context.Background()
	// Nama berawalan '-' bisa dibaca CLI sebagai flag (argument injection).
	for _, bad := range []string{"-rf", "--help", "", "-", ".hidden", "a b", "x;rm", "ok\n"} {
		if err := Action(ctx, bad, "start"); err == nil {
			t.Errorf("Action(%q) harus ditolak", bad)
		}
		if _, err := Logs(ctx, bad, 10); err == nil {
			t.Errorf("Logs(%q) harus ditolak", bad)
		}
	}
	if !validName("arugen-pihole_1.2") {
		t.Error("nama container normal harus diterima")
	}
}

func TestListWithoutDocker(t *testing.T) {
	t.Setenv("PATH", t.TempDir()) // paksa docker tidak ditemukan
	_, err := List(context.Background())
	if err == nil {
		t.Skip("docker ada di lingkungan ini")
	}
}
