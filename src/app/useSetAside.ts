import { useCallback } from 'react';

import {
  discardSetAsideRecord,
  downloadSetAsideRecord,
  selectAllStorageRead,
  selectAutosaveEnabled,
  selectAutosaveHeldBy,
  useAppStatus,
} from './appStatus';
import { getErrorMessage } from './errorUtils';

/**
 * What is set aside because it could not be read, for the banner that offers
 * Download and Discard, and what that means for autosave and font pruning.
 */
export function useSetAside(setErrorMessage: (message: string | null) => void) {
  const records = useAppStatus((state) => state.setAside);
  const autosaveEnabled = useAppStatus(selectAutosaveEnabled);
  const autosaveHeldBy = useAppStatus(selectAutosaveHeldBy);
  const allStorageRead = useAppStatus(selectAllStorageRead);

  const download = useCallback(
    async (id: string) => {
      try {
        await downloadSetAsideRecord(id);
      } catch (error) {
        setErrorMessage(`Failed to download it: ${getErrorMessage(error, 'Unknown error.')}`);
      }
    },
    [setErrorMessage],
  );

  const discard = useCallback(
    async (id: string) => {
      try {
        await discardSetAsideRecord(id);
      } catch (error) {
        setErrorMessage(`Failed to discard it: ${getErrorMessage(error, 'Unknown error.')}`);
      }
    },
    [setErrorMessage],
  );

  return { records: records ?? [], autosaveEnabled, autosaveHeldBy, allStorageRead, download, discard };
}
