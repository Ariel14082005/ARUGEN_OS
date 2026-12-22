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
	if _, err := os.Stat("/proc"); err != nil {
		t.Skip("tanpa /proc")
	}
	for name, v := range Temps() {
		if v < -50 || v > 200 {
			t.Errorf("suhu %q tidak masuk akal: %v", name, v)
		}
	}
	if u := Uptime(); u < 0 {
		t.Errorf("uptime negatif: %v", u)
	}
}

// TestParseTempSentinel: sensor yang tidak tersedia (mis. NVMe tanpa sensor)
// sering melaporkan -273.15 °C sebagai sentinel. Nilai itu dan nilai di luar
// rentang wajar harus ditolak (tidak diekspos sebagai suhu valid), bukan
// menyebabkan error / flaky.
func TestParseTempSentinel(t *testing.T) {
	cases := []struct {
		raw  string
		want float64
		ok   bool
	}{
		{"-273150", 0, false}, // sentinel NVMe -273.15 °C
		{"-273155", 0, false}, // sentinel dengan pembulatan berbeda
		{"45000", 45.0, true},
		{"52000", 52.0, true},
		{"201000", 0, false}, // > 200 °C
		{"-51000", 0, false}, // < -50 °C
		{"50000", 50.0, true},
		{"0", 0, true},            // 0 °C tetap nilai yang sah
		{"-1000", -1.0, true},     // -1 °C tetap wajar
		{"-27315", -27.315, true}, // -27.315 °C wajar, bukan sentinel
		{"abc", 0, false},
		{"", 0, false},
		{"NaN", 0, false},
		{"+Inf", 0, false},
	}
	for _, c := range cases {
		got, ok := parseTemp(c.raw)
		if ok != c.ok {
			t.Errorf("parseTemp(%q): ok=%v, want %v", c.raw, ok, c.ok)
			continue
		}
		if ok && got != c.want {
			t.Errorf("parseTemp(%q)=%v, want %v", c.raw, got, c.want)
		}
	}
}

// TestTempsSkipsSentinelFromFS: memastikan pembaca sensor menolak sentinel
// saat ada direktori fixture, sehingga perangkat tanpa sensor mengembalikan
// peta kosong (bukan -273.15) dan tidak flaky di runner.
func TestTempsSkipsSentinelFromFS(t *testing.T) {
	dir := t.TempDir()
	th := dir + "/thermal"
	hw := dir + "/hwmon"
	if err := os.MkdirAll(th+"/thermal_zone0", 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(hw+"/hwmon0", 0o755); err != nil {
		t.Fatal(err)
	}
	// thermal_zone0: sentinel -273.15 °C
	if err := os.WriteFile(th+"/thermal_zone0/type", []byte("x86_pkg_temp\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(th+"/thermal_zone0/temp", []byte("-273150\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	// hwmon0: NVMe tanpa sensor -> sentinel
	if err := os.WriteFile(hw+"/hwmon0/name", []byte("nvme\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(hw+"/hwmon0/temp1_input", []byte("-273150\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	out := tempsFromFS(th, hw)
	for name, v := range out {
		if v == -273.15 {
			t.Errorf("sentinel -273.15 harus ditolak, dapat %q=%v", name, v)
		}
	}
	// Tidak ada sensor yang valid -> peta kosong (deterministik).
	if len(out) != 0 {
		t.Errorf("harus kosong untuk fixture sentinel, dapat %v", out)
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
