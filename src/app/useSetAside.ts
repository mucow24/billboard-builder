import {
  discardSetAsideRecord,
  downloadSetAsideRecord,
  reportError,
  selectAllStorageRead,
  selectAutosaveEnabled,
  selectAutosaveHeldBy,
  useAppStatus,
} from '../editor/actions/appStatus';
import { getErrorMessage } from '../editor/actions/errorUtils';

async function download(id: string) {
  try {
    await downloadSetAsideRecord(id);
  } catch (error) {
    reportError(`Failed to download it: ${getErrorMessage(error, 'Unknown error.')}`);
  }
}

async function discard(id: string) {
  try {
    await discardSetAsideRecord(id);
  } catch (error) {
    reportError(`Failed to discard it: ${getErrorMessage(error, 'Unknown error.')}`);
  }
}

/**
 * What is set aside because it could not be read, for the banner that offers
 * Download and Discard, and what that means for autosave and font pruning.
 */
export function useSetAside() {
  const records = useAppStatus((state) => state.setAside);
  const autosaveEnabled = useAppStatus(selectAutosaveEnabled);
  const autosaveHeldBy = useAppStatus(selectAutosaveHeldBy);
  const allStorageRead = useAppStatus(selectAllStorageRead);

  return { records: records ?? [], autosaveEnabled, autosaveHeldBy, allStorageRead, download, discard };
}
