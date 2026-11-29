package mortgagelab.store

import mortgagelab.domain.BankProgram
import mortgagelab.domain.DEFAULT_PROGRAMS
import mortgagelab.domain.FieldError
import mortgagelab.domain.TermsUpdate
import mortgagelab.domain.Validated
import mortgagelab.domain.withTerms
import org.springframework.stereotype.Component
import java.util.concurrent.locks.ReentrantReadWriteLock
import kotlin.concurrent.read
import kotlin.concurrent.write

sealed interface UpdateResult {
    data class Updated(val program: BankProgram) : UpdateResult

    data class Invalid(val errors: List<FieldError>) : UpdateResult

    data object NotFound : UpdateResult
}

/**
 * In-memory program store, safe for concurrent requests. Programs are immutable data classes, so
 * readers share them without copying.
 */
@Component
class ProgramStore {
    private val lock = ReentrantReadWriteLock()
    private var programs: List<BankProgram> = DEFAULT_PROGRAMS

    fun list(): List<BankProgram> = lock.read { programs }

    /** Reads, validates and writes under one lock, so concurrent updates are never lost. */
    fun updateTerms(id: String, update: TermsUpdate): UpdateResult =
        lock.write {
            val program = programs.find { it.id == id } ?: return UpdateResult.NotFound
            when (val result = program.withTerms(update)) {
                is Validated.Invalid -> UpdateResult.Invalid(result.errors)
                is Validated.Valid -> {
                    programs = programs.map { if (it.id == id) result.value else it }
                    UpdateResult.Updated(result.value)
                }
            }
        }
}
