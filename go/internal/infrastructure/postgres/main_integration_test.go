//go:build integration

package postgres_test

import (
	"context"
	"fmt"
	"os"
	"testing"

	"github.com/andrecury/backend-testing-lab/go/internal/infrastructure/postgres/pgtest"
)

// database is the package's container: started once in TestMain (testing-strategy §5), shared by
// serial tests that each get their own pool on an emptied table.
var database *pgtest.Database

func TestMain(m *testing.M) {
	os.Exit(run(m))
}

func run(m *testing.M) int {
	ctx, cancel := context.WithTimeout(context.Background(), pgtest.StartTimeout)
	defer cancel()
	started, err := pgtest.Start(ctx)
	if err != nil {
		fmt.Fprintf(os.Stderr, "integration tests need Docker (no in-memory fallback): %v\n", err)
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
