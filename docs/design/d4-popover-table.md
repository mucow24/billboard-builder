# D4: popovers, before and after

A dated design record: its step, decision and review ids are those of the plan to A, which is in `docs/reviews/` at commit 388f439.

Approved, and built in step D4 (`4703633`, `14919cf`, `892e020`, with the fixes of PR 8's review
round). The planning session's six answers to the open questions are at the end; where an answer
changed a "Proposed" cell, the cell says what was built and names the answer. The contract test
(`popoverContract.test.tsx`) asserts the "Proposed" column of every table below.

Read from branch `claude/plan-a-08-ui` at `8bc91d2` (PR 8: D8, D1, D2, D5 and D3 done).
Every "Today" cell is read from the code, not from the app; line numbers are on that commit.
Where `UI/U6`'s design and its Attack verdict disagree, the verdict is followed.

## The five popovers

| # | Popover | Files | Today's machinery |
| --- | --- | --- | --- |
| 1 | Toolbar menus: Canvas and Export | `Toolbar.tsx`, panels in `ToolbarMenus.tsx` | dismiss handler (pointerdown, keydown, keyup) |
| 2 | Canvas menu flyouts: Load, Save, Size | `ToolbarMenus.tsx:92-134` (`ToolbarSubmenu`) | hover timer |
| 3 | Colour panel: portaled (`default`, `compact`: Fill, Stroke, gradient stops) and inline (`menu-item`: Canvas > Color) | `ColorPickerControl.tsx` | dismiss handler, portal, hover timer |
| 4 | Add generator popup | `ToolPalette.tsx` | dismiss handler |
| 5 | Font menu and its weight submenu | `FontFamilyPicker.tsx`, `FontMenu.tsx`, `FontWeightSubmenu.tsx`, `useFontMenuFocus.ts`, `useFontMenuPlacement.ts`, `useSubmenuHoverIntent.ts` | dismiss handler (pointerdown) and blur handler, two portals, hover timer |

That is the plan's five dismiss handlers, three portals and three hover timers. The favourites sort
menu is gone (D8 made it a native select), so it has no table.

The same twelve rows are used in every table. "Inside" in the Proposed column means the
popover's anchor (its trigger; for the font picker, the whole control with Previous and Next),
its panel, and every popover opened from inside it, wherever those are drawn.

Mark: **CHANGED** where the proposed behaviour differs from today.

## 1. Toolbar menus (Canvas, Export)

