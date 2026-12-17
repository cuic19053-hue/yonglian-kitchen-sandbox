"""Run the original checks in a fresh output folder, preserving first-round files."""
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import browser_test as previous

if __name__ == "__main__":
    with TemporaryDirectory(dir=previous.ROOT, prefix="r2-chrome-") as tmp:
        previous.OUT = Path(tmp)
        for key in ("TEMP", "TMP", "TMPDIR"):
            os.environ[key] = tmp
        with previous.sync_playwright() as p:
            browser = p.chromium.launch(headless=True, args=["--disable-sync","--disable-background-networking"])
            try:
                previous.verify(browser)
            finally:
                browser.close()
