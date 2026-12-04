import { describe, it, expect, vi } from 'vitest'
import { installQuitBackup } from './quit-backup'

function createFakeApp(): {
  app: Parameters<typeof installQuitBackup>[0]
  fireBeforeQuit: () => { prevented: boolean }
  quit: ReturnType<typeof vi.fn>
} {
  let listener: ((event: { preventDefault: () => void }) => void) | undefined
  // Like Electron, app.quit() raises before-quit again.
  const quit = vi.fn(() => {
    fireBeforeQuit()
  })
  const fireBeforeQuit = (): { prevented: boolean } => {
    let prevented = false
    listener?.({ preventDefault: () => (prevented = true) })
    return { prevented }
  }
  const app = {
    on: (_event: 'before-quit', handler: (event: { preventDefault: () => void }) => void) => {
      listener = handler
    },
    quit
  }
  return { app, fireBeforeQuit, quit }
}

describe('installQuitBackup', () => {
  it('holds the quit, runs the backup once, closes the database, then quits for real', async () => {
    const { app, fireBeforeQuit, quit } = createFakeApp()
    const order: string[] = []
    let finishBackup: () => void = () => undefined
    const backup = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          order.push('backup started')
          finishBackup = (): void => {
            order.push('backup finished')
            resolve()
          }
        })
    )
    installQuitBackup(app, backup, () => order.push('db closed'))

    expect(fireBeforeQuit().prevented).toBe(true)
    expect(backup).toHaveBeenCalledTimes(1)
    expect(quit).not.toHaveBeenCalled()

    finishBackup()
    await vi.waitFor(() => expect(quit).toHaveBeenCalledTimes(1))

    expect(order).toEqual(['backup started', 'backup finished', 'db closed'])
    expect(backup).toHaveBeenCalledTimes(1)
  })

  it('holds a second quit that arrives while the backup is running, without starting another backup', async () => {
    const { app, fireBeforeQuit, quit } = createFakeApp()
    let finishBackup: () => void = () => undefined
    const backup = vi.fn(() => new Promise<void>((resolve) => (finishBackup = resolve)))
    installQuitBackup(app, backup, () => undefined)

    fireBeforeQuit()
    const second = fireBeforeQuit()
    const third = fireBeforeQuit()

    expect(second.prevented).toBe(true)
    expect(third.prevented).toBe(true)
    expect(backup).toHaveBeenCalledTimes(1)
    expect(quit).not.toHaveBeenCalled()

    finishBackup()
    await vi.waitFor(() => expect(quit).toHaveBeenCalledTimes(1))
  })

  it('lets the quit through once the backup is done, and never backs up twice', async () => {
    const { app, fireBeforeQuit, quit } = createFakeApp()
    const backup = vi.fn(async () => undefined)
    installQuitBackup(app, backup, () => undefined)

    fireBeforeQuit()
    await vi.waitFor(() => expect(quit).toHaveBeenCalledTimes(1))

    expect(fireBeforeQuit().prevented).toBe(false)
    expect(backup).toHaveBeenCalledTimes(1)
    expect(quit).toHaveBeenCalledTimes(1)
  })

  describe('while a restore holds the data', () => {
    it('holds every quit without starting a backup, closing the database or quitting', () => {
      const { app, fireBeforeQuit, quit } = createFakeApp()
      const backup = vi.fn(async () => undefined)
      const closeDb = vi.fn()
      installQuitBackup(app, backup, closeDb, () => true)

      expect(fireBeforeQuit().prevented).toBe(true)
      expect(fireBeforeQuit().prevented).toBe(true)

      expect(backup).not.toHaveBeenCalled()
      expect(closeDb).not.toHaveBeenCalled()
      expect(quit).not.toHaveBeenCalled()
    })

    it('quits normally, with the backup, once the restore failed and released the hold', async () => {
      const { app, fireBeforeQuit, quit } = createFakeApp()
      const backup = vi.fn(async () => undefined)
      const closeDb = vi.fn()
      let held = true
      installQuitBackup(app, backup, closeDb, () => held)

      expect(fireBeforeQuit().prevented).toBe(true)
      expect(backup).not.toHaveBeenCalled()

      held = false
      expect(fireBeforeQuit().prevented).toBe(true)
      await vi.waitFor(() => expect(quit).toHaveBeenCalledTimes(1))

      expect(backup).toHaveBeenCalledTimes(1)
      expect(closeDb).toHaveBeenCalledTimes(1)
    })
  })

  it('still closes the database and quits when the backup rejects', async () => {
    const { app, fireBeforeQuit, quit } = createFakeApp()
    const closeDb = vi.fn()
    installQuitBackup(app, () => Promise.reject(new Error('unreachable drive')), closeDb)

    fireBeforeQuit()
    await vi.waitFor(() => expect(quit).toHaveBeenCalledTimes(1))

    expect(closeDb).toHaveBeenCalledTimes(1)
  })
})
