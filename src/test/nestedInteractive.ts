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
  '[contenteditable="true"]',
  '[tabindex]:not([tabindex="-1"])',
  ...[
    'button', 'checkbox', 'link', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'radio',
    'slider', 'spinbutton', 'switch', 'tab', 'textbox',
  ].map((role) => `[role="${role}"]`),
].join(', ');

/** Widgets made of the controls inside them, such as a list box of options: holding those is their job. */
const COMPOSITE = ['grid', 'listbox', 'menu', 'menubar', 'radiogroup', 'tablist', 'toolbar', 'tree']
  .map((role) => `[role="${role}"]`)
  .join(', ');

/** The nearest ancestor of `element` that is a control and not a composite widget, inside `root`. */
function outerControl(element: Element, root: Node): Element | null {
  for (let outer = element.parentElement; outer && root.contains(outer); outer = outer.parentElement) {
    if (outer.matches(INTERACTIVE) && !outer.matches(COMPOSITE)) return outer;
  }
  return null;
}

function describe(element: Element): string {
  const role = element.getAttribute('role');
  const name = element.getAttribute('aria-label') ?? element.textContent?.trim().slice(0, 40) ?? '';
  return `<${element.tagName.toLowerCase()}${role ? ` role="${role}"` : ''}> ${JSON.stringify(name)}`;
}

/**
 * Every control under `root` that sits inside another control, or inside a
 * list box without being one of its options (a list box holds options and
 * groups of them, and nothing else that acts), each as `inner in outer`.
 * Empty when none does.
 */
export function findNestedInteractive(root: ParentNode & Node): string[] {
  const found: string[] = [];
  for (const element of root.querySelectorAll(INTERACTIVE)) {
    const outer = outerControl(element, root);
    if (outer) {
      found.push(`${describe(element)} in ${describe(outer)}`);
    } else if (element.parentElement?.closest('[role="listbox"]') && element.getAttribute('role') !== 'option') {
      found.push(`${describe(element)} in a list box`);
    }
  }
  return found;
}