import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';

interface HoverIntentOptions<Key> {
  /** The popover of a set of siblings that is open, or null. */
  openKey: Key | null;
  /** How long the pointer may be away before the open popover closes or gives way. */
  delay: number;
  /** Opens the popover of `key`, closing its open sibling; null closes the open one. */
  onChange: (key: Key | null) => void;
}

/**
 * Which of a set of sibling popovers the pointer wants (the Canvas menu's
 * flyouts and colour panel, the font menu's weight submenus). One opens at
 * once when none is; while one is open the switch waits `delay`, so that the
 * pointer can cross siblings on its way into the open one. The open one closes
 * `delay` after the pointer leaves.
 */
export function useHoverIntent<Key>({ openKey, delay, onChange }: HoverIntentOptions<Key>) {
  const timerRef = useRef<number | null>(null);
  const onChangeRef = useRef(onChange);
  useLayoutEffect(() => {
    onChangeRef.current = onChange;
  });

  useEffect(
    () => () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    },
    [],
  );

  function cancel() {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }

  function changeLater(key: () => Key | null) {
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      onChangeRef.current(key());
    }, delay);
  }

  /**
   * The pointer came onto the trigger or panel of `key`, or onto nothing that
   * opens one (null). `stillWanted` is asked when the popover would open: a
   * font row that has scrolled away from under the pointer is not.
   */
  function enter(key: Key | null, stillWanted: () => boolean = () => true) {
    cancel();
    if (key !== null && key === openKey) {
      return;
    }
    const wanted = () => (stillWanted() ? key : null);
    if (openKey === null) {
      onChangeRef.current(wanted());
    } else {
      changeLater(wanted);
    }
  }

  /** The pointer left the open popover and its trigger. */
  function leave() {
    cancel();
    if (openKey !== null) {
      changeLater(() => null);
    }
  }

  return { cancel, enter, leave };
}

/** The Canvas menu's flyouts and colour panel follow the pointer after this long, in ms. */
const TOOLBAR_HOVER_DELAY_MS = 250;

interface HoverGroup {
  openKey: string | null;
  panels: Map<string, RefObject<HTMLElement | null>>;
  intent: ReturnType<typeof useHoverIntent<string>>;
  setOpenKey: (update: (current: string | null) => string | null) => void;
}

/**
 * Siblings that open on hover, of which at most one is open: the Canvas
 * menu's Load, Save, Color and Size. The open one stays while the focus is in
 * its panel, so that a size or a hex half typed is not lost to the pointer.
 */
export function useHoverGroup(): HoverGroup {
  const [openKey, setOpenKey] = useState<string | null>(null);
  const panels = useRef(new Map<string, RefObject<HTMLElement | null>>()).current;
  const intent = useHoverIntent<string>({
    openKey,
    delay: TOOLBAR_HOVER_DELAY_MS,
    onChange: (key) =>
      setOpenKey((current) =>
        current !== null && panels.get(current)?.current?.contains(document.activeElement) ? current : key,
      ),
  });
  return { openKey, panels, intent, setOpenKey };
}

export const HoverGroupContext = createContext<HoverGroup | null>(null);

/**
 * One sibling of the hover group around it. A click only opens it; the
 * pointer opens and closes it through the group. Outside a group (the
 * inspector's colour pickers) it is a plain popover, with no hover.
 */
export function useHoverItem(key: string, panelRef: RefObject<HTMLElement | null>) {
  const group = useContext(HoverGroupContext);
  const [isOpenAlone, setIsOpenAlone] = useState(false);
  // The group's map lasts as long as the group.
  const panels = group?.panels;
  useLayoutEffect(() => {
    if (!panels) {
      return;
    }
    panels.set(key, panelRef);
    return () => {
      panels.delete(key);
    };
  }, [panels, key, panelRef]);
  if (!group) {
    return {
      isOpen: isOpenAlone,
      open: () => setIsOpenAlone(true),
      close: () => setIsOpenAlone(false),
      hoverProps: {},
    };
  }
  return {
    isOpen: group.openKey === key,
    open: () => {
      group.intent.cancel();
      group.setOpenKey(() => key);
    },
    close: () => group.setOpenKey((current) => (current === key ? null : current)),
    hoverProps: {
      onMouseEnter: () => group.intent.enter(key),
      onMouseLeave: () => group.intent.leave(),
    },
  };
}
