package updater

import (
	"crypto/sha256"
	"encoding/hex"
	"os"
	"path/filepath"
	"testing"
)

func shaOf(t *testing.T, p string) string {
	t.Helper()
	b, err := os.ReadFile(p)
	if err != nil {
		t.Fatal(err)
	}
	s := sha256.Sum256(b)
	return hex.EncodeToString(s[:])
}

func TestApplyFailClosed(t *testing.T) {
	dir := t.TempDir()
	newBin := filepath.Join(dir, "arugen.new")
	os.WriteFile(newBin, []byte("binary-v2"), 0o755)
	target := filepath.Join(dir, "arugen")
	os.WriteFile(target, []byte("binary-v1"), 0o755)

	if err := Apply(newBin, target, "deadbeef"); err != ErrChecksumMismatch {
		t.Fatalf("checksum salah harus ditolak, dapat %v", err)
	}
	if b, _ := os.ReadFile(target); string(b) != "binary-v1" {
		t.Fatal("target tidak boleh berubah saat checksum salah")
	}

	real := shaOf(t, newBin)
	if err := Apply(newBin, target, real); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(target); string(b) != "binary-v2" {
		t.Fatalf("binary baru tidak terpasang: %q", b)
	}
	// Huruf besar juga diterima.
	upper := ""
	for _, c := range real {
		if c >= 'a' && c <= 'f' {
			c = c - 'a' + 'A'
		}
		upper += string(c)
	}
	if err := VerifyFile(target, upper); err != nil {
		t.Errorf("SHA uppercase harus diterima: %v", err)
	}
}

func TestVerifyMissingFile(t *testing.T) {
	if err := VerifyFile(filepath.Join(t.TempDir(), "absent"), "00"); err == nil {
		t.Error("file tidak ada harus error")
	}
}

// Checksum kosong/pendek/bukan hex tidak boleh dianggap cocok (fail-closed).
func TestVerifyRejectsMalformedChecksum(t *testing.T) {
	dir := t.TempDir()
	p := filepath.Join(dir, "bin")
	os.WriteFile(p, []byte("x"), 0o644)
	real := shaOf(t, p)
	for _, bad := range []string{"", "   ", "deadbeef", real + "00", real[:63], strings0(real, "z")} {
		if err := VerifyFile(p, bad); err != ErrChecksumMismatch {
			t.Errorf("checksum %q harus ditolak, dapat %v", bad, err)
		}
	}
	if err := VerifyFile(p, "  "+real+"  "); err != nil {
		t.Errorf("checksum valid dengan spasi harus diterima: %v", err)
	}
}

func strings0(s, repl string) string { return repl + s[1:] }
