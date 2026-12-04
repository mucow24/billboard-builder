import { describe, expect, it } from 'vitest';

import { findNestedInteractive } from './nestedInteractive';

function container(html: string): HTMLElement {
  const element = document.createElement('div');
  element.innerHTML = html;
  return element;
}

describe('findNestedInteractive', () => {
  it.each([
    ['an input in a button', '<button aria-label="Swatch"><input type="color"></button>'],
    ['a button in a row that is a button', '<div role="button" tabindex="0"><button>Lock</button></div>'],
    ['a star button in an option', '<div role="listbox"><div role="option" aria-label="Arial"><button tabindex="-1">Star</button></div></div>'],
    ['a role=button in an option', '<div role="listbox"><div role="option"><span role="button">Star</span></div></div>'],
    ['a button straight in a list box', '<div role="listbox" tabindex="0"><button>Import</button></div>'],
    ['a button in a menu', '<div role="menu"><div role="menuitem">New</div><button>Pin</button></div>'],
    ['a button in a tab list', '<div role="tablist"><button role="tab">One</button><button>Close</button></div>'],
    ['a button in a tree item', '<div role="tree"><div role="treeitem"><button>Open</button></div></div>'],
    ['a second control in a label', '<label>Size <input id="a"> <input id="b"></label>'],
    ['a button in a summary', '<details><summary>More <button>Reset</button></summary></details>'],
    ['an editable text in a button', '<button><span contenteditable="">Name</span></button>'],
    ['a combobox in an option', '<div role="listbox"><div role="option"><span role="combobox" tabindex="-1"></span></div></div>'],
    ['a searchbox in a menu item', '<div role="menu"><div role="menuitem"><span role="searchbox"></span></div></div>'],
  ])('finds %s', (_name, html) => {
    expect(findNestedInteractive(container(html))).toHaveLength(1);
  });

  it.each([
    ['controls side by side', '<div><button>Select</button><input><button>Lock</button></div>'],
    ['options in a focusable list box', '<div role="listbox" tabindex="0"><div role="option">A</div><div role="option">B</div></div>'],
    ['tabs in a tab list', '<div role="tablist"><button role="tab">One</button><button role="tab">Two</button></div>'],
    ['a decoration in an option', '<div role="listbox"><div role="option"><span aria-hidden="true">*</span></div></div>'],
    ['a label holding its own control', '<label>Size <input></label><label for="b">Width</label><input id="b">'],
    ['items in a menu', '<div role="menu"><div role="menuitem">New</div><div role="menuitemcheckbox">Grid</div></div>'],
    ['controls of every kind in a toolbar', '<div role="toolbar"><button>Undo</button><input></div>'],
  ])('passes %s', (_name, html) => {
    expect(findNestedInteractive(container(html))).toEqual([]);
  });
});
