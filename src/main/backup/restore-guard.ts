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
