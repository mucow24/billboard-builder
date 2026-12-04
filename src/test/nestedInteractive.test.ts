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
  ])('finds %s', (_name, html) => {
    expect(findNestedInteractive(container(html))).toHaveLength(1);
  });

  it.each([
    ['controls side by side', '<div><button>Select</button><input><button>Lock</button></div>'],
    ['options in a focusable list box', '<div role="listbox" tabindex="0"><div role="option">A</div><div role="option">B</div></div>'],
    ['tabs in a tab list', '<div role="tablist"><button role="tab">One</button><button role="tab">Two</button></div>'],
    ['a decoration in an option', '<div role="listbox"><div role="option"><span aria-hidden="true">*</span></div></div>'],
  ])('passes %s', (_name, html) => {
    expect(findNestedInteractive(container(html))).toEqual([]);
  });
});
