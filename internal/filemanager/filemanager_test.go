package filemanager

import (
	"os"
	"path/filepath"
	"testing"
)

func setup(t *testing.T) (string, string) {
	t.Helper()
	base := t.TempDir()
	root := filepath.Join(base, "root")
	outside := filepath.Join(base, "outside")
	os.MkdirAll(filepath.Join(root, "sub"), 0o755)
	os.MkdirAll(outside, 0o755)
	os.WriteFile(filepath.Join(root, "a.txt"), []byte("hi"), 0o644)
	os.WriteFile(filepath.Join(outside, "secret.txt"), []byte("s"), 0o644)
	return root, outside
}

func TestResolveJail(t *testing.T) {
	root, outside := setup(t)
	j := NewJail(root)

	if _, err := j.Resolve(filepath.Join(root, "a.txt")); err != nil {
		t.Errorf("file di dalam root harus boleh: %v", err)
	}
	if _, err := j.Resolve(filepath.Join(outside, "secret.txt")); err != ErrOutsideRoot {
		t.Errorf("file di luar root harus ditolak, dapat %v", err)
	}
	if _, err := j.Resolve(filepath.Join(root, "..", "outside", "secret.txt")); err != ErrOutsideRoot {
		t.Errorf("traversal ../ harus ditolak, dapat %v", err)
	}
}

func TestSymlinkEscapeRejected(t *testing.T) {
	root, outside := setup(t)
	j := NewJail(root)
	link := filepath.Join(root, "link")
	if err := os.Symlink(filepath.Join(outside, "secret.txt"), link); err != nil {
		t.Skip("tidak bisa membuat symlink:", err)
	}
	if _, err := j.Resolve(link); err == nil {
		t.Error("symlink keluar root harus ditolak")
	}
}

func TestResolveForCreateStripsTraversal(t *testing.T) {
	root, _ := setup(t)
	j := NewJail(root)
	got, err := j.ResolveForCreate(root, "../../etc/passwd")
	if err != nil {
		t.Fatal(err)
	}
	if filepath.Dir(got) != root || filepath.Base(got) != "passwd" {
		t.Errorf("path = %q, harus di dalam root", got)
	}
	if _, err := j.ResolveForCreate(root, ".."); err == nil {
		t.Error("nama '..' harus ditolak")
	}
}

func TestList(t *testing.T) {
	root, _ := setup(t)
	j := NewJail(root)
	entries, err := j.List(root, 100)
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, e := range entries {
		names = append(names, e.Name)
	}
	if len(names) != 2 { // a.txt + sub
		t.Errorf("entries = %v", names)
	}
	if _, err := j.List("/", 100); err == nil {
		t.Error("listing di luar root harus ditolak")
	}
}
