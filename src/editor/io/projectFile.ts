import { ZodError } from 'zod';

import { parseProjectDocument, serializeProjectDocument } from '../document/documentSchema';
import type { ProjectDocument } from '../document/documentTypes';
import { downloadBlob } from './download';

/** The file version this editor writes and reads (`ProjectFileSchema` in documentSchema). */
const PROJECT_FILE_VERSION = 2;

export function downloadProject(document: ProjectDocument, fileName = 'billboard-project.json') {
  const blob = new Blob([serializeProjectDocument(document)], {
    type: 'application/json',
  });
  downloadBlob(blob, fileName);
}

/**
 * The project in a file the user picked. Rejects with one sentence that says
 * what is wrong with the file: unreadable, not JSON, or not a project this
 * editor can open (see `describeProjectFileProblem`).
 */
export async function readProjectFile(file: File): Promise<ProjectDocument> {
  let text: string;
  try {
    text = await file.text();
  } catch {
    throw new Error(`“${file.name}” could not be read.`);
  }

  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error('The file is not valid JSON.');
  }

  try {
    return parseProjectDocument(json);
  } catch (error) {
    throw new Error(describeProjectFileProblem(json, error));
  }
}

/**
 * One sentence on why `input`, parsed JSON, is not a project this editor can
 * open, given the `error` its parse threw: not a project at all, one from
 * another version, or the place and nature of the first problem in it.
 */
export function describeProjectFileProblem(input: unknown, error: unknown): string {
  if (typeof input !== 'object' || input === null || Array.isArray(input) || !('version' in input)) {
    return 'The file is not a Billboard Builder project.';
  }
  if (input.version !== PROJECT_FILE_VERSION) {
    return 'The file was saved by another version of Billboard Builder, which this one cannot open.';
  }
  if (error instanceof ZodError && error.issues.length > 0) {
    const [issue] = error.issues;
    const message = issue.message.charAt(0).toLowerCase() + issue.message.slice(1);
    const path = formatIssuePath(issue.path);
    return path ? `The file has a problem at ${path}: ${message}.` : `The file has a problem: ${message}.`;
  }
  return error instanceof Error && error.message
    ? `The file could not be opened as a project: ${error.message}`
    : 'The file could not be opened as a project.';
}

/** A path into the file as code would write it: `nodes[0].width`. */
function formatIssuePath(path: readonly PropertyKey[]): string {
  return path
    .map((key, index) => (typeof key === 'number' ? `[${key}]` : `${index > 0 ? '.' : ''}${String(key)}`))
    .join('');
}
