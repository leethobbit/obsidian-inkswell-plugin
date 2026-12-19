# README screenshot shot-list

Capture from a **scratch copy** of `examples/sample-vault` ("The Lamplighter's
Archive"), never the committed vault itself (opening it rewrites
`workspace.json` and `data.json`) and never `dev-vault` (test fixtures).

| Asset | Shot |
|-------|------|
| `hero.gif` | 8 stills in rail order, so the highlight steps down: Home (book focused, scene selected) → Plan Beats → Plan Grid → Write (scene 02 scrolled to its markers, Codex side tab) → Revise Revision log → Publish Compile → Codex (Mara Vance) → Track. 3 s on the first frame, 2.5 s on the rest. |
| `home.png` | Same as hero frame 1: the book focused (cover card, logline, progress), series strip, scene tree, scene 02 in the details pane. |
| `plan.png` | Structure → Tree: Act › Chapter › Scene with per-chapter targets and bars. Not in the GIF (it shows Beats + Grid). The Board leaves half the frame empty with 8 scenes. |
| `write.png` | Same as hero frame 4: scene 02 scrolled to its three markers, Codex side tab. No sprint: the toolbar shows raw seconds (`1497s`). |
| `revise.png` | Audit → Story-level checklist expanded (others collapsed). The character-arc grid is a strip of tiny squares with one tracked character. |
| `publish.png` | Same as hero frame 6: Compile. Launch shows all-OVERDUE dates from the sample's release date. |
| `codex.png` | The Lattice: category list + a nested location (Inside: Aszmar, aliases, scope). "Appears in" sits ~1,300 px down every profile and the whole panel scrolls together, so linked scenes can't share a frame with the list. |
| `track.png` | Same as hero frame 8: totals, drafts, history chart + heatmap, pace, goal rings, sprints. |
| `release.png` | Publish → Release with the Lamplighter's Archive made a serial (see below): next-release card with Copy for posting, buffer, 2/6, one chapter edited since posting, four not posted. "Schedule and status" and "Posted" stay collapsed: opening Posted overflows 950 px and cuts the last row. Captured 2026-12-18 on 1.29.0. |

## Serial state for `release.png` (2026-12-18)

The scratch vault's book becomes a serial; the novel state is backed up in
`X:\claude\sandbox\inkswell-readme-vault-pre-serial-2026-12-18`.
`node X:\claude\sandbox\inkswell-readme-tools\make-serial.mjs <vault>` writes it
with Obsidian closed on that vault:

- Both drafts' index notes: `inkswell.form: serial`, `serial: {status: ongoing, schedule: {days: [fri]}, plannedChapters: 6}`.
- Scenes 01–03 `final` and posted (01–02 on 2026-12-04, 03 on 2026-12-11), each with a real `postedHash`; scene 02's hash is of its body minus the last paragraph, so chapter One shows as edited since posting.
- 04–06 `written` (the 2-chapter buffer), 07 `draft`, 08 `outlined`.

Dates are relative to a Friday capture (Dec 18): a retake on another day needs the posted dates moved so the next release is today or later.
`setup-window.js` in the same folder sets zoom 1.25 and 1500×950. Open Publish
and pick the **Release** tab (no command opens it directly).

## Capture recipe (hero.gif, 2026-12-16)

GitHub shows README images at most ~888 px wide, so legibility depends on the
**CSS width the UI is laid out at**, not on pixel count. The June GIF was laid
out at 1704 px and shrank to about half size. Lay out at 1200×760 CSS px.

1. Copy the sample vault to `X:\claude\sandbox\inkswell-readme-vault`, then
   `INKSWELL_VAULT=<that path> node esbuild.config.mjs production`.
2. Prep the copy: shift `writingLog.daily` keys and sprint starts so the log
   ends yesterday; move the project `deadline` forward; unwrap the
   hard-wrapped scene prose (Live Preview shows the source line breaks).
3. Open it (`ipcRenderer.sendSync('vault-open', path, false)` from another
   vault), trust it, then target it as `obsidian vault=inkswell-readme-vault …`
   so a focus change can't redirect evals.
4. Window: `webFrame.setZoomFactor(1.25)` + `setBounds` 1500×950 → 1200×760
   CSS. Collapse both sidebars, close other tabs, `showViewHeader` off, Sync
   core plugin off, Inkswell `showHelpHints` off. Dismiss notices.
5. `obsidian vault=… dev:screenshot path=…` per frame (works unfocused after
   `webContents.setBackgroundThrottling(false)`).
6. Assemble with Pillow at native 1500 px: per-frame median-cut palette,
   `optimize=True`, `loop=0` (≈550 KiB). Downscaling to 1200 made it bigger.

Craft: leave a sliver of Obsidian (tab bar + ribbon); default dark theme.
