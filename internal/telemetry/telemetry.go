// Package telemetry membaca metrik sistem langsung dari /proc dan /sys.
// Jauh lebih hemat CPU daripada menjalankan child_process (top/free/df) di Node.
package telemetry

import (
	"bufio"
	"os"
	"strconv"
	"strings"
)

// CPUStat berisi jiffies kumulatif dari /proc/stat (baris "cpu").
type CPUStat struct {
	User, Nice, System, Idle, IOWait, IRQ, SoftIRQ, Steal uint64
}

func (c CPUStat) Total() uint64 {
	return c.User + c.Nice + c.System + c.Idle + c.IOWait + c.IRQ + c.SoftIRQ + c.Steal
}

// Busy = total - idle - iowait (iowait dihitung menunggu, bukan sibuk).
func (c CPUStat) Busy() uint64 { return c.Total() - c.Idle - c.IOWait }

// Percent menghitung pemakaian CPU antara dua sampel.
// Counter /proc/stat bisa ter-reset (hotplug CPU, container restart) sehingga
// cur < prev: selisih uint64 membungkus dan hasilnya bisa negatif/raksasa.
func Percent(prev, cur CPUStat) float64 {
	if cur.Total() <= prev.Total() || cur.Busy() < prev.Busy() {
		return 0
	}
	dt := cur.Total() - prev.Total()
	p := float64(cur.Busy()-prev.Busy()) / float64(dt) * 100
	if p < 0 {
		return 0
	}
	if p > 100 {
		return 100
	}
	return p
}

func ReadCPU() (CPUStat, error) {
	f, err := os.Open("/proc/stat")
	if err != nil {
		return CPUStat{}, err
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	if !sc.Scan() {
		return CPUStat{}, os.ErrNotExist
	}
	fields := strings.Fields(sc.Text())
	if len(fields) < 9 || fields[0] != "cpu" {
		return CPUStat{}, os.ErrInvalid
	}
	var vals [8]uint64
	for i := 0; i < 8; i++ {
		vals[i], _ = strconv.ParseUint(fields[i+1], 10, 64)
	}
	return CPUStat{vals[0], vals[1], vals[2], vals[3], vals[4], vals[5], vals[6], vals[7]}, nil
}

// MemInfo dari /proc/meminfo (nilai dalam byte).
type MemInfo struct {
	Total, Free, Available, Buffers, Cached, SwapTotal, SwapFree uint64
}

func ReadMem() (MemInfo, error) {
	f, err := os.Open("/proc/meminfo")
	if err != nil {
		return MemInfo{}, err
	}
	defer f.Close()
	var m MemInfo
	set := func(key string, v uint64) {
		switch key {
		case "MemTotal":
			m.Total = v
		case "MemFree":
			m.Free = v
		case "MemAvailable":
			m.Available = v
		case "Buffers":
			m.Buffers = v
		case "Cached":
			m.Cached = v
		case "SwapTotal":
			m.SwapTotal = v
		case "SwapFree":
			m.SwapFree = v
		}
	}
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		k, rest, ok := strings.Cut(sc.Text(), ":")
		if !ok {
			continue
		}
		fv := strings.Fields(rest)
		if len(fv) == 0 {
			continue
		}
		n, _ := strconv.ParseUint(fv[0], 10, 64)
		set(k, n*1024) // /proc/meminfo dalam kB
	}
	return m, nil
}

// Used = Total - Available (sama dengan cara `free` menghitung).
// Dijepit: Available bisa sesaat lebih besar dari Total (pembacaan parsial),
// dan uint64 underflow akan menghasilkan nilai raksasa.
func (m MemInfo) Used() uint64 {
	if m.Available > 0 {
		if m.Available >= m.Total {
			return 0
		}
		return m.Total - m.Available
	}
	sum := m.Free + m.Buffers + m.Cached
	if sum >= m.Total {
		return 0
	}
	return m.Total - sum
}

func (m MemInfo) Percent() float64 {
	if m.Total == 0 {
		return 0
	}
	return float64(m.Used()) / float64(m.Total) * 100
}

// Temps membaca suhu dari hwmon (mili°C) dan termal zone (mili°C).
func Temps() map[string]float64 {
	out := map[string]float64{}
	zones, _ := os.ReadDir("/sys/class/thermal")
	for _, z := range zones {
		if !strings.HasPrefix(z.Name(), "thermal_zone") {
			continue
		}
		base := "/sys/class/thermal/" + z.Name()
		name := readTrim(base + "/type")
		if raw := readTrim(base + "/temp"); raw != "" {
			if v, err := strconv.ParseFloat(raw, 64); err == nil {
				out[name] = v / 1000
			}
		}
	}
	hwmons, _ := os.ReadDir("/sys/class/hwmon")
	for _, h := range hwmons {
		base := "/sys/class/hwmon/" + h.Name()
		name := readTrim(base + "/name")
		if raw := readTrim(base + "/temp1_input"); raw != "" {
			if v, err := strconv.ParseFloat(raw, 64); err == nil {
				if _, dup := out[name]; !dup {
					out[name] = v / 1000
				}
			}
		}
	}
	return out
}

// Uptime detik dari /proc/uptime.
func Uptime() float64 {
	fields := strings.Fields(readTrim("/proc/uptime"))
	if len(fields) == 0 {
		return 0
	}
	v, _ := strconv.ParseFloat(fields[0], 64)
	return v
}

func readTrim(path string) string {
	b, err := os.ReadFile(path)
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(b))
}
