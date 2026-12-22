package neutron

import "testing"

func TestEvalComparisons(t *testing.T) {
	env := Env{"cpu": 91, "mem": 55, "disk": 12}
	cases := []struct {
		expr string
		want bool
	}{
		{"cpu > 80", true},
		{"cpu > 95", false},
		{"cpu >= 91 && mem < 60", true},
		{"cpu > 95 || disk < 20", true},
		{"!(cpu > 95)", true},
		{"(cpu > 80 && mem > 80) || disk < 20", true},
		{"cpu == 91", true},
		{"cpu != 91", false},
		{"disk", true}, // angka != 0 dianggap true
		{"0", false},
	}
	for _, c := range cases {
		got, err := Eval(c.expr, env)
		if err != nil {
			t.Errorf("%q error: %v", c.expr, err)
			continue
		}
		if got != c.want {
			t.Errorf("%q = %v, want %v", c.expr, got, c.want)
		}
	}
}

func TestEvalRejectsUnsafe(t *testing.T) {
	env := Env{"cpu": 1}
	for _, bad := range []string{
		`process.exit(1)`, // pemanggilan fungsi
		`require("child_process")`,
		`cpu.constructor`, // akses properti
		`"str" + cpu`,
		`cpu >`,          // ekspresi tidak lengkap
		`(cpu > 0`,       // kurung tak tertutup
		`unknownVar > 0`, // variabel asing
	} {
		if _, err := Eval(bad, env); err == nil {
			t.Errorf("%q seharusnya ditolak", bad)
		}
	}
}

func TestRunRules(t *testing.T) {
	rules := []Rule{
		{ID: "cpu-high", Expr: "cpu > 85", Msg: "CPU tinggi"},
		{ID: "mem-high", Expr: "mem > 90", Msg: "RAM tinggi"},
		{ID: "disk-low", Expr: "disk < 10", Msg: "Disk hampir penuh"},
	}
	hits, err := Run(rules, Env{"cpu": 92, "mem": 40, "disk": 5})
	if err != nil {
		t.Fatal(err)
	}
	if len(hits) != 2 || hits[0].ID != "cpu-high" || hits[1].ID != "disk-low" {
		t.Errorf("hits = %v", hits)
	}
}
