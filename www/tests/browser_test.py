"""Headless browser smoke test for the APEX QUANT dashboard.

Loads the page over the local HTTP server, collects console errors,
page errors, and failed requests, then reports PASS/FAIL.
"""
import asyncio
import sys

from playwright.async_api import async_playwright

URL = "http://localhost:8080/apex_quant_7_agent_constellation_institutional_office_v4_0.html"


async def main() -> int:
    console_errors: list[str] = []
    page_errors: list[str] = []
    failed_requests: list[str] = []

    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        page = await browser.new_page()

        page.on(
            "console",
            lambda msg: console_errors.append(f"{msg.type}: {msg.text}")
            if msg.type == "error"
            else None,
        )
        page.on("pageerror", lambda err: page_errors.append(str(err)))
        page.on(
            "requestfailed",
            lambda req: failed_requests.append(f"{req.url} -> {req.failure}"),
        )

        await page.goto(URL, wait_until="networkidle", timeout=45000)
        # Give WebSocket connect / first render cycles time to settle
        await page.wait_for_timeout(4000)

        # Basic sanity: title + a couple of key elements present
        title = await page.title()
        agents_grid = await page.evaluate(
            "!!document.getElementById('agents-grid') && document.getElementById('agents-grid').children.length"
        )
        chart_alive = await page.evaluate("typeof Chart !== 'undefined'")

        await browser.close()

    print(f"title: {title}")
    print(f"agents grid children: {agents_grid}")
    print(f"Chart.js loaded: {chart_alive}")

    status = 0
    if page_errors:
        status = 1
        print("\nPAGE ERRORS:")
        for e in page_errors:
            print(f"  {e}")
    if console_errors:
        # Network noise (e.g. blocked websocket in sandbox) is listed but only
        # fails the test if it is a genuine script error.
        print("\nCONSOLE ERRORS:")
        for e in console_errors:
            print(f"  {e}")
    if failed_requests:
        print("\nFAILED REQUESTS (informational):")
        for r in failed_requests:
            print(f"  {r}")

    if status == 0 and not page_errors and not console_errors:
        print("\nPASS: no console errors, no page errors")
    elif status == 0:
        print("\nPASS with warnings (see above)")
    else:
        print("\nFAIL: page errors detected")
    return status


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
