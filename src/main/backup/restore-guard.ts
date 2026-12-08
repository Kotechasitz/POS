interface Preventable {
  preventDefault: () => void
}

interface KeyInput {
  type: string
  key: string
  control: boolean
  meta: boolean
}

interface ClosableWindow {
  on: (event: 'close', listener: (event: Preventable) => void) => unknown
}

interface InputSource {
  on: (
    event: 'before-input-event',
    listener: (event: Preventable, input: KeyInput) => void
  ) => unknown
}

// While a restore is replacing the data the window must stay put: closing it would start a quit.
export function blockCloseWhileRestoring(window: ClosableWindow, isRestoring: () => boolean): void {
  window.on('close', (event) => {
    if (isRestoring()) {
      event.preventDefault()
    }
  })
}

// A reload would drop the renderer's "restoring" lock and bring the POS back while the data is
// being swapped. Swallows the reload shortcuts, and Alt so the hidden menu bar (View > Reload)
// cannot be opened either. Does nothing outside a restore.
export function blockReloadWhileRestoring(source: InputSource, isRestoring: () => boolean): void {
  source.on('before-input-event', (event, input) => {
    if (!isRestoring() || input.type !== 'keyDown') {
      return
    }
    const key = input.key.toLowerCase()
    if (key === 'f5' || key === 'alt' || ((input.control || input.meta) && key === 'r')) {
      event.preventDefault()
    }
  })
}

interface RelaunchableApp {
  relaunch: (options: { args: string[] }) => void
  releaseSingleInstanceLock: () => void
  exit: (exitCode: number) => void
}

interface DomStorage {
  flushStorageData: () => void
}

export const AFTER_RESTORE_ARG = '--after-restore'
export const RESTORED_DATA_ARG = '--restored-data'

// Drops this launch's own markers so a failed-swap restart never inherits "data replaced".
export function restartArgs(currentArgs: string[], dataReplaced: boolean): string[] {
  const kept = currentArgs.filter((arg) => arg !== AFTER_RESTORE_ARG && arg !== RESTORED_DATA_ARG)
  return [...kept, AFTER_RESTORE_ARG, ...(dataReplaced ? [RESTORED_DATA_ARG] : [])]
}

// exit skips Chromium's shutdown, so localStorage writes made just before the restore are flushed
// first; a failed flush must not stop the restart.
export function relaunchAfterRestore(
  app: RelaunchableApp,
  storage: DomStorage,
  args: string[]
): void {
  try {
    storage.flushStorageData()
  } catch (err) {
    console.error('Could not save local storage before restarting', err)
  }
  app.relaunch({ args })
  // relaunch already waits for this process to exit; releasing first means the new instance
  // can never find the lock still held.
  app.releaseSingleInstanceLock()
  app.exit(0)
}
