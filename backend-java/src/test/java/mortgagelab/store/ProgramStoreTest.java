package mortgagelab.store;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.math.BigDecimal;
import java.util.concurrent.Executors;
import mortgagelab.domain.TermsUpdate;
import org.junit.jupiter.api.Test;

class ProgramStoreTest {
  private static TermsUpdate rate(String value) {
    return new TermsUpdate(new BigDecimal(value), null);
  }

  @Test
  void updatesTerms() {
    var store = new ProgramStore();

    assertInstanceOf(UpdateResult.Updated.class, store.updateTerms("bank-b", rate("7.25")));
    assertEquals("7.25", store.list().get(1).annualRate().toPlainString());

    assertEquals(new UpdateResult.NotFound(), store.updateTerms("missing", rate("5")));
    assertInstanceOf(UpdateResult.Invalid.class, store.updateTerms("bank-b", rate("0")));
    assertEquals(
        "7.25",
        store.list().get(1).annualRate().toPlainString(),
        "a rejected update changes nothing");
  }

  @Test
  void handlesConcurrentReadsAndUpdates() {
    var store = new ProgramStore();
    try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
      for (var i = 0; i < 1000; i++) {
        var update = rate(String.valueOf(i % 20 + 1));
        executor.submit(() -> {
          store.updateTerms("bank-c", update);
          return store.list();
        });
      }
    }
    var rate = store.list().get(2).annualRate().intValueExact();
    assertTrue(rate >= 1 && rate <= 20, "rate " + rate);
  }
}
