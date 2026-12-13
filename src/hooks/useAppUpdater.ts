import { useSyncExternalStore } from 'react';
import {
  checkForAppUpdate,
  dismissAvailableUpdate,
  getAppUpdaterSnapshot,
  installAppUpdate,
  revertToBuiltinBundle,
  setOtaGithubRepo,
  subscribeAppUpdater,
} from '../utils/appUpdater';

export function useAppUpdater() {
  const updater = useSyncExternalStore(
    subscribeAppUpdater,
    getAppUpdaterSnapshot,
    getAppUpdaterSnapshot
  );

  return {
    updater,
    checkForUpdates: () => checkForAppUpdate(true),
    installUpdate: () => installAppUpdate(),
    dismissUpdate: () => dismissAvailableUpdate(),
    setGithubRepo: (repo: string) => setOtaGithubRepo(repo),
    revertToBuiltin: () => revertToBuiltinBundle(),
  };
}
