// Command seed manages the manual Bangkhen demo fixtures.
package main

import (
	"context"
	"database/sql"
	"flag"
	_ "github.com/jackc/pgx/v5/stdlib"
	"github.com/thg1rb/ku-spot/apps/api/internal/adapters/ai"
	"github.com/thg1rb/ku-spot/apps/api/internal/adapters/storage"
	"github.com/thg1rb/ku-spot/apps/api/internal/config"
	"github.com/thg1rb/ku-spot/apps/api/internal/seeddemo"
	"log"
	"time"
)

func main() {
	if err := run(); err != nil {
		log.Fatal(err)
	}
}
func run() error {
	var o seeddemo.Options
	flag.StringVar(&o.Dataset, "dataset", "../../seeds/demo/dataset.json", "fixture JSON")
	flag.StringVar(&o.ImagesDir, "images-dir", "../../seeds/demo/images", "photo directory")
	flag.StringVar(&o.PresenterEmail, "presenter-email", "", "existing reporter email")
	flag.BoolVar(&o.WithAI, "with-ai", false, "request live embeddings")
	flag.BoolVar(&o.Reset, "reset", false, "replace demo data")
	flag.BoolVar(&o.CleanOnly, "clean-only", false, "remove demo data")
	allow := flag.Bool("allow-non-local", false, "allow remote database")
	flag.Parse()
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	if err := seeddemo.ValidateHost(cfg.DatabaseURL, *allow); err != nil {
		return err
	}
	db, err := sql.Open("pgx", cfg.DatabaseURL)
	if err != nil {
		return err
	}
	defer db.Close()
	store, err := storage.NewS3(cfg.Storage)
	if err != nil {
		return err
	}
	base := cfg.AIBaseURL
	if base == "" {
		base = cfg.AIURL
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
	defer cancel()
	return seeddemo.Run(ctx, db, store, ai.NewClient(base, cfg.AIAPIKey), o)
}
