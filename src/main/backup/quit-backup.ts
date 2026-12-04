interface QuitEvent {
  preventDefault: () => void
}

interface QuitApp {
  on: (event: 'before-quit', listener: (event: QuitEvent) => void) => unknown
  quit: () => void
}

// Holds every quit until `backup` has settled, then quits for real. A quit that arrives while the
// backup is still running is held too, otherwise it would kill the backup half way. `backup` must
// not reject or hang; a failure there still ends in a normal quit.
// While `isHeld()` is true (a restore is replacing the data) a quit is only held: no backup, no
// database close. If the restore fails and clears the hold, quitting works normally again.
export function installQuitBackup(
  app: QuitApp,
  backup: () => Promise<void>,
  closeDb: () => void,
  isHeld: () => boolean = () => false
): void {
  let state: 'idle' | 'running' | 'done' = 'idle'

  app.on('before-quit', (event) => {
    if (state === 'done') {
      return
    }
    event.preventDefault()
    if (state === 'running' || isHeld()) {
      return
    }
    state = 'running'
    backup()
      .catch(() => undefined)
      .finally(() => {
        state = 'done'
        closeDb()
        app.quit()
      })
  })
}
