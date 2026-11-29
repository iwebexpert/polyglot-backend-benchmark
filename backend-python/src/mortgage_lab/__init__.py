"""The Mortgage Lab API in Python: FastAPI for HTTP, Pydantic for the wire contract, `decimal` for money.

- `domain`: the mortgage calculation and its rules, independent of any web framework;
- `store`: the in-memory program store;
- `api`: the HTTP contract, validation, errors, OpenAPI document and routes;
- `main`: the application object that `fastapi run` and `fastapi dev` serve.
"""
