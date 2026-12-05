import { useCallback, useEffect, useRef, useState } from 'react';

import { loadGoogleFontCatalog, type GoogleFontFamily } from '../fonts/googleFonts/googleFontsApi';
import type { GoogleFontVariant } from '../fonts/googleFonts/googleFontVariants';

export interface GoogleFontImportRequest {
  family: string;
  variants: GoogleFontVariant[];
  onProgress: (done: number, total: number) => void;
  signal: AbortSignal;
}

export interface GoogleFontImportResult {
  /** How many styles are now in the font list. */
  added: number;
  /** The names of the styles that could not be imported. */
  failed: string[];
}

export type CatalogState =
  | { status: 'loading' }
  | { status: 'ready'; families: GoogleFontFamily[] }
  | { status: 'error' };

export type ImportState =
  | { status: 'idle' }
  | { status: 'running'; done: number; total: number }
  | { status: 'failed'; message: string };

export function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

/** The Google Fonts catalog, loaded once per key, and `retry` after a failure. */
export function useGoogleFontCatalog(apiKey: string) {
  const [catalog, setCatalog] = useState<CatalogState>({ status: 'loading' });
  const [catalogAttempt, setCatalogAttempt] = useState(0);

  useEffect(() => {
    let wanted = true;
    loadGoogleFontCatalog(apiKey).then(
      (families) => {
        if (wanted) {
          setCatalog({ status: 'ready', families });
        }
      },
      () => {
        if (wanted) {
          setCatalog({ status: 'error' });
        }
      },
    );
    return () => {
      wanted = false;
    };
  }, [apiKey, catalogAttempt]);

  function retry() {
    setCatalog({ status: 'loading' });
    setCatalogAttempt((attempt) => attempt + 1);
  }

  return { catalog, retry };
}

/**
 * Downloads the ticked styles of a family through `onImport`, with its
 * progress and failure, and stops it on `abort`. A download that imports every
 * style calls `onDone`.
 */
export function useGoogleFontDownload(
  onImport: (request: GoogleFontImportRequest) => Promise<GoogleFontImportResult>,
  onDone: () => void,
) {
  const abortRef = useRef<AbortController | null>(null);
  const [importState, setImportState] = useState<ImportState>({ status: 'idle' });

  const abort = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  async function download(family: GoogleFontFamily, variants: GoogleFontVariant[]) {
    const controller = new AbortController();
    abortRef.current = controller;
    const total = variants.length;
    setImportState({ status: 'running', done: 0, total });
    try {
      const result = await onImport({
        family: family.family,
        variants,
        onProgress: (done) => {
          if (!controller.signal.aborted) {
            setImportState({ status: 'running', done, total });
          }
        },
        signal: controller.signal,
      });
      if (controller.signal.aborted) {
        return;
      }
      if (result.failed.length === 0) {
        onDone();
        return;
      }
      setImportState({
        status: 'failed',
        message:
          result.added === 0
            ? `${family.family} could not be downloaded. Try again.`
            : `Added ${result.added} of ${total}. Could not download: ${result.failed.join(', ')}.`,
      });
    } catch (error) {
      if (!controller.signal.aborted) {
        setImportState({
          status: 'failed',
          message: errorMessage(error, `${family.family} could not be downloaded.`),
        });
      }
    }
  }

  return { importState, setImportState, abort, download };
}
