package migrations

import (
	"slices"
	"testing"
	"testing/fstest"
)

func TestReadVersions(t *testing.T) {
	for _, tt := range []struct {
		name  string
		files fstest.MapFS
		want  []int64
	}{
		{"numeric order", fstest.MapFS{"10_end.sql": {}, "2_start.sql": {}, "notes.txt": {}}, []int64{2, 10}},
		{"invalid version", fstest.MapFS{"bad_migration.sql": {}}, nil},
		{"duplicate version", fstest.MapFS{"2_first.sql": {}, "2_second.sql": {}}, nil},
		{"no migrations", fstest.MapFS{}, nil},
	} {
		t.Run(tt.name, func(t *testing.T) {
			got, err := readVersions(tt.files)
			if (err != nil) != (tt.want == nil) || !slices.Equal(got, tt.want) {
				t.Fatalf("readVersions() = %v, %v; want %v", got, err, tt.want)
			}
		})
	}
}

func TestBaselineVersions(t *testing.T) {
	versions, err := Versions()
	want := []int64{20261226000001, 20261226000002, 20261226000003, 20261226000004, 20261226000005, 20261226000006, 20261226000007, 20261226000008}
	if err != nil || !slices.Equal(versions, want) {
		t.Fatalf("versions %v, error %v", versions, err)
	}
}
