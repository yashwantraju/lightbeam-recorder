# Lightbeam Recorder IDE

**Manifest V3 Chrome Side Panel Recorder & Script IDE** for engineering teams.

Record real multi-step browser flows, edit scripts in an embedded code IDE with live linting & autocomplete, replay directly in the active tab, and export to:

- **Lightbeam** (`flow.js`) — for [lightbeam](https://github.com/yashwantraju/lightbeam) performance testing
- **Playwright Test** (`flow.spec.ts`) — standard `@playwright/test` (`test.step`, `page.locator`)
- **WebPageTest** (`flow.wpt`) — classic WPT `setEventName` / `navigate` / `clickAndWait` / `setValue`

---

## Features

- **Persistent Side Panel UI** — stays open across page reloads and multi-page navigations.
- **Smart Selector Engine** — skips obfuscated/minified CSS classes and prioritizes `data-testid` (or custom test attributes), stable `#id`, `aria-label`/`name`/`title`/`placeholder`, and minimal CSS paths.
- **Three Layout Modes** — `Split` (Timeline + IDE), `Steps` (Timeline only), and `Code` (full-height IDE).
- **Embedded Script IDE** — line numbers, `Tab` indent, `Ctrl+Space` autocomplete, live syntax/command validation, and **Replay** from edited code.
- **Configurable Settings (`⚙`)** — default export format, selector priority, custom test attribute, `Enter`/`Escape` capture, and WPT `clickAndWait` toggle.

---

## Install (Load Unpacked)

1. Open `chrome://extensions` in Google Chrome.
2. Enable **Developer mode** (top right).
3. Click **Load unpacked** and select this `lightbeam-recorder` folder.
4. Click the **Lightbeam Recorder** toolbar icon to open the Side Panel.

---

## Usage

1. Click **● Record** and interact with your app (clicks, form fills, navigations).
2. Use **+ Step** to group actions into named steps.
3. Switch to **Code** (or **Split**) to inspect or edit the generated script.
4. Click **▶ Replay** to verify the script works in your active tab.
5. Click **Save** to download `flow.js`, `flow.spec.ts`, or `flow.wpt`, or **CLI** to copy the run command:
   ```bash
   # Lightbeam
   lightbeam run flow.js --repeat-view --json report.json --html report.html

   # Playwright
   npx playwright test flow.spec.ts
   ```
