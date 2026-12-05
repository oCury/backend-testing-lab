//go:build integration

package postgres_test

import (
	"testing"

	"github.com/andrecury/backend-testing-lab/go/internal/application"
	"github.com/andrecury/backend-testing-lab/go/internal/application/apptest"
	"github.com/andrecury/backend-testing-lab/go/internal/infrastructure/postgres"
)

// The same contract suite the in-memory fake passes, against real PostgreSQL 16.
func TestRepository_SatisfiesTheRepositoryContract(t *testing.T) {
	apptest.RunRepositoryContract(t, func(t *testing.T) application.AppointmentRepository {
		return postgres.NewRepository(database.NewPool(t))
	})
}
