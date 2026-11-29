"""In-memory program store.

Readers get an immutable snapshot (a tuple of frozen dataclasses) and never see a half-made change; an update
builds a new tuple and replaces the old one (copy on write).

No lock: the server runs one process with one event loop (see the README), the handlers are `async def`
and `update_terms` contains no `await`, so it runs from start to end without any other request in between.
If the store is ever called from several threads (sync handlers in FastAPI's thread pool, a free-threaded
build), the read-check-replace in `update_terms` needs a `threading.Lock`.
"""

from .domain import Program, TermsUpdate, default_programs, with_terms


class ProgramNotFoundError(LookupError):
    def __init__(self, program_id: str) -> None:
        super().__init__(f"program not found: {program_id}")
        self.program_id = program_id


class ProgramStore:
    def __init__(self, programs: tuple[Program, ...] | None = None) -> None:
        self._programs = default_programs() if programs is None else programs

    def list(self) -> tuple[Program, ...]:
        return self._programs

    def update_terms(self, program_id: str, update: TermsUpdate) -> Program:
        """The updated program. Raises ProgramNotFoundError, or InvalidInput when the new terms break a rule."""
        programs = self._programs
        index = next((i for i, p in enumerate(programs) if p.id == program_id), None)
        if index is None:
            raise ProgramNotFoundError(program_id)
        updated = with_terms(programs[index], update)
        self._programs = (*programs[:index], updated, *programs[index + 1 :])
        return updated
