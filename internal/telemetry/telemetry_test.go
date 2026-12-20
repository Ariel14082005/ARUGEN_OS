package telemetry

import (
	"os"
	"testing"
	"time"
)

func TestReadCPUAndPercent(t *testing.T) {
	a, err := ReadCPU()
	if err != nil {
		t.Skip("tanpa /proc/stat di platform ini:", err)
	}
	time.Sleep(50 * time.Millisecond)
	b, _ := ReadCPU()
	p := Percent(a, b)
	if p < 0 || p > 100 {
		t.Errorf("persen CPU di luar 0..100: %v", p)
	}
	if b.Total() < a.Total() {
		t.Error("jiffies total harus monoton naik")
	}
}

func TestReadMem(t *testing.T) {
	m, err := ReadMem()
	if err != nil {
		t.Skip("tanpa /proc/meminfo:", err)
	}
	if m.Total == 0 {
		t.Fatal("MemTotal tidak boleh 0")
	}
	if m.Used() > m.Total {
		t.Errorf("used %d > total %d", m.Used(), m.Total)
	}
	if p := m.Percent(); p < 0 || p > 100 {
		t.Errorf("persen memori aneh: %v", p)
	}
}

func TestTempsAndUptime(t *testing.T) {
	for name, v := range Temps() {
		if v < -50 || v > 200 {
			t.Errorf("suhu %q tidak masuk akal: %v", name, v)
		}
	}
	if u := Uptime(); u < 0 {
		t.Errorf("uptime negatif: %v", u)
	}
	if _, err := os.Stat("/proc"); err != nil {
		t.Skip("tanpa /proc")
	}
}

func TestPercentZeroDelta(t *testing.T) {
	var a CPUStat
	if p := Percent(a, a); p != 0 {
		t.Errorf("delta nol harus 0, dapat %v", p)
	}
}
