// Package clock holds the application.Clock adapters.
package clock

import "time"

// System is the production clock.
type System struct{}

// Now returns the current time.
func (System) Now() time.Time { return time.Now() }

// Fixed always answers the same instant. The server uses it in test mode (FIXED_NOW), so time-dependent
// rules are deterministic end to end.
type Fixed struct {
	at time.Time
}

// NewFixed returns a clock frozen at at.
func NewFixed(at time.Time) Fixed { return Fixed{at: at} }

// Now returns the frozen instant.
func (c Fixed) Now() time.Time { return c.at }
