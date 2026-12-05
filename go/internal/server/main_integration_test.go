//go:build integration

package server_test

import (
	"context"
	"fmt"
	"os"
	"testing"

	"github.com/andrecury/backend-testing-lab/go/internal/infrastructure/postgres/pgtest"
)

// database is the package's PostgreSQL 16 container, started once (testing-strategy §7). Each E2E test
// gets its own server on an emptied table.
var database *pgtest.Database

func TestMain(m *testing.M) {
	os.Exit(run(m))
}

func run(m *testing.M) int {
	ctx, cancel := context.WithTimeout(context.Background(), pgtest.StartTimeout)
	defer cancel()
	started, err := pgtest.Start(ctx)
	if err != nil {
		fmt.Fprintf(os.Stderr, "E2E tests need Docker (no in-memory fallback): %v\n", err)
		return 1
	}
	defer func() {
		if err := started.Terminate(); err != nil {
			fmt.Fprintf(os.Stderr, "terminate container: %v\n", err)
		}
	}()
	database = started
	return m.Run()
}
