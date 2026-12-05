//go:build integration

package pgtest

import (
	"fmt"
	"io"
	"net/url"
	"path/filepath"
	"runtime"

	"github.com/amacneil/dbmate/v2/pkg/dbmate"
	_ "github.com/amacneil/dbmate/v2/pkg/driver/postgres" // registers the postgres:// driver with dbmate
)

// Migrate applies db/migrations to the database at uri (dbmate's "migrate").
func Migrate(uri string) error {
	return runDbmate(uri, (*dbmate.DB).Migrate)
}

// Rollback reverts the latest migration (dbmate's "rollback").
func Rollback(uri string) error {
	return runDbmate(uri, (*dbmate.DB).Rollback)
}

func runDbmate(uri string, action func(*dbmate.DB) error) error {
	parsed, err := url.Parse(uri)
	if err != nil {
		return fmt.Errorf("parse database uri: %w", err)
	}
	db := dbmate.New(parsed)
	db.MigrationsDir = []string{migrationsDir()}
	db.AutoDumpSchema = false // same as the Node runner's --no-dump-schema
	db.Log = io.Discard
	if err := action(db); err != nil {
		return fmt.Errorf("dbmate: %w", err)
	}
	return nil
}

// migrationsDir is the repository's shared db/migrations, found from this file's location so that it
// does not depend on the directory `go test` runs in.
func migrationsDir() string {
	_, file, _, _ := runtime.Caller(0)
	return filepath.Join(filepath.Dir(file), "..", "..", "..", "..", "..", "db", "migrations")
}
