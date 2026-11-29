import asyncio
from decimal import Decimal

import httpx2
import pytest

from mortgage_lab.api import create_app
from mortgage_lab.domain import InvalidInput, TermsUpdate
from mortgage_lab.store import ProgramNotFoundError, ProgramStore


def rate(value: int) -> TermsUpdate:
    return TermsUpdate(annual_rate=Decimal(value))


def test_updates_terms() -> None:
    store = ProgramStore()
    store.update_terms("bank-b", TermsUpdate(annual_rate=Decimal("7.25")))
    assert str(store.list()[1].annual_rate) == "7.25"
    with pytest.raises(ProgramNotFoundError):
        store.update_terms("missing", rate(5))
    with pytest.raises(InvalidInput):
        store.update_terms("bank-b", rate(0))
    assert str(store.list()[1].annual_rate) == "7.25", "a rejected update changes nothing"


def test_a_snapshot_never_changes() -> None:
    store = ProgramStore()
    before = store.list()
    store.update_terms("bank-a", rate(9))
    assert (before[0].annual_rate, store.list()[0].annual_rate) == (Decimal(6), Decimal(9))


@pytest.mark.anyio
async def test_handles_concurrent_reads_and_updates() -> None:
    # One event loop serves every request: interleaved PATCHes and reads must leave a consistent store.
    app = create_app()
    async with httpx2.AsyncClient(transport=httpx2.ASGITransport(app=app), base_url="http://test") as client:

        async def update_then_read(i: int) -> None:
            patch = await client.patch("/api/programs/bank-c", json={"annualRate": str(i % 20 + 1)})
            assert patch.status_code == 200
            programs = await client.get("/api/programs")
            assert [p["id"] for p in programs.json()["programs"]] == ["bank-a", "bank-b", "bank-c"]

        await asyncio.gather(*(update_then_read(i) for i in range(200)))
        final = (await client.get("/api/programs")).json()["programs"][2]["annualRate"]
    assert Decimal(1) <= Decimal(final) <= Decimal(20)


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"
