// Package main runs the KU Spot API server.
package main

import (
	"context"
	"errors"
	"log"
	"net"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/gofiber/fiber/v3"
	"github.com/thg1rb/ku-spot/apps/api/internal/bootstrap"
	"github.com/thg1rb/ku-spot/apps/api/internal/config"
)

func run() (err error) {
	settings, err := config.Load()
	if err != nil {
		return err
	}
	signals, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	app, err := bootstrap.New(signals, settings)
	if err != nil {
		return err
	}
	defer func() { err = errors.Join(err, app.Database.Close()) }()

	done := make(chan struct{})
	go func() {
		defer close(done)
		app.RunMaintenance(signals)
	}()
	defer func() {
		stop()
		<-done
		drainCtx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
		defer cancel()
		err = errors.Join(err, app.Drain(drainCtx))
	}()
	return app.Server.Listen(settings.Address, fiber.ListenConfig{
		GracefulContext:       signals,
		ShutdownTimeout:       8 * time.Second,
		DisableStartupMessage: true,
		ListenerAddrFunc:      func(addr net.Addr) { log.Printf("API listening on %s", addr) },
	})
}

func main() {
	if err := run(); err != nil {
		log.Fatal(err)
	}
}
