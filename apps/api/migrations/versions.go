// Package migrations exposes the embedded schema version information.
package migrations

import (
	"embed"
	"fmt"
	"io/fs"
	"slices"
	"strconv"
	"strings"
)

//go:embed *.sql
var files embed.FS

// Versions returns the Goose SQL versions (including the severity snapshot) shipped with this API build.
func Versions() ([]int64, error) {
	return readVersions(files)
}

func readVersions(source fs.FS) ([]int64, error) {
	names, err := fs.Glob(source, "*.sql")
	if err != nil {
		return nil, fmt.Errorf("list embedded migrations: %w", err)
	}
	if len(names) == 0 {
		return nil, fmt.Errorf("no embedded SQL migrations")
	}
	versions := make([]int64, 0, len(names))
	seen := make(map[int64]bool, len(names))
	for _, name := range names {
		prefix, description, found := strings.Cut(strings.TrimSuffix(name, ".sql"), "_")
		version, err := strconv.ParseInt(prefix, 10, 64)
		if !found || description == "" || err != nil || version <= 0 {
			return nil, fmt.Errorf("invalid migration filename %q", name)
		}
		if seen[version] {
			return nil, fmt.Errorf("duplicate migration version %d", version)
		}
		seen[version] = true
		versions = append(versions, version)
	}
	slices.Sort(versions)
	return versions, nil
}
