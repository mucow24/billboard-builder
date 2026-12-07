import { describe, expect, it, vi } from 'vitest';

import { createDefaultProjectDocument, createRectangleItem } from '../document/documentDefaults';
import { normalizeProjectDocument } from '../document/documentNormalizer';
import { downloadProject, readProjectFile } from './projectFile';

describe('project file helpers', () => {

  it('parses saved project files from uploaded JSON', async () => {
    const projectDocument = createDefaultProjectDocument();
    projectDocument.nodes = [createRectangleItem()];
    const expectedDocument = normalizeProjectDocument(projectDocument);
    const file = new File([JSON.stringify(projectDocument)], 'billboard-project.json', {
      type: 'application/json',
    });
    Object.defineProperty(file, 'text', {
      configurable: true,
      value: () => Promise.resolve(JSON.stringify(projectDocument)),
    });

    await expect(readProjectFile(file)).resolves.toEqual(expectedDocument);
  });

  describe('a file that is not a project says what is wrong with it', () => {
    function jsonFile(text: string) {
      const file = new File([text], 'banner.json', { type: 'application/json' });
      Object.defineProperty(file, 'text', { configurable: true, value: () => Promise.resolve(text) });
      return file;
    }

    it('cannot be read', async () => {
      const file = new File(['{}'], 'banner.json');
      Object.defineProperty(file, 'text', {
        configurable: true,
        value: () => Promise.reject(new DOMException('The requested file could not be read', 'NotReadableError')),
      });

      await expect(readProjectFile(file)).rejects.toThrow('“banner.json” could not be read.');
    });

    it('is not JSON', async () => {
      await expect(readProjectFile(jsonFile('{"version": 2,'))).rejects.toThrow('The file is not valid JSON.');
    });

    it('is JSON but no project', async () => {
      await expect(readProjectFile(jsonFile('[1, 2, 3]'))).rejects.toThrow(
        'The file is not a Billboard Builder project.',
      );
      await expect(readProjectFile(jsonFile('{"name": "x"}'))).rejects.toThrow(
        'The file is not a Billboard Builder project.',
      );
    });

    it('comes from another version', async () => {
      const file = { ...JSON.parse(JSON.stringify(createDefaultProjectDocument())), version: 3 };

      await expect(readProjectFile(jsonFile(JSON.stringify(file)))).rejects.toThrow(
        'The file was saved by another version of Billboard Builder, which this one cannot open.',
      );
    });

    it('has a bad value, named by where it is', async () => {
      const projectDocument = createDefaultProjectDocument();
      projectDocument.nodes = [createRectangleItem()];
      const file = JSON.parse(JSON.stringify(projectDocument));
      file.nodes[0].width = 'wide';

      await expect(readProjectFile(jsonFile(JSON.stringify(file)))).rejects.toThrow(
        /^The file has a problem at nodes\[0\]\.width: invalid input: expected number, received string\.$/,
      );
    });
  });

  it('downloads the current project as a JSON blob', async () => {
    const projectDocument = createDefaultProjectDocument();
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: vi.fn().mockReturnValue('blob:test'),
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      value: vi.fn(),
    });
    const click = vi.fn();
    const originalCreateElement = document.createElement.bind(document);
    const createElement = vi.spyOn(document, 'createElement');

    createElement.mockImplementation((tagName: string) => {
      if (tagName !== 'a') {
        return originalCreateElement(tagName);
      }
      return {
        click,
        download: '',
        href: '',
      } as unknown as HTMLAnchorElement;
    });

    vi.useFakeTimers();
    try {
      downloadProject(projectDocument);
      vi.runAllTimers();
    } finally {
      vi.useRealTimers();
    }

    expect(URL.createObjectURL).toHaveBeenCalledOnce();
    expect(click).toHaveBeenCalledOnce();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:test');
  });

  it('uses the supplied filename for the download anchor', async () => {
    const projectDocument = createDefaultProjectDocument();
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: vi.fn().mockReturnValue('blob:test'),
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      value: vi.fn(),
    });
    const anchor = { click: vi.fn(), download: '', href: '' } as unknown as HTMLAnchorElement;
    const originalCreateElement = document.createElement.bind(document);
    const createElement = vi.spyOn(document, 'createElement');
    createElement.mockImplementation((tagName: string) =>
      tagName === 'a' ? anchor : originalCreateElement(tagName),
    );

    downloadProject(projectDocument, 'My Banner.json');

    expect(anchor.download).toBe('My Banner.json');
  });
});
