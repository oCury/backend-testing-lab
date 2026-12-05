package domain

import "time"

// SlotMinutes is the slot grid (ADR-0008, decision D1): appointments start at minute 00, 15, 30 or 45,
// with zero seconds and zero sub-second digits.
const SlotMinutes = 15

// SlotDuration is the length of one slot.
const SlotDuration = SlotMinutes * time.Minute

// IsAlignedToSlotGrid reports whether t starts a slot. Truncate works on the absolute instant (not the
// zone's presentation), the zero time is itself a slot boundary and Go time has no leap seconds, so an
// instant is aligned exactly when truncating it to the slot length leaves it unchanged.
func IsAlignedToSlotGrid(t time.Time) bool {
	return t.Truncate(SlotDuration).Equal(t)
}
