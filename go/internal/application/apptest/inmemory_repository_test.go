package apptest_test

import (
	"testing"

	"github.com/andrecury/backend-testing-lab/go/internal/application"
	"github.com/andrecury/backend-testing-lab/go/internal/application/apptest"
)

func TestInMemoryRepository_SatisfiesTheRepositoryContract(t *testing.T) {
	apptest.RunRepositoryContract(t, func(*testing.T) application.AppointmentRepository {
		return apptest.NewInMemoryRepository()
	})
}
