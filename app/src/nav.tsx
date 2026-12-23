// Going back. Every page that opens over another (a sheet, an account's
// detail, a setting, the record form) says how to leave it; the system's back
// (Android's button, a swipe from the left edge on phones, Escape or Mod+[
// on computers) and the page's own ‹ all take the topmost one. On phones the
// tab bar steps aside while such a page is up, as for an app's next screen.

import { effect, signal, View } from "nsh";
import { Menu } from "nsh/desktop";
import { t } from "nsh/i18n";
import { BackHandler } from "nsh/mobile";

interface Entry {
  back: () => void;
}

const stack: Entry[] = [];
const depth = signal(0);

/** A page is open over a tab's own page. */
export const subPageOpen = () => depth() > 0;

/** While `active()`, a back goes to `back`: the latest page registered is
 * the first to go. Call it while the page's component renders. */
export function useBack(active: () => boolean, back: () => void): void {
  effect(() => {
    if (!active()) return;
    const entry = { back: () => back() };
    stack.push(entry);
    depth.set(stack.length);
    return () => {
      const index = stack.indexOf(entry);
      if (index >= 0) stack.splice(index, 1);
      depth.set(stack.length);
    };
  });
}

/** Leaves the topmost page; false when none is open. */
export function goBack(): boolean {
  const top = stack[stack.length - 1];
  if (!top) return false;
  top.back();
  return true;
}

/** Android's back button: the topmost page, else the system's own (leaving
 * the app). Once, at start. */
export function startBack(): void {
  // nsh 0.7.2's web runtime has no `on` here, whatever its types say.
  BackHandler.on?.("press", () => goBack());
  // Computers: Escape (while no text field takes it) and Mod+[ choose Back
  // in the application menu, beside the standard ones.
  effect(() => {
    const back = (shortcut: string) => ({
      label: t("app.sheet.back"),
      shortcut,
      when: "notEditing" as const,
      disabled: !subPageOpen(),
      onSelect: () => void goBack(),
    });
    try {
      Menu.setApplicationMenu([
        { label: t("app.name"), submenu: [{ role: "about" }, { type: "separator" }, { role: "hide" }, { role: "hideOthers" }, { role: "showAll" }, { type: "separator" }, { role: "quit" }] },
        { label: t("app.menu.edit"), submenu: [{ role: "undo" }, { role: "redo" }, { type: "separator" }, { role: "cut" }, { role: "copy" }, { role: "paste" }, { role: "selectAll" }] },
        { label: t("app.menu.go"), submenu: [back("escape"), back("mod+[")] },
        { label: t("app.menu.window"), submenu: [{ role: "minimize" }, { role: "zoom" }, { role: "toggleFullScreen" }, { type: "separator" }, { role: "close" }] },
      ]);
    } catch {
      // Phones have no application menu.
    }
  });
}

/** The strip along a phone page's left edge a finger swipes right to go
 * back: `onMove` follows the finger (how far it went, in points), `onEnd`
 * hears whether it went a third of the page or more. */
export function EdgeSwipe(props: { onMove: (dx: number) => void; onEnd: (back: boolean) => void; width: number }) {
  let startX = 0;
  let startY = 0;
  let dx = 0;
  return (
    <View
      testID="edge-swipe"
      class="absolute top-0 bottom-0 left-0"
      style={{ width: 20 }}
      onStartShouldSetResponderCapture={(event) => {
        startX = event.pageX;
        startY = event.pageY;
        dx = 0;
        return false;
      }}
      onMoveShouldSetResponder={(event) => {
        const horizontal = event.pageX - startX;
        const vertical = Math.abs(event.pageY - startY);
        return horizontal > 8 && horizontal > vertical;
      }}
      onResponderGrant={(event) => {
        startX = event.pageX;
        startY = event.pageY;
        dx = 0;
        return true;
      }}
      onResponderMove={(event) => {
        dx = Math.max(0, event.pageX - startX);
        props.onMove(dx);
      }}
      onResponderRelease={() => props.onEnd(dx > props.width / 3)}
      onResponderTerminate={() => props.onEnd(false)}
    />
  );
}
