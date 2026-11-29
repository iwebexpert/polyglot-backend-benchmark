package mortgagelab.store

import mortgagelab.domain.TermsUpdate
import org.junit.jupiter.api.Test
import java.math.BigDecimal
import java.util.concurrent.Executors
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertTrue

class ProgramStoreTest {
    @Test
    fun `updates terms`() {
        val store = ProgramStore()

        assertIs<UpdateResult.Updated>(store.updateTerms("bank-b", TermsUpdate(annualRate = BigDecimal("7.25"))))
        assertEquals("7.25", store.list()[1].annualRate.toPlainString())

        assertEquals(UpdateResult.NotFound, store.updateTerms("missing", TermsUpdate(annualRate = BigDecimal("5"))))
        assertIs<UpdateResult.Invalid>(store.updateTerms("bank-b", TermsUpdate(annualRate = BigDecimal.ZERO)))
        assertEquals("7.25", store.list()[1].annualRate.toPlainString()) // a rejected update changes nothing
    }

    @Test
    fun `handles concurrent reads and updates`() {
        val store = ProgramStore()
        Executors.newVirtualThreadPerTaskExecutor().use { executor ->
            repeat(1000) { i ->
                executor.submit {
                    store.updateTerms("bank-c", TermsUpdate(annualRate = (i % 20 + 1).toBigDecimal()))
                    store.list()
                }
            }
        }
        assertTrue(store.list()[2].annualRate.toInt() in 1..20)
    }
}
