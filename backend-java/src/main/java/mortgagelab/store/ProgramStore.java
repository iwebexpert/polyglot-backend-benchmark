package mortgagelab.store;

import java.util.List;
import java.util.concurrent.locks.ReadWriteLock;
import java.util.concurrent.locks.ReentrantReadWriteLock;
import mortgagelab.domain.BankProgram;
import mortgagelab.domain.Mortgage;
import mortgagelab.domain.TermsUpdate;
import mortgagelab.domain.Validated;
import org.springframework.stereotype.Component;

/**
 * In-memory program store, safe for concurrent requests. Programs and the list are immutable, so
 * readers share them without copying.
 */
@Component
public class ProgramStore {
  private final ReadWriteLock lock = new ReentrantReadWriteLock();
  private List<BankProgram> programs = Mortgage.DEFAULT_PROGRAMS;

  public List<BankProgram> list() {
    lock.readLock().lock();
    try {
      return programs;
    } finally {
      lock.readLock().unlock();
    }
  }

  /** Reads, validates and writes under one lock, so concurrent updates are never lost. */
  public UpdateResult updateTerms(String id, TermsUpdate update) {
    lock.writeLock().lock();
    try {
      var program = programs.stream().filter(p -> p.id().equals(id)).findFirst();
      if (program.isEmpty()) {
        return new UpdateResult.NotFound();
      }
      return switch (program.get().withTerms(update)) {
        case Validated.Invalid<BankProgram>(var errors) -> new UpdateResult.Invalid(errors);
        case Validated.Valid<BankProgram>(var updated) -> {
          programs = programs.stream().map(p -> p.id().equals(id) ? updated : p).toList();
          yield new UpdateResult.Updated(updated);
        }
      };
    } finally {
      lock.writeLock().unlock();
    }
  }
}
