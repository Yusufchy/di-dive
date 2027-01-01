# DI Dive: findings from real use after Batch C (Claude Code, 2 January 2027)

Checked: `FIX-REPORT-2027-01-C.md` read, and `npm run test:unit` re-run here: 2,389 tests, 2,389 pass. The real-Windows acceptance suite was not re-run (it takes over the desktop).

## 1. False `TARGET_MISMATCH` on the real Antigravity chat input

- `desktop_find_elements` returned `ComboBox "Message input"` (`editableInput: true`) in `Antigravity`, window "Super app".
- `desktop_smart_paste({hwnd, ref, text})` refused: hit test failed on all 9 points and found `Document ""` in the same window. No input was sent.
- The input was visible and uncovered. The same paste without `ref` reached it (`pasteVerified: false`).
- The Electron fixture in the report passes, so the real app differs. Likely cause: `AutomationElement.FromPoint` returns the Chromium render Document until deeper accessibility is awake. Please wake it or walk down from the Document to the deepest element at the point before refusing, and add the real Antigravity window to the acceptance checks.

## 2. DI Dive paused globally again

- Minutes later `desktop_invoke` failed with `DI Drive is currently PAUSED (sensitive_window:payment_checkout)`.
- Earlier batches describe a payment window as refusing only that call. Please find which path still latches a global pause, and on which window title. Do not weaken the protection of real payment windows.
- Claude did not resume it: resume is for the owner only.

## 3. The owner's name is spelled wrong (owner instruction, 2 January 2027)

The only correct spelling is **Yusuf Chowdury** (no "h" after the "d"). Replace "Chowdhury" for this person:

- This repository: `CODE_OF_CONDUCT.md`, `CONTRIBUTING.md`, `LICENSE`, `README.md` (2), `SECURITY.md`, `package.json`, `packaging/winget/DigitalIntelligenceReview.DIDive.locale.en-US.yaml`.
- Live page `https://digitalintelligence.review/didive`: 6 places (byline, author card, JSON-LD). Fix the source in the DIR website repository and deploy it the usual way.

**Owner approved (2 January): fix the 6 places on the live `/didive` page and deploy that fix**, on top of the site's latest released state, changing nothing else.

Do not commit, push or release DI Dive without the owner's approval. Reply NAME-FIXED when done.

## 5. Before the global release: host dispatch skips all permission prompts

`src/antigravity-host.js` (`dispatchViaAgyStream`, about line 417) starts `agy` with `--dangerously-skip-permissions`, and the hub's ask routes send prompts to it. Anyone using the Ask box therefore runs an agent with no permission prompts. Make asking the default, make skipping an explicit, clearly warned opt-in that is off, and check the other host adapters for the same pattern.

## 4. The MCP server still appears as "di-drive" (owner, 2 January 2027)

The product is **DI Dive**, but MCP lists, configs and the connector show `di-drive`. The owner wants "DI Dive". Do the rename as written in `RENAME-PROMPT-2027-01-02.md`, before the next release.
