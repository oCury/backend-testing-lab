package clock_test

import (
	"testing"
	"time"

	"github.com/andrecury/backend-testing-lab/go/internal/infrastructure/clock"
)

func TestFixed_AlwaysAnswersTheSameInstant(t *testing.T) {
	at := time.Date(2030, time.January, 15, 13, 0, 0, 0, time.UTC)
	fixed := clock.NewFixed(at)

	first, second := fixed.Now(), fixed.Now()

	if !first.Equal(at) || !second.Equal(at) {
		t.Fatalf("Now() = %v, %v; want %v twice", first, second, at)
	}
}

func TestSystem_AnswersTheCurrentTime(t *testing.T) {
	before := time.Now()

	got := clock.System{}.Now()

	if got.Before(before) || got.After(time.Now()) {
		t.Fatalf("Now() = %v, want between %v and now", got, before)
	}
}
