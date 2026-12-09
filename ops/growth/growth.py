#!/usr/bin/env python3
"""pill.dev growth CLI: snapshot, report, investor-report, check-config, R2 sync.

Standard library only, Python 3.9+. Runs as a script (`python3 -I ops/growth/growth.py`)
or as `growth.growth` inside the package. See README.md.
"""
import importlib.util
import os
import sys

PACKAGE = "pill_growth"


def load():
    """Load this folder as the `pill_growth` package (works under `python3 -I`)."""
    if PACKAGE in sys.modules:
        return sys.modules[PACKAGE]
    here = os.path.dirname(os.path.abspath(__file__))
    spec = importlib.util.spec_from_file_location(
        PACKAGE, os.path.join(here, "__init__.py"), submodule_search_locations=[here])
    mod = importlib.util.module_from_spec(spec)
    sys.modules[PACKAGE] = mod
    spec.loader.exec_module(mod)
    return mod


def main(argv=None):
    if __package__:
        from . import cli
    else:
        load()
        import importlib
        cli = importlib.import_module(PACKAGE + ".cli")
    return cli.main(argv)


if __name__ == "__main__":
    sys.exit(main())
