package backup

import (
	"archive/tar"
	"compress/gzip"
	"os"
	"path/filepath"
	"testing"
)

func makeTree(t *testing.T) string {
	t.Helper()
	src := filepath.Join(t.TempDir(), "src")
	os.MkdirAll(filepath.Join(src, "sub"), 0o755)
	os.WriteFile(filepath.Join(src, "a.txt"), []byte("hello"), 0o644)
	os.WriteFile(filepath.Join(src, "sub", "b.bin"), []byte{1, 2, 3}, 0o600)
	return src
}

func TestCreateAndRestore(t *testing.T) {
	src := makeTree(t)
	archive := filepath.Join(t.TempDir(), "b.tar.gz")
	sha, err := Create(src, archive)
	if err != nil {
		t.Fatal(err)
	}
	if len(sha) != 64 {
		t.Fatalf("sha = %q", sha)
	}
	got, _ := SHA256File(archive)
	if got != sha {
		t.Fatal("checksum inkonsisten")
	}
	dst := filepath.Join(t.TempDir(), "restore")
	if err := Extract(archive, dst, sha); err != nil {
		t.Fatal(err)
	}
	b, err := os.ReadFile(filepath.Join(dst, "sub", "b.bin"))
	if err != nil || string(b) != "\x01\x02\x03" {
		t.Errorf("restore isi salah: %v %q", err, b)
	}
}

func TestExtractRejectsBadChecksum(t *testing.T) {
	src := makeTree(t)
	archive := filepath.Join(t.TempDir(), "b.tar.gz")
	Create(src, archive)
	err := Extract(archive, filepath.Join(t.TempDir(), "r"), "deadbeef")
	if err == nil {
		t.Error("checksum salah harus ditolak sebelum ekstraksi")
	}
}

func TestExtractRejectsTraversal(t *testing.T) {
	archive := filepath.Join(t.TempDir(), "evil.tar.gz")
	f, _ := os.Create(archive)
	gz := gzip.NewWriter(f)
	tw := tar.NewWriter(gz)
	payload := []byte("pwned")
	tw.WriteHeader(&tar.Header{Name: "../../evil.txt", Mode: 0o644, Size: int64(len(payload)), Typeflag: tar.TypeReg})
	tw.Write(payload)
	tw.Close()
	gz.Close()
	f.Close()

	dst := filepath.Join(t.TempDir(), "r")
	if err := Extract(archive, dst, ""); err == nil {
		t.Fatal("entri ../ harus ditolak")
	}
	if _, err := os.Stat(filepath.Join(filepath.Dir(dst), "evil.txt")); err == nil {
		t.Error("file tidak boleh tertulis di luar tujuan")
	}
}

func TestExtractRejectsSymlinkThenWrite(t *testing.T) {
	// Tar-slip: entri 1 membuat symlink "sub" -> "inner" (lolos safeJoin),
	// entri 2 menulis "sub/evil.txt". Secara leksikal path aman, tetapi
	// penulisan sesungguhnya melewati symlink. Ekstraksi harus menolak.
	archive := filepath.Join(t.TempDir(), "evil.tar.gz")
	f, _ := os.Create(archive)
	gz := gzip.NewWriter(f)
	tw := tar.NewWriter(gz)
	tw.WriteHeader(&tar.Header{Name: "inner/", Typeflag: tar.TypeDir, Mode: 0o755})
	tw.WriteHeader(&tar.Header{Name: "sub", Typeflag: tar.TypeSymlink, Linkname: "inner"})
	payload := []byte("pwned")
	tw.WriteHeader(&tar.Header{Name: "sub/evil.txt", Mode: 0o644, Size: int64(len(payload)), Typeflag: tar.TypeReg})
	tw.Write(payload)
	tw.Close()
	gz.Close()
	f.Close()

	dst := filepath.Join(t.TempDir(), "r")
	if err := Extract(archive, dst, ""); err == nil {
		t.Fatal("penulisan lewat parent symlink harus ditolak")
	}
	if _, err := os.Lstat(filepath.Join(dst, "inner", "evil.txt")); err == nil {
		t.Error("file tertulis lewat symlink (tar-slip)")
	}
}
