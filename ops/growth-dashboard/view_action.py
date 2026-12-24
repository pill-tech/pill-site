# /// script
# requires-python = ">=3.9"
# ///
"""The script of each Growth and Links View action (see views.py). Its environment names
the checkout and the action:

    GROWTH_DASHBOARD=/path/to/pill-site/ops/growth-dashboard
    GROWTH_ACTION=growth_overview | growth_sync | link_stats | links_sync
"""
import os
import runpy
import sys

sys.dont_write_bytecode = True   # leave no cache in the checkout
sys.argv = ["views.py", os.environ["GROWTH_ACTION"]]
runpy.run_path(os.path.join(os.environ["GROWTH_DASHBOARD"], "views.py"), run_name="__main__")