| Row | Today (evidence) | Proposed | |
| --- | --- | --- | --- |
| Tab on the trigger, menu open | The menu closes and focus goes to the next toolbar control; keyboard users cannot enter it. The keydown rule closes on any Tab whose target is not inside the menu, and the trigger is excluded from "inside" (`Toolbar.tsx:167-173`, `:185-187`). Pinned by `Toolbar.test.tsx:537-538`. | Focus goes to the menu's first item; the menu stays open. | **CHANGED** (known bug 1) |
| Tab inside the menu, and past its last stop | Browser order through items, open flyouts, the Size boxes and the colour control. Tab off the last stop moves focus out and the keyup check closes the menu (`Toolbar.tsx:183-184`, `:190-194`; `Toolbar.test.tsx:541-555`). | Same. Tab on the last stop closes and focus goes to the first tabbable after the trigger outside the panel, which is where the browser puts it. | |
| Shift+Tab | From the first item focus lands on the trigger and keyup closes the menu, since the trigger is not "inside" (`:170`, `:191`). From the trigger: closes on keydown (`:185`). | Same: on the first stop, closes and focuses the trigger; on the trigger, focus leaves and it closes. | |
| Escape | Document capture keydown, `preventDefault`, closes, focus to the trigger on the next frame, wherever focus is (`:175-181`). | Same, through the Escape stack: focus to the trigger wherever it is, the body included. | |
| Escape with a nested popover open | Canvas menu with the colour panel or a Load/Save/Size flyout open: everything closes at once, focus to the Canvas trigger. Both capture listeners fire (`Toolbar.tsx:176-180`, `ColorPickerControl.tsx:116-121`); flyouts have no key handler and unmount with the menu. | Escape closes the innermost popover the keyboard is in (focus inside it or on its trigger; with focus on the body, the one last pressed in), and focus goes to that popover's trigger. A flyout or colour panel opened only by hover, with focus still elsewhere in the Canvas menu, is not that popover: the Canvas menu closes whole, as today. | **CHANGED** |
| Click outside | A press outside the whole `<header>` closes (`:142-156`, root at `:220`). The header holds the inspector (`:424-456`), so a press on the inspector, the canvas name, Undo or any toolbar button leaves the menu open. | A press outside the inside set closes, without moving focus; the press still reaches its target. A press on the inspector or another toolbar control closes the menu. | **CHANGED** (U6's intended change) |
| Focus leaving (blur) | Only Tab is watched (`:183-194`). Focus moved by a click elsewhere in the header (canvas name, an inspector field) or by code leaves the menu open. | Focus moving to an element outside the inside set closes it, without moving focus. Focus that goes nowhere (`relatedTarget` null: window blur, a press on something unfocusable) keeps it open. | **CHANGED** |
| Pointer leaving / hovering a trigger | No hover opening or closing. Hovering Export only drives the export-bounds cue, which is hover or focus or open (`:136-138`, `:240-243`). | Same. | |
| Re-clicking the trigger | Toggles closed (`:204-206`). Closing Export by click blurs its trigger so the cue clears (`:235-237`). | Same. | |
| Opening a sibling popover | Canvas and Export share an openMenu state (`:129`): a click on one trigger swaps them. The generator popup is outside the header, so pressing its trigger closes the menu. A colour or font popover opened in the inspector leaves the menu open beside it, and one Escape then closes both. | Each menu owns its popover; the press on the other trigger is an outside press, so the visible swap is the same. Opening an inspector popover closes the menu (by the press, or by focus leaving). | **CHANGED** (inspector part) |
| Opening by keyboard | Enter or Space opens; focus stays on the trigger (`:231`, `:280`). | Same; Tab then enters (first row). | |
| Choosing an item | Closes first, then acts (`:212-217`); focus falls to the body as the item unmounts. | Closes first, then acts. A choice from the keyboard (Enter or Space) in the Canvas menu gives the focus to the Canvas trigger; in Export it does not, so the export-bounds cue does not stay lit (answer 5). By pointer: same. | **CHANGED** (Canvas, keyboard) |

## 2. Canvas menu flyouts (Load, Save, Size)

| Row | Today (evidence) | Proposed | |
| --- | --- | --- | --- |
| Tab on the trigger, flyout open | Focus enters the flyout's first item; its panel follows the trigger in the DOM (`ToolbarMenus.tsx:113-131`). Reachable only after a mouse press today, because the Canvas menu cannot be entered by Tab. | Same. | |
| Tab inside the flyout, and past its last stop | Browser order. Past the last item focus goes to the next Canvas menu item (Save after Load, Revert after Save) and the flyout stays open until the pointer leaves it or the Canvas menu closes; no focus rule. Size's last stop, "Canvas height", is the Canvas menu's last, so Tab leaves the menu and both close (`Toolbar.test.tsx:541-555`). | Tab on the last stop closes the flyout; focus goes to the next Canvas menu item. Size: leaves the Canvas menu, both close as today. | **CHANGED** (Load, Save) |
| Shift+Tab | From the first item to the flyout's trigger; the flyout stays open. | On the first stop: closes the flyout, focus on its trigger. On the trigger: focus leaves the flyout, it closes. | **CHANGED** |
| Escape | No handler of its own: the Canvas menu's Escape closes everything, focus to the Canvas trigger (`Toolbar.tsx:175-181`). | Focus in the flyout or on its trigger: the flyout alone closes, focus to its trigger, the Canvas menu stays. Flyout opened only by hover, focus elsewhere: the Canvas menu closes, as today. | **CHANGED** |
| Escape with a nested popover open | Not applicable: nothing opens from inside a flyout. | Not applicable. | |
| Click outside | No rule of its own: closes only with the Canvas menu, or on pointer leave. A press elsewhere in the Canvas menu leaves it open. | A press outside its trigger and panel closes it. | **CHANGED** (minor) |
| Focus leaving (blur) | Never closes on focus leaving. | Focus moving outside its trigger and panel closes it. | **CHANGED** |
| Pointer leaving / hovering a trigger | Opens at once when the pointer enters trigger or panel; closes 250 ms after it leaves, also while focus is in it, e.g. typing in a Size box (`ToolbarMenus.tsx:103-111`). Moving from Load to Save shows both for up to 250 ms. | Opens at once when no sibling is open. While a sibling (Load, Save, Color, Size) is open, it switches after the 250 ms delay, so the pointer can cross items on its way into the open one, as the font weight submenu does. Closes 250 ms after the pointer leaves, unless focus is inside its panel. | **CHANGED** |
| Re-clicking the trigger | A click only opens, never closes (`:117`). | Same. | |
| Opening a sibling popover | Siblings are independent: each closes only on its own pointer leave, so two can be open at once. | At most one open flyout per menu: opening one closes the other (at once by press or keyboard, after the hover delay by pointer). | **CHANGED** |
| Opening by keyboard | Enter or Space opens (`:117`); focus stays on the trigger. | Same. | |
| Choosing an item | Load and Save items use the Canvas menu's handler: the menu closes, then acts. Size presets close nothing (`:215-219`, `:252-258`). | Same; a Load or Save item chosen from the keyboard gives the focus to the Canvas trigger, as every Canvas menu item does (answer 5). | **CHANGED** (keyboard) |

## 3. Colour panel

"Portaled" is the `default` and `compact` variants in the inspector (drawn at the end of `body`,
`ColorPickerControl.tsx:389`). "Inline" is the `menu-item` variant in the Canvas menu, drawn after
its trigger (`:99-101`). Tab stops in the panel today: the wheel (the library sets `tabIndex=0`
and handles no keys, `@uiw/react-drag-event-interactive/esm/index.js:72`), hex, hue, saturation,
lightness, alpha.

| Row | Today (evidence) | Proposed | |
| --- | --- | --- | --- |
| Tab on the trigger, panel open | Portaled: focus goes to the next inspector control; the panel is skipped and stays open with nothing to close it but a press or Escape. Inline: focus enters the panel. | Both: focus goes to the panel's first stop. A portaled panel sits in the Tab order right after its trigger. | **CHANGED** (portaled) |
| Tab inside the panel, and past its last stop | Tab from the hex box closes the panel: its blur commits and closes (`:279`), and focus falls to the body. With the inline panel, the Canvas menu's keyup then closes the Canvas menu too (`Toolbar.tsx:190-194`). Tab from alpha: portaled, to whatever follows in `body`, panel stays open; inline, to Size, panel stays open until the pointer leaves. | The hex box's blur commits and does not close. Tab walks the hex box and the four sliders; the wheel is no Tab stop (answer 3). Tab on alpha closes the panel; focus goes to the first tabbable after the trigger (portaled: the next inspector control; inline: Size, and the Canvas menu stays open). | **CHANGED** (known bug 2) |
| Shift+Tab | From the hex box: closes (blur). From the wheel: portaled, to the element before the portal in `body`, panel stays open; inline, to the Color item, stays open. From a portaled trigger: to the previous control, stays open. | On the first stop: closes, focus on the trigger. On the trigger: focus leaves, it closes. | **CHANGED** |
| Escape | Closes wherever focus is: on the trigger, on the body after a wheel press, inside the panel (document capture `:116-121` skips the panel; the panel's own handler `:253-258`; the hex box restores its draft first, `:289-294`); `preventDefault` in each. Focus: stays on the trigger or the body; from inside the panel it falls to the body. A picker disabled while open takes no Escape (`:124-127`). | Closes; the hex draft is restored by a before-close hook. Focus inside the panel or on the trigger goes to the trigger; focus on the body (after a press on the wheel) stays there (answer 2). Disabled while open: still takes no Escape. | **CHANGED** (focus from inside) |
| Escape with a nested popover open | The inline panel is itself nested in the Canvas menu: Escape closes the panel and the menu together, focus to the Canvas trigger. | When the keyboard is in the panel (focus inside it or on the Color item, or a press on it with focus on the body, as in `editor.keyboard-routing.spec.ts:194-214`), only the panel closes, focus to the Color item, the Canvas menu stays. Opened only by hover with focus elsewhere in the Canvas menu: the menu closes whole, as today. | **CHANGED** |
| Click outside | A press outside the control (trigger, and the inline panel inside it) and the panel closes, without moving focus (`:104-109`); also while disabled (`:123`). | Same. | |
| Focus leaving (blur) | Only the hex box's blur closes, wherever focus goes, even into the panel (`:279`). So a press on a slider, or on the wheel (whose library blurs the focused element on press, `@uiw/react-drag-event-interactive/esm/index.js:57-59`), after typing in the hex box closes the panel. Focus leaving from any other stop closes nothing. | The hex box's blur only commits. Focus moving to an element outside the inside set closes the panel, without moving focus. Focus that goes nowhere (a wheel press, window blur) keeps it open. | **CHANGED** (known bug 2) |
| Pointer leaving / hovering a trigger | Inline: opens when the pointer enters the control, closes 250 ms after it leaves, also while focus is in the hex box (`:187-193`). Portaled: no hover. | Same timing, except that it does not close while focus is inside the panel, and switching from an open Load, Save or Size flyout waits the delay (table 2). | **CHANGED** (inline) |
| Re-clicking the trigger | Portaled: toggles (`:210`). Inline: a click only opens, never closes (`:210`). | Same. | |
| Opening a sibling popover | Pressing another colour trigger or the font trigger is an outside press: this one closes. Moving to another trigger by keyboard and opening it leaves this one open too. | By press: same. By keyboard: this one closed when focus left it. | **CHANGED** (keyboard) |
| Opening by keyboard | Enter or Space opens; focus stays on the trigger, and a portaled panel cannot then be reached by Tab. | Focus goes to the hex box (U6). Opening by pointer leaves focus on the trigger, as today. | **CHANGED** |
| Choosing (committing a colour) | Enter in the hex box commits and closes (`:285-288`); focus falls to the body. Wheel and slider changes apply live, one undo step per press (`:262`, `:309`). | Enter commits and closes; focus to the trigger. Wheel and sliders: same. | **CHANGED** (focus only) |

## 4. Add generator popup

| Row | Today (evidence) | Proposed | |
| --- | --- | --- | --- |
| Tab on the trigger, popup open | Focus enters the first generator; the popup follows the trigger in the DOM (`ToolPalette.tsx:148-169`). | Same. | |
| Tab inside the popup, and past its last stop | Browser order. Past the last generator focus leaves the palette and the popup stays open: only a press and Escape are watched (`:73-95`). | Tab on the last stop closes; focus goes where the browser puts it. | **CHANGED** |
| Shift+Tab | From the first generator to the trigger, popup stays open. From the trigger to the previous tool button, stays open. | On the first stop: closes, focus on the trigger. On the trigger: focus leaves, it closes. | **CHANGED** |
| Escape | Document capture keydown, `preventDefault`, closes, focus to the trigger on the next frame (`:81-86`). | Same. | |
| Escape with a nested popover open | Not applicable. | Not applicable. | |
| Click outside | A press outside trigger and popup closes, without moving focus (`:76-79`). | Same. | |
| Focus leaving (blur) | Never closes on focus leaving. | Focus moving outside the inside set closes it. | **CHANGED** |
| Pointer leaving / hovering a trigger | No hover. | Same. | |
| Re-clicking the trigger | Toggles (`:142`). | Same. | |
| Opening a sibling popover | A press on a toolbar menu or an inspector popover trigger is outside: closes. Opening one by keyboard leaves the popup open too, and one Escape then closes both. | By press: same. By keyboard: closed when focus left it. | **CHANGED** (keyboard) |
| Opening by keyboard | Enter or Space opens; focus stays on the trigger; Tab enters. | Same. | |
| Choosing an item | Adds the generator, then closes (`:155-158`), both in one handler; focus falls to the body. | Adds the generator, then closes. A choice from the keyboard (Enter or Space) gives the focus to the trigger (answer 5). By pointer: same. | **CHANGED** (keyboard) |

## 5. Font menu and weight submenu

D5's focus rules hold unchanged: the Tab stops are the section headers, the import commands and
the one list (`useFontMenuFocus.ts:13`); Tab past the last stop closes and moves to Next font;
Shift+Tab past the first closes to the trigger (`useFontMenuFocus.ts:63-79`,
`FontFamilyPicker.tsx:89-92`). The shared Tab rule is built so that these fall out of it: "the
first tabbable after the trigger" is Next font.

Since font search (December 2026) the menu's first Tab stop is its filter field, which takes the
focus when the menu opens, in place of the list. The arrows and Enter go from the field to the list,
and so do Left, Right, Home and End while a weight submenu is open. Escape in the field clears a
filter that holds text, first through a stack entry of its own, and with the field empty closes the
menu. With the focus in the field, the weight submenu counts as "the keyboard is in it", as it does
from the list. `popoverContract.test.tsx` pins the rows below as they now are.

| Row | Today (evidence) | Proposed | |
| --- | --- | --- | --- |
| Tab on the trigger, menu open | The menu takes the focus on opening (`useFontMenuPlacement.ts:85-92`), so the trigger has it while open only after a press on Previous or Next font (inside the control, so the menu stays open, `useFontMenuFocus.ts:85-93`). Tab then goes to Next font and on out of the control, and the menu stays open: nothing watches the control's own blur. | Tab on the trigger goes to the menu's first stop; focus leaving the inside set closes. | **CHANGED** (edge case) |
| Tab inside the menu, and past its last stop | Browser order between the stops; past the last: closes, focus to Next font (see above). | Same. | |
| Shift+Tab | Past the first stop: closes, focus to the trigger. | Same. | |
| Escape | React keydown on the portaled menu (`FontMenu.tsx:213-230`): in the list through `menuKey` (`fontMenuModel.ts:260-261`), on a header or command directly (`FontMenu.tsx:222-223`); closes, focus to the trigger on the next frame (`FontFamilyPicker.tsx:80-85`); `preventDefault` and `stopPropagation`. | Same result, through the Escape stack. | |
| Escape with a nested popover open | Weight submenu open, focus on the list (the keys drive the submenu through `aria-activedescendant`, whether it opened by hover or key): only the submenu closes, focus stays on the list (`fontMenuModel.ts:215-217`). Focus on a header or import command: the whole menu closes (`FontMenu.tsx:222-223`). | Same. The submenu is its own stack entry with no focus move, and counts as "the keyboard is in it" only while the list has focus. | |
| Click outside | A press outside the control (Previous, trigger, Next), the menu and the submenu closes, without moving focus (`useFontMenuPlacement.ts:39-54`). | Same. | |
| Focus leaving (blur) | Focus moving from the menu to an element outside the control, menu and submenu closes (`useFontMenuFocus.ts:85-93`); focus that goes nowhere keeps it open. | Same: this is the model for the shared rule. | |
| Pointer leaving / hovering a trigger | The menu has no hover. The weight submenu opens at once when none is open and after 200 ms when another is (`useSubmenuHoverIntent.ts:8`, `:84-102`); closes 200 ms after the pointer leaves menu and submenu (`:69-77`, `:146-149`; `FontWeightSubmenu.tsx:93-94`); rows that scroll under a resting pointer open nothing, and it closes when its row scrolls away (`useSubmenuHoverIntent.ts:112-144`). | Same, on the shared hover-intent hook. | |
| Re-clicking the trigger | Closes; focus stays on the trigger from the press (`FontFamilyPicker.tsx:128-137`). | Same. | |
| Opening a sibling popover | A press outside the control closes it. A press on Previous or Next is inside: the menu stays open and the font steps. (A toolbar menu left open by a header press stays beside it; that change is counted in table 1.) | Same. | |
| Opening by keyboard | Enter, Space, ArrowDown or ArrowUp on the trigger (`FontFamilyPicker.tsx:139-148`). On any opening the list takes the focus with the selected row in view, before paint (`useFontMenuPlacement.ts:85-95`). | Same. | |
| Choosing an item | A font: closes, focus to the trigger next frame (`FontFamilyPicker.tsx:94-101`). "Import font from file...": closes with focus restored (`FontMenuSection.tsx:76-80`). "Import font from Google...": focuses the trigger, closes, opens the dialog (`:91-100`). Presses on stars, headers and the submenu keep focus on the list (`useFontMenuFocus.ts:101-113`, `FontWeightSubmenu.tsx:92`). | Same. | |

## Changed rows

| Popover | Changed rows (of 12) |
| --- | --- |
| 1. Toolbar menus | 6 |
| 2. Canvas menu flyouts | 8 |
| 3. Colour panel | 10 |
| 4. Add generator popup | 5 |
| 5. Font menu | 1 |
| Total | 30 |

## The shared contract

- **Inside** is the anchor (the trigger; the whole control for the font picker), the panel, and
  every popover opened from inside it, wherever drawn. Every portaled panel carries
  `data-editor-interactive`, and every key a popover takes calls `preventDefault`.
- **Outside press** (the one capture-phase `pointerdown`): closes every open popover the press is
  not inside, without moving focus; the press still reaches its target.
- **Focus leaving**: focus moving to an element outside the inside set closes, without moving
  focus. Focus that goes nowhere (`relatedTarget` null) keeps the popover open.
- **Tab**: the panel sits in the Tab order right after its trigger (by the DOM for a panel drawn
  in place, by the panel's own Tab handling for a portaled one). Tab on the trigger enters the
  panel. Tab on the last stop closes and focuses the first tabbable after the trigger outside the
  panel; Shift+Tab on the first stop closes and focuses the trigger. A popover may name its stops
  (font menu) and its focus on opening (font menu: the list, always; colour panel: the hex box,
  when opened by keyboard).
- **Escape** (the one capture-phase `keydown`, with a stack): closes the innermost open popover
  the keyboard is in: focus inside it or on its trigger; for the font weight submenu, while its
  list has focus; with focus on the body, the one last pressed in. Then focus goes to that
  popover's trigger, wherever it was (the weight submenu: no move; the colour panel: only when the
  focus was inside it or on its trigger, answer 2). A before-close hook runs first (the hex draft).
  A disabled popover takes no Escape. Handlers inside a popover ignore an Escape already handled.
- **Hover intent** (opt-in: flyouts, inline colour panel, weight submenu): opens at once when no
  sibling is open, and after the delay while one is; closes the delay after the pointer leaves
  the anchor and panel, unless focus is inside the panel. Delays stay as today: 250 ms in the
  toolbar, 200 ms in the font menu.
- **Trigger**: a click toggles, except on hover-opened popovers (flyouts, inline colour panel),
  where it only opens. What choosing an item does stays each popover's own; a choice from the
  keyboard in the Canvas menu or the generator popup gives the focus to the trigger (answer 5).

## Every behaviour change

1. Toolbar menus: Tab on an open menu's trigger enters the menu instead of closing it (known bug 1). `Toolbar.test.tsx:537-538` changes.
2. Toolbar menus: a press anywhere outside the trigger and menu closes it, including the inspector and other toolbar controls (U6's intended change).
3. Toolbar menus: focus moving out by a click or by code closes the menu, not only Tab.
4. Toolbar menus: opening a colour or font popover in the inspector closes an open toolbar menu.
5. Escape closes only the innermost popover the keyboard is in. In the Canvas menu: with focus in (or on the trigger of) a flyout or the colour panel, or after a press on the colour panel, Escape closes that one and focus goes to its item; the next Escape closes the Canvas menu. Hover-only nesting closes whole, as today.
6. Flyouts (Load, Save): Tab past the last item closes the flyout.
7. Flyouts and the generator popup: Shift+Tab from the first item closes and focuses the trigger.
8. Flyouts: a press outside the flyout, or focus leaving it, closes it.
9. Flyouts, inline colour panel: switching between them by pointer waits the 250 ms delay while one is open, instead of showing two at once.
10. Flyouts, inline colour panel: the hover close waits while focus is inside the panel (typing in a Size box or the hex box no longer loses the panel when the pointer moves off).
11. Flyouts: at most one open per menu.
12. Colour panel (portaled): Tab on an open panel's trigger enters the panel; Tab past alpha closes and goes to the next control; Shift+Tab out of the panel closes and focuses the trigger; Shift+Tab or Tab off the trigger closes.
13. Colour panel: the hex box's blur commits without closing; the panel closes when focus leaves it (known bug 2). A press on a slider or the wheel after typing in the hex box no longer closes it. `ColorPickerControl.test.tsx:69-86` changes (a blur with no `relatedTarget` keeps the panel open).
14. Colour panel: opening by keyboard focuses the hex box.
15. Colour panel: Escape with the focus inside the panel, and Enter in the hex box, return focus to the trigger (today it falls to the body). With the focus on the body, after a press on the wheel, Escape leaves it there, as today (answer 2).
16. Colour panel (inline): Tab off its last stop no longer closes the whole Canvas menu; only the panel closes.
17. Colour panel (portaled): gains `data-editor-interactive`, so keys on the focused wheel no longer reach the canvas shortcuts (today Delete there deletes the selection and arrows nudge it: the Delete and arrow-key branches of the shortcuts, now `src/app/editorShortcuts.ts`).
18. Generator popup: Tab past the last generator, or focus leaving by any route, closes it.
19. Colour panel and generator popup: moving to another popover by keyboard closes them, since focus left.
20. Font menu: with the trigger focused while open (after a press on Previous or Next), Tab enters the menu, and focus leaving the control closes it.
21. Colour panel: the wheel is no Tab stop; Tab walks the hex box and the four sliders (answer 3).
22. Canvas menu (its Load and Save items too) and generator popup: a choice made from the keyboard gives the focus to the trigger instead of dropping it to the body; Export's does not (answer 5).

The plan's two known bugs are 1 and 13. Items 10, 13's press half and 17 are further faults read
from the code and not reproduced in the app; they are fixed by the contract, not by extra rules.

Not changed, and asserted as such: Escape's `preventDefault` (the KB-15 specs), the export-bounds
cue, close-then-act in the toolbar, the disabled picker's Escape and outside press, the font
menu's Tab stops, submenu Escape, blur rule, hover intent and placement.

## The planning session's answers

The six questions this table asked before it was built, each with the planning session's answer.

1. **Escape rule.** "Escape closes the innermost popover the keyboard is in" is approved, in the
   toolbar too (item 5): in the Canvas menu, Escape after a press on the colour wheel closes the
   colour panel only, and the Canvas menu stays; the next Escape closes the menu.
2. **Focus after Escape and Enter in the colour panel.** Only restore the focus when it was inside
   the panel (or on its trigger): after a press on the wheel the focus is on the body, and Escape
   leaves it there, so a mouse session shows no focus ring. Enter in the hex box has the focus
   inside, so it always goes to the trigger. The answer is the colour panel's alone: the toolbar
   menus, the flyouts, the generator popup and the font menu give the focus to their trigger
   wherever it was, as table 1's Escape row says.
3. **The wheel's Tab stop.** The panel's Tab handling skips it, as the font menu skips its stars:
   the panel's stops are the hex box and the four sliders.
4. **Hover switching.** Adopted for the Canvas menu's flyouts and the inline colour panel (item 9).
   The two delays stay: 250 ms in the toolbar, 200 ms in the font menu.
5. **Focus after a keyboard choice.** A choice made from the keyboard (Enter or Space) in the
   Canvas menu, its Load and Save flyouts included, and in the generator popup gives the focus to
   the trigger. Export's does not, so the export-bounds cue does not stay lit. A choice by pointer
   is unchanged: the focus falls to the body.
6. **Arrow keys on the flyouts.** Not added: the flyouts are `role="group"`, not menus, and Tab
   reaches them.
