package store

import (
	"errors"
	"sync"
	"testing"

	"github.com/shopspring/decimal"

	"mortgage-lab/internal/mortgage"
)

func TestUpdateTerms(t *testing.T) {
	s := NewPrograms(mortgage.DefaultPrograms())

	rate := decimal.RequireFromString("7.25")
	if _, err := s.UpdateTerms("bank-b", mortgage.TermsUpdate{AnnualRate: &rate}); err != nil {
		t.Fatal(err)
	}
	if got := s.List()[1].AnnualRate; !got.Equal(rate) {
		t.Errorf("stored rate = %s, want %s", got, rate)
	}

	if _, err := s.UpdateTerms("missing", mortgage.TermsUpdate{AnnualRate: &rate}); !errors.Is(err, ErrNotFound) {
		t.Errorf("err = %v, want ErrNotFound", err)
	}

	zero := decimal.Zero
	if _, err := s.UpdateTerms("bank-b", mortgage.TermsUpdate{AnnualRate: &zero}); err == nil {
		t.Error("expected a validation error")
	}
	if got := s.List()[1].AnnualRate; !got.Equal(rate) {
		t.Errorf("a rejected update changed the rate to %s", got)
	}
}

func TestListReturnsCopies(t *testing.T) {
	s := NewPrograms(mortgage.DefaultPrograms())
	list := s.List()
	list[0].Name = "changed"
	list[0].PropertyTypes[0] = mortgage.Secondary

	if p := s.List()[0]; p.Name != "Bank A" || p.PropertyTypes[0] != mortgage.NewBuilding {
		t.Errorf("store was modified through a returned value: %+v", p)
	}
}

// Run with -race: concurrent reads and read-modify-write updates must be safe.
func TestConcurrentAccess(t *testing.T) {
	s := NewPrograms(mortgage.DefaultPrograms())
	var wg sync.WaitGroup
	for i := range 50 {
		wg.Go(func() {
			rate := decimal.NewFromInt(int64(i%20 + 1))
			if _, err := s.UpdateTerms("bank-c", mortgage.TermsUpdate{AnnualRate: &rate}); err != nil {
				t.Error(err)
			}
		})
		wg.Go(func() { _ = s.List() })
	}
	wg.Wait()
}
