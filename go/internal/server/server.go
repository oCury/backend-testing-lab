// Package server is the composition root (architecture §2): the one place that chooses concrete
// adapters, and the process lifecycle (listen, graceful shutdown).
package server

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"os"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/andrecury/backend-testing-lab/go/internal/application"
	"github.com/andrecury/backend-testing-lab/go/internal/httpapi"
	"github.com/andrecury/backend-testing-lab/go/internal/infrastructure/clock"
	"github.com/andrecury/backend-testing-lab/go/internal/infrastructure/notify"
	"github.com/andrecury/backend-testing-lab/go/internal/infrastructure/postgres"
)

// Process exit codes.
const (
	ExitSuccess = 0
	ExitFailure = 1
)

// listenHost: every interface (containers, CI); clients in tests connect via 127.0.0.1.
const listenHost = "0.0.0.0"

// Server timeouts: a slow client cannot hold a connection forever, and shutdown waits a bounded time
// for in-flight requests.
const (
	readHeaderTimeout = 10 * time.Second
	shutdownTimeout   = 30 * time.Second
)

// Run is the process: it reads the configuration from lookup, serves until ctx is done (the signal, in
// cmd/api), then stops accepting connections, lets in-flight requests finish and closes the pool.
func Run(ctx context.Context, lookup httpapi.LookupFunc, stdout, stderr io.Writer) int {
	config, err := httpapi.LoadConfig(lookup)
	if err != nil {
		return reportConfigError(stderr, err)
	}
	logger := NewJSONLogger(stdout)
	if err := serve(ctx, config, logger); err != nil {
		var configErr *httpapi.ConfigError
		if errors.As(err, &configErr) {
			return reportConfigError(stderr, configErr)
		}
		logger.Error("server failed", "error", err)
		return ExitFailure
	}
	logger.Info("server stopped")
	return ExitSuccess
}

// reportConfigError: a configuration error is the operator's to fix, one plain stderr line, no stack trace.
func reportConfigError(stderr io.Writer, err error) int {
	_, _ = fmt.Fprintf(stderr, "configuration error: %v\n", err)
	return ExitFailure
}

func serve(ctx context.Context, config httpapi.Config, logger *slog.Logger) error {
	composition, err := Compose(ctx, config, Overrides{Logger: logger})
	if err != nil {
		return err
	}
	defer composition.Close() // after Shutdown: the pool outlives in-flight requests
	listener, err := (&net.ListenConfig{}).Listen(ctx, "tcp", net.JoinHostPort(listenHost, strconv.Itoa(config.Port)))
	if err != nil {
		return fmt.Errorf("listen: %w", err)
	}
	httpServer := &http.Server{Handler: composition.Handler, ReadHeaderTimeout: readHeaderTimeout}
	served := make(chan error, 1)
	go func() { served <- httpServer.Serve(listener) }()
	logger.Info("server listening", "port", listener.Addr().(*net.TCPAddr).Port, "appEnv", config.AppEnv)
	select {
	case err := <-served:
		return fmt.Errorf("serve: %w", err)
	case <-ctx.Done():
	}
	shutdownCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), shutdownTimeout)
	defer cancel()
	if err := httpServer.Shutdown(shutdownCtx); err != nil {
		return fmt.Errorf("shutdown: %w", err)
	}
	return nil
}

// Overrides replace adapters in tests: a recording notifier, a captured logger.
type Overrides struct {
	Notifier application.NotificationService
	Logger   *slog.Logger
}

// Composition is the wired application: its HTTP handler and the pool to close after it.
type Composition struct {
	Handler http.Handler
	pool    *pgxpool.Pool
}

// Close closes the database pool. Call it after the HTTP server stopped, so in-flight requests finish.
func (c *Composition) Close() { c.pool.Close() }

// Compose wires the concrete adapters. Outside test mode there is no token table, so every request is
// 401 (fail closed, ADR-0003). The pool connects lazily: an unreachable database fails requests (500),
// not the start.
func Compose(ctx context.Context, config httpapi.Config, overrides Overrides) (*Composition, error) {
	logger := overrides.Logger
	if logger == nil {
		logger = NewJSONLogger(os.Stdout)
	}
	pool, err := newPool(ctx, config.DatabaseURL)
	if err != nil {
		return nil, err
	}
	var notifier application.NotificationService = notify.NewLoggingNotifier(logger)
	if overrides.Notifier != nil {
		notifier = overrides.Notifier
	}
	service := application.NewAppointmentService(application.Dependencies{
		Repository: postgres.NewRepository(pool),
		Notifier:   notifier,
		Clock:      clockFor(config),
		Logger:     logger,
	})
	handler := httpapi.NewHandler(httpapi.Dependencies{
		Service: service,
		Auth:    httpapi.NewStaticTokenAuth(config.TestAuthTokens),
		Logger:  logger,
	})
	return &Composition{Handler: handler, pool: pool}, nil
}

func clockFor(config httpapi.Config) application.Clock {
	if config.FixedNow != nil {
		return clock.NewFixed(*config.FixedNow)
	}
	return clock.System{}
}

// connectTimeout bounds how long a request waits for a new connection; then it fails (→ 500) instead of hanging.
const connectTimeout = 5 * time.Second

// errDatabaseURL: what pgx rejects beyond LoadConfig's checks. Never echo the URL: it may hold a password.
var errDatabaseURL = httpapi.NewConfigError("DATABASE_URL could not be parsed as a PostgreSQL connection string")

func newPool(ctx context.Context, databaseURL string) (*pgxpool.Pool, error) {
	poolConfig, err := pgxpool.ParseConfig(databaseURL)
	if err != nil {
		return nil, errDatabaseURL
	}
	poolConfig.ConnConfig.ConnectTimeout = connectTimeout
	pool, err := pgxpool.NewWithConfig(ctx, poolConfig)
	if err != nil {
		return nil, fmt.Errorf("create the PostgreSQL pool: %w", err)
	}
	return pool, nil
}
