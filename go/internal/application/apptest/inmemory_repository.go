package apptest

import (
	"context"
	"errors"
	"slices"
	"sync"

	"github.com/andrecury/backend-testing-lab/go/internal/application"
	"github.com/andrecury/backend-testing-lab/go/internal/domain"
)

// errDuplicateID plays the role of PostgreSQL's primary-key violation: a failure that is NOT a slot conflict.
var errDuplicateID = errors.New("in-memory fake: duplicate appointment id")

// InMemoryRepository is the fake used by unit tests. The repository contract suite proves it behaves
// like the PostgreSQL adapter. It is safe for concurrent use, so -race runs over it stay meaningful.
type InMemoryRepository struct {
	mu   sync.Mutex
	rows map[domain.AppointmentID]domain.Appointment
}

// NewInMemoryRepository returns an empty fake.
func NewInMemoryRepository() *InMemoryRepository {
	return &InMemoryRepository{rows: make(map[domain.AppointmentID]domain.Appointment)}
}

func (r *InMemoryRepository) Create(_ context.Context, appointment domain.Appointment) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if _, taken := r.rows[appointment.ID()]; taken {
		return errDuplicateID
	}
	for _, existing := range r.rows {
		if occupiesSameSlot(existing, appointment) {
			return domain.ErrSlotUnavailable
		}
	}
	r.rows[appointment.ID()] = appointment
	return nil
}

func (r *InMemoryRepository) FindByID(_ context.Context, tenantID domain.TenantID, id domain.AppointmentID) (domain.Appointment, bool, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	appointment, ok := r.findLocked(tenantID, id)
	return appointment, ok, nil
}

func (r *InMemoryRepository) ListScheduledForDoctor(_ context.Context, tenantID domain.TenantID, doctorID domain.DoctorID) ([]domain.Appointment, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	listed := make([]domain.Appointment, 0, len(r.rows))
	for _, appointment := range r.rows {
		if appointment.TenantID() == tenantID && appointment.DoctorID() == doctorID && appointment.Status() == domain.StatusScheduled {
			listed = append(listed, appointment)
		}
	}
	slices.SortFunc(listed, func(a, b domain.Appointment) int { return a.ScheduledAt().Compare(b.ScheduledAt()) })
	return listed, nil
}

// CancelIfScheduled holds the lock for the whole read-check-write, which is what makes it a compare-and-set.
func (r *InMemoryRepository) CancelIfScheduled(_ context.Context, tenantID domain.TenantID, id domain.AppointmentID) (application.CancelOutcome, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	current, ok := r.findLocked(tenantID, id)
	if !ok {
		return application.CancelOutcome{Kind: application.CancelOutcomeNotFound}, nil
	}
	result, err := current.Cancel()
	switch {
	case errors.Is(err, domain.ErrInvalidStateTransition):
		return application.CancelOutcome{Kind: application.CancelOutcomeNotCancellable, Appointment: current}, nil
	case err != nil:
		return application.CancelOutcome{}, err
	case !result.Transitioned:
		return application.CancelOutcome{Kind: application.CancelOutcomeAlreadyCancelled, Appointment: current}, nil
	}
	r.rows[id] = result.Appointment
	return application.CancelOutcome{Kind: application.CancelOutcomeCancelled, Appointment: result.Appointment}, nil
}

// findLocked is the tenant-scoped lookup; the caller holds r.mu.
func (r *InMemoryRepository) findLocked(tenantID domain.TenantID, id domain.AppointmentID) (domain.Appointment, bool) {
	appointment, ok := r.rows[id]
	if !ok || appointment.TenantID() != tenantID {
		return domain.Appointment{}, false
	}
	return appointment, true
}

// occupiesSameSlot mirrors the partial unique index unique_active_appointment: key (tenant, doctor,
// instant), and only rows WHERE status = 'scheduled' are in the index at all.
func occupiesSameSlot(a, b domain.Appointment) bool {
	if a.Status() != domain.StatusScheduled || b.Status() != domain.StatusScheduled {
		return false
	}
	return a.TenantID() == b.TenantID() && a.DoctorID() == b.DoctorID() && a.ScheduledAt().Equal(b.ScheduledAt())
}
