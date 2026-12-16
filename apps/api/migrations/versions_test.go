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

func TestVersionsIncludeSingleCampusReviewer(t *testing.T) {
	versions, err := Versions()
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Contains(versions, int64(20261216040523)) {
		t.Fatal("single-campus Reviewer migration is missing from the embedded versions")
	}
}
