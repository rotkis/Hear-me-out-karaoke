"""Mede o custo por decisao da demo no navegador (log-Mel em JS + inferencia ONNX).

Uso:
    uv run --with playwright python measure_latency.py

Sobe um http.server local (a pagina precisa de HTTP, nao abre por file://), abre no Chromium,
clica em "Medir latencia" e imprime o JSON com mediana e p95. Nada e gravado em disco.
"""

import json
import os
import pathlib
import subprocess
import sys
import time

from playwright.sync_api import sync_playwright

PORT = 8013
ROOT = pathlib.Path(__file__).resolve().parent


def main() -> int:
    srv = subprocess.Popen(
        [sys.executable, "-m", "http.server", str(PORT), "--bind", "127.0.0.1"],
        cwd=ROOT,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    time.sleep(1.0)
    try:
        with sync_playwright() as p:
            # usa o Chromium do sistema se o build do Playwright nao estiver no cache
            binario = os.environ.get("CHROME_BIN", "/usr/bin/chromium")
            browser = p.chromium.launch(executable_path=binario) if os.path.exists(binario) else p.chromium.launch()
            page = browser.new_page()
            page.goto(f"http://127.0.0.1:{PORT}/index.html")
            page.wait_for_function(
                "() => !document.getElementById('btnLat').disabled", timeout=90_000
            )
            page.click("#btnLat")
            page.wait_for_function(
                "() => window.__latency !== undefined", timeout=180_000
            )
            out = page.evaluate("window.__latency")
            browser.close()
    finally:
        srv.terminate()
        srv.wait(timeout=5)
    print(json.dumps(out, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
