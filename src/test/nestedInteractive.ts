/**
 * Finds controls inside other controls, which no assistive technology can
 * reach as two things and which HTML forbids for buttons: a button holding an
 * input, a row that is a button holding buttons, an option holding a star.
 */

/** What a press or a key can act on. */
const INTERACTIVE = [
  'a[href]',
  'button',
  'input:not([type="hidden"])',
  'select',
  'textarea',
  'summary',
  'label',
  '[contenteditable]:not([contenteditable="false"])',
  '[tabindex]:not([tabindex="-1"])',
  ...[
    'button', 'checkbox', 'combobox', 'link', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'radio',
    'searchbox', 'slider', 'spinbutton', 'switch', 'tab', 'textbox', 'treeitem',
  ].map((role) => `[role="${role}"]`),
].join(', ');

/**
 * Widgets made of the controls inside them, each with the roles of what it
 * may hold: a list box holds options, a menu its items. Holding those is
 * their job; any other control in them is reported. A toolbar and a grid hold
 * controls of every kind.
 */
const COMPOSITE_ITEMS: Record<string, string[] | null> = {
  grid: null,
  listbox: ['option'],
  menu: ['menuitem', 'menuitemcheckbox', 'menuitemradio'],
  menubar: ['menuitem', 'menuitemcheckbox', 'menuitemradio'],
  radiogroup: ['radio'],
  tablist: ['tab'],
  toolbar: null,
  tree: ['treeitem'],
};
const COMPOSITE = Object.keys(COMPOSITE_ITEMS)
  .map((role) => `[role="${role}"]`)
  .join(', ');

/** A label holds its one control: the control it names is no control inside another. */
function isOwnControl(label: Element, element: Element) {
  return label instanceof HTMLLabelElement && label.control === element;
}

/** The nearest ancestor of `element` that is a control and not a composite widget, inside `root`. */
function outerControl(element: Element, root: Node): Element | null {
  for (let outer = element.parentElement; outer && root.contains(outer); outer = outer.parentElement) {
    if (outer.matches(INTERACTIVE) && !outer.matches(COMPOSITE) && !isOwnControl(outer, element)) return outer;
  }
  return null;
}

/** The composite widget `element` is in, when it is not one of the items that widget may hold. */
function strayIn(element: Element, root: Node): Element | null {
  const composite = element.parentElement?.closest(COMPOSITE);
  if (!composite || !root.contains(composite)) return null;
  const items = COMPOSITE_ITEMS[composite.getAttribute('role') ?? ''];
  return items && !items.includes(element.getAttribute('role') ?? '') ? composite : null;
}

function describe(element: Element): string {
  const role = element.getAttribute('role');
  const name = element.getAttribute('aria-label') ?? element.textContent?.trim().slice(0, 40) ?? '';
  return `<${element.tagName.toLowerCase()}${role ? ` role="${role}"` : ''}> ${JSON.stringify(name)}`;
}

/**
 * Every control under `root` that sits inside another control, or inside a
 * composite widget without being one of its items (a list box holds options
 * and groups of them, a menu its items, and nothing else that acts), each as
 * `inner in outer`. Empty when none does.
 */
export function findNestedInteractive(root: ParentNode & Node): string[] {
  const found: string[] = [];
  for (const element of root.querySelectorAll(INTERACTIVE)) {
    const outer = outerControl(element, root);
    const composite = outer ? null : strayIn(element, root);
    if (outer) {
      found.push(`${describe(element)} in ${describe(outer)}`);
    } else if (composite) {
      found.push(`${describe(element)} in a ${composite.getAttribute('role')}`);
    }
  }
  return found;
}
