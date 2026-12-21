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

func TestPercentCounterResetAndClamp(t *testing.T) {
	prev := CPUStat{User: 100, Idle: 900}
	// Counter ter-reset (CPU hotplug/container restart): cur < prev.
	if p := Percent(prev, CPUStat{User: 10, Idle: 10}); p != 0 {
		t.Errorf("counter reset harus 0 (bukan negatif/raksasa), dapat %v", p)
	}
	// Idle turun tapi total naik -> busy selisih membungkus; harus dijepit.
	if p := Percent(prev, CPUStat{User: 200, Idle: 5}); p < 0 || p > 100 {
		t.Errorf("persen harus di 0..100, dapat %v", p)
	}
	// Nilai wajar tetap dihitung.
	if p := Percent(CPUStat{User: 0, Idle: 0}, CPUStat{User: 50, Idle: 50}); p != 50 {
		t.Errorf("50%% diharapkan, dapat %v", p)
	}
}

func TestMemUsedNoUnderflow(t *testing.T) {
	// Available > Total (pembacaan parsial) dulu membungkus uint64.
	m := MemInfo{Total: 100, Available: 200}
	if u := m.Used(); u != 0 {
		t.Errorf("available > total harus dijepit ke 0, dapat %d", u)
	}
	if p := m.Percent(); p < 0 || p > 100 {
		t.Errorf("persen harus 0..100, dapat %v", p)
	}
	m2 := MemInfo{Total: 100, Free: 60, Buffers: 30, Cached: 30}
	if u := m2.Used(); u != 0 {
		t.Errorf("free+buffers+cached >= total harus dijepit ke 0, dapat %d", u)
	}
	m3 := MemInfo{Total: 1000, Available: 250}
	if u := m3.Used(); u != 750 {
		t.Errorf("used wajar harus 750, dapat %d", u)
	}
}
