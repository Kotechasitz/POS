import { app, BrowserWindow, dialog } from 'electron'
import type { ReceiptPrinting, ReceiptWindow } from './receipt-printer'

// No preload and sandboxed: the page only holds the receipt HTML. JavaScript stays on so the
// content height can be measured.
function createHiddenReceiptWindow(): ReceiptWindow {
  const window = new BrowserWindow({
    show: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false }
  })
  const { webContents } = window
  return {
    loadFile: (filePath) => window.loadFile(filePath),
    // body, not documentElement: the root never measures shorter than the window.
    contentHeightPx: async () =>
      Number(await webContents.executeJavaScript('document.body.getBoundingClientRect().height')),
    listPrinters: async () => (await webContents.getPrintersAsync()).map((printer) => printer.name),
    print: (options) =>
      new Promise((resolve) => {
        webContents.print(options, (success, failureReason) => resolve({ success, failureReason }))
      }),
    printToPDF: (options) => webContents.printToPDF(options),
    close: () => {
      if (!window.isDestroyed()) {
        window.destroy()
      }
    }
  }
}

export function createElectronReceiptPrinting(): ReceiptPrinting {
  return {
    tempDir: app.getPath('temp'),
    createWindow: createHiddenReceiptWindow,
    chooseSavePath: async (defaultName) => {
      const result = await dialog.showSaveDialog({
        title: 'Save test receipt PDF',
        defaultPath: defaultName,
        filters: [{ name: 'PDF', extensions: ['pdf'] }]
      })
      return result.canceled || !result.filePath ? null : result.filePath
    }
  }
}
