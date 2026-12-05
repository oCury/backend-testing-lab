-- migrate:up
-- Schema per docs/architecture.md §5. The partial unique index is the concurrency guard (ADR-0002):
-- at most one 'scheduled' appointment per (tenant, doctor, instant); cancelled/completed rows free the slot.
CREATE TABLE appointments (
    id           UUID PRIMARY KEY,
    tenant_id    UUID NOT NULL,
    doctor_id    UUID NOT NULL,
    patient_id   UUID NOT NULL,
    scheduled_at TIMESTAMPTZ NOT NULL,
    status       VARCHAR(20) NOT NULL
        CHECK (status IN ('scheduled', 'cancelled', 'completed'))
);

CREATE UNIQUE INDEX unique_active_appointment
    ON appointments (tenant_id, doctor_id, scheduled_at)
    WHERE status = 'scheduled';

-- migrate:down
DROP TABLE appointments;
