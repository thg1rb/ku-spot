package bootstrap

import (
	"go/parser"
	"go/token"
	"io/fs"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

func TestDomainArchitectureBoundary(t *testing.T) {
	t.Parallel()

	root := filepath.Join("..", "modules")
	forbidden := []string{
		"github.com/gofiber/fiber", "gorm.io/gorm", "net/http",
		"github.com/jackc/pgx", "github.com/minio/minio-go",
	}
	files := token.NewFileSet()
	domainFiles := 0
	err := filepath.WalkDir(root, func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if entry.IsDir() || !strings.HasSuffix(path, ".go") || strings.HasSuffix(path, "_test.go") {
			return nil
		}
		relative, err := filepath.Rel(root, path)
		if err != nil {
			return err
		}
		_, layer, _ := strings.Cut(filepath.ToSlash(relative), "/")
		domain := strings.HasPrefix(layer, "domain/")
		inboundHTTP := strings.HasPrefix(layer, "adapters/inbound/http/")
		if !domain && !inboundHTTP {
			return nil
		}
		if domain {
			domainFiles++
		}
		file, err := parser.ParseFile(files, path, nil, parser.ImportsOnly)
		if err != nil {
			return err
		}
		for _, spec := range file.Imports {
			pkg, err := strconv.Unquote(spec.Path.Value)
			if err != nil {
				return err
			}
			adapter := strings.Contains("/"+pkg+"/", "/adapters/")
			postgres := strings.Contains("/"+pkg+"/", "/adapters/outbound/postgres/")
			blocked := (domain && adapter) || (inboundHTTP && postgres)
			if domain {
				for _, prefix := range forbidden {
					blocked = blocked || pkg == prefix || strings.HasPrefix(pkg, prefix+"/")
				}
			}
			if blocked {
				t.Errorf("%s: forbidden import %q", files.Position(spec.Pos()), pkg)
			}
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if domainFiles == 0 {
		t.Fatal("no domain files inspected")
	}
}
