"""Exports the OpenAPI document: `python -m mortgage_lab openapi [file]` (standard output without a file)."""

import sys
from pathlib import Path

from .api import create_app


def main(args: list[str]) -> int:
    if not args or args[0] != "openapi" or len(args) > 2:
        print("usage: python -m mortgage_lab openapi [file]", file=sys.stderr)
        return 2
    document = create_app().openapi_json()
    if len(args) == 2:
        Path(args[1]).write_text(document, encoding="utf-8")
    else:
        sys.stdout.write(document)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
