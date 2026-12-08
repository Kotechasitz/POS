import { describe, it, expect, vi } from 'vitest'
import {
  blockCloseWhileRestoring,
  blockReloadWhileRestoring,
  relaunchAfterRestore,
  restartArgs
} from './restore-guard'

describe('restartArgs', () => {
  it('marks a restart after a restore that replaced the data, keeping the launch arguments', () => {
    expect(restartArgs(['.', '--inspect'], true)).toEqual([
      '.',
      '--inspect',
      '--after-restore',
      '--restored-data'
    ])
  })

  it('marks a restart after a failed swap only as after-restore, not as replaced data', () => {
    expect(restartArgs(['.'], false)).toEqual(['.', '--after-restore'])
  })

  it('drops the markers of a launch that itself followed a restore, so they never carry over', () => {
    const launchAfterRestore = ['.', '--after-restore', '--restored-data']

    expect(restartArgs(launchAfterRestore, false)).toEqual(['.', '--after-restore'])
    expect(restartArgs(launchAfterRestore, true)).toEqual([
      '.',
      '--after-restore',
      '--restored-data'
    ])
  })
})

describe('relaunchAfterRestore', () => {
  function createFakes(flush: () => void = () => {}): {
    app: Parameters<typeof relaunchAfterRestore>[0]
    storage: Parameters<typeof relaunchAfterRestore>[1]
    calls: string[]
  } {
    const calls: string[] = []
    return {
      app: {
        relaunch: ({ args }) => void calls.push(`relaunch ${args.join(' ')}`),
        releaseSingleInstanceLock: () => void calls.push('release'),
        exit: (code) => void calls.push(`exit ${code}`)
      },
      storage: {
        flushStorageData: () => {
          calls.push('flush')
          flush()
        }
      },
      calls
    }
  }

  it('saves local storage to disk before restarting', () => {
    const { app, storage, calls } = createFakes()

    relaunchAfterRestore(app, storage, ['--after-restore'])

    expect(calls).toEqual(['flush', 'relaunch --after-restore', 'release', 'exit 0'])
  })

  it('still restarts when saving local storage fails', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { app, storage, calls } = createFakes(() => {
      throw new Error('disk full')
    })

    relaunchAfterRestore(app, storage, ['--after-restore'])

    expect(calls).toEqual(['flush', 'relaunch --after-restore', 'release', 'exit 0'])
    expect(error).toHaveBeenCalledTimes(1)
    error.mockRestore()
  })
})

interface FakeInput {
  type: string
  key: string
  control: boolean
  meta: boolean
  shift?: boolean
}

function keyDown(key: string, modifiers: Partial<FakeInput> = {}): FakeInput {
  return { type: 'keyDown', key, control: false, meta: false, ...modifiers }
}

function createFakeSource(): {
  source: Parameters<typeof blockReloadWhileRestoring>[0]
  press: (input: FakeInput) => boolean
} {
  let listener: ((event: { preventDefault: () => void }, input: FakeInput) => void) | undefined
  return {
    source: { on: (_event, handler) => void (listener = handler) },
    press: (input) => {
      let prevented = false
      listener?.({ preventDefault: () => (prevented = true) }, input)
      return prevented
    }
  }
}

describe('blockCloseWhileRestoring', () => {
  function createFakeWindow(): {
    window: Parameters<typeof blockCloseWhileRestoring>[0]
    close: () => boolean
  } {
    let listener: ((event: { preventDefault: () => void }) => void) | undefined
    return {
      window: { on: (_event, handler) => void (listener = handler) },
      close: () => {
        let prevented = false
        listener?.({ preventDefault: () => (prevented = true) })
        return prevented
      }
    }
  }

  it('keeps the window open while a restore is running', () => {
    const { window, close } = createFakeWindow()
    blockCloseWhileRestoring(window, () => true)

    expect(close()).toBe(true)
  })

  it('lets the window close normally outside a restore, and again once a failed restore cleared the flag', () => {
    const { window, close } = createFakeWindow()
    let restoring = false
    blockCloseWhileRestoring(window, () => restoring)

    expect(close()).toBe(false)
    restoring = true
    expect(close()).toBe(true)
    restoring = false
    expect(close()).toBe(false)
  })
})

describe('blockReloadWhileRestoring', () => {
  it('swallows every reload shortcut while a restore is running', () => {
    const { source, press } = createFakeSource()
    blockReloadWhileRestoring(source, () => true)

    expect(press(keyDown('r', { control: true }))).toBe(true)
    expect(press(keyDown('R', { control: true, shift: true }))).toBe(true)
    expect(press(keyDown('r', { meta: true }))).toBe(true)
    expect(press(keyDown('F5'))).toBe(true)
    expect(press(keyDown('F5', { control: true }))).toBe(true)
  })

  it('also swallows Alt so the hidden menu bar and its View > Reload cannot be opened', () => {
    const { source, press } = createFakeSource()
    blockReloadWhileRestoring(source, () => true)

    expect(press(keyDown('Alt'))).toBe(true)
  })

  it('leaves every other key alone while a restore is running', () => {
    const { source, press } = createFakeSource()
    blockReloadWhileRestoring(source, () => true)

    expect(press(keyDown('r'))).toBe(false)
    expect(press(keyDown('a', { control: true }))).toBe(false)
    expect(press(keyDown('F12'))).toBe(false)
    expect(press({ ...keyDown('F5'), type: 'keyUp' })).toBe(false)
  })

  it('changes nothing outside a restore, and stops blocking once a failed restore cleared the flag', () => {
    const { source, press } = createFakeSource()
    let restoring = false
    blockReloadWhileRestoring(source, () => restoring)

    expect(press(keyDown('r', { control: true }))).toBe(false)
    expect(press(keyDown('F5'))).toBe(false)
    expect(press(keyDown('Alt'))).toBe(false)
    restoring = true
    expect(press(keyDown('F5'))).toBe(true)
    restoring = false
    expect(press(keyDown('F5'))).toBe(false)
  })
})
