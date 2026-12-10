"""Interaction smoke test: clicks through the dashboard's main controls.

Exercises: run-cycle, autopilot toggle, modals (broker/AI), inspector
sliders, chat send, tab switches, and exports. Fails on any page error.
"""
import asyncio
import sys

from playwright.async_api import async_playwright

URL = "http://localhost:8080/apex_quant_7_agent_constellation_institutional_office_v4_0.html"

CLICKABLE_IDS = [
    "run-cycle-btn",
    "autopilot-btn",
    "open-broker-modal-btn",
    "close-broker-modal-btn",
    "open-ai-modal-btn",
    "close-ai-modal-btn",
    "news-blackout-btn",
    "reset-killswitch-btn",
    "clear-chart-history-btn",
    "export-json-btn",
    "export-csv-btn",
    "ask-ai-agent-btn",
]

SLIDER_IDS = [
    "insp-prob-slider",
    "insp-atr-slider",
    "insp-rsilow-slider",
    "insp-rsihigh-slider",
    "insp-spread-slider",
]


async def main() -> int:
    page_errors: list[str] = []
    console_errors: list[str] = []

    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        page = await browser.new_page()
        page.on("pageerror", lambda err: page_errors.append(str(err)))
        page.on(
            "console",
            lambda msg: console_errors.append(f"{msg.type}: {msg.text}")
            if msg.type == "error"
            else None,
        )

        await page.goto(URL, wait_until="networkidle", timeout=45000)
        await page.wait_for_timeout(1500)

        # 1. Click every main control that is actually visible
        for el_id in CLICKABLE_IDS:
            btn = page.locator(f"#{el_id}")
            if not await btn.count():
                print(f"  skip {el_id} (missing)")
                continue
            try:
                if not await btn.is_visible():
                    print(f"  skip {el_id} (hidden — expected state)")
                    continue
                await btn.click(timeout=2000)
                await page.wait_for_timeout(250)
            except Exception as exc:  # noqa: BLE001
                page_errors.append(f"click {el_id}: {exc}")

        # 2. Drag each inspector slider
        for sl_id in SLIDER_IDS:
            sl = page.locator(f"#{sl_id}")
            if await sl.count():
                await sl.evaluate(
                    "el => { el.value = Number(el.min || 0) + Math.round((Number(el.max||100)-Number(el.min||0))/2); el.dispatchEvent(new Event('input', {bubbles:true})); }"
                )
                await page.wait_for_timeout(150)

        # 3. Send a chat message
        chat_input = page.locator("#chat-input")
        if await chat_input.count():
            await chat_input.fill("status report")
            await page.press("#chat-input", "Enter")
            await page.wait_for_timeout(800)

        # 4. Switch mobile tabs / presets / filters / overlays (only visible ones)
        for sel in [".mobile-tab-btn", ".preset-btn", ".audit-filter-btn", ".chart-overlay-btn", ".audio-mode-btn", ".quick-prompt-btn"]:
            buttons = page.locator(sel)
            n = await buttons.count()
            for i in range(min(n, 3)):
                btn = buttons.nth(i)
                try:
                    if not await btn.is_visible():
                        print(f"  skip {sel}[{i}] (hidden)")
                        continue
                    await btn.click(timeout=1500)
                    await page.wait_for_timeout(120)
                except Exception as exc:  # noqa: BLE001
                    page_errors.append(f"click {sel}[{i}]: {exc}")

        # 5. Let autopilot timers run briefly if enabled
        await page.wait_for_timeout(2500)
        await browser.close()

    if page_errors:
        print("PAGE ERRORS:")
        for e in page_errors:
            print(f"  {e}")
    if console_errors:
        print("CONSOLE ERRORS:")
        for e in console_errors:
            print(f"  {e}")
    if not page_errors and not console_errors:
        print("PASS: all interactions clean, no errors")
        return 0
    print("FAIL")
    return 1


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
