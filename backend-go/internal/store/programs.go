// Package store keeps mortgage programs in memory, safe for concurrent use.
package store

import (
	"errors"
	"slices"
	"sync"

	"mortgage-lab/internal/mortgage"
)

// ErrNotFound is returned when a program does not exist.
var ErrNotFound = errors.New("program not found")

// Programs is an in-memory program store. Callers always get copies, so the
// stored data can only change through the store's methods.
type Programs struct {
	mu       sync.RWMutex
	programs []mortgage.Program
}

// NewPrograms creates a store with the given programs, in that order.
func NewPrograms(programs []mortgage.Program) *Programs {
	return &Programs{programs: cloneAll(programs)}
}

// List returns a snapshot of all programs.
func (s *Programs) List() []mortgage.Program {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return cloneAll(s.programs)
}

// UpdateTerms validates and applies new terms to a program. Reading, checking
// and writing happen under one lock, so concurrent updates are never lost.
func (s *Programs) UpdateTerms(id string, u mortgage.TermsUpdate) (mortgage.Program, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	i := slices.IndexFunc(s.programs, func(p mortgage.Program) bool { return p.ID == id })
	if i < 0 {
		return mortgage.Program{}, ErrNotFound
	}
	updated, err := s.programs[i].WithTerms(u)
	if err != nil {
		return mortgage.Program{}, err
	}
	s.programs[i] = updated
	return clone(updated), nil
}

func clone(p mortgage.Program) mortgage.Program {
	p.PropertyTypes = slices.Clone(p.PropertyTypes)
	return p
}

func cloneAll(programs []mortgage.Program) []mortgage.Program {
	out := make([]mortgage.Program, len(programs))
	for i, p := range programs {
		out[i] = clone(p)
	}
	return out
}
