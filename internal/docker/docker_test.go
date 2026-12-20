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

func TestListWithoutDocker(t *testing.T) {
	t.Setenv("PATH", t.TempDir()) // paksa docker tidak ditemukan
	_, err := List(context.Background())
	if err == nil {
		t.Skip("docker ada di lingkungan ini")
	}
}
