import {
  app,
  shell,
  BrowserWindow,
  ipcMain,
  dialog,
  protocol,
  net,
  screen,
  session
} from 'electron'
import { join } from 'path'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import { count } from 'drizzle-orm'
import icon from '../../resources/icon.png?asset'
import { createDbClient, type DbClient } from './database/client'
import {
  getBackupSettingsPath,
  getDbPath,
  getDefaultBackupFolder,
  getMigrationsPath,
  getProductImagesPath
} from './database/db-path'
import { products } from './database/schema'
import { registerProductHandlers } from './ipc/register-product-handlers'
import { registerProductCsvHandlers } from './ipc/register-product-csv-handlers'
import { registerCategoryHandlers } from './ipc/register-category-handlers'
import { registerSaleHandlers } from './ipc/register-sale-handlers'
import { registerDashboardHandlers } from './ipc/register-dashboard-handlers'
import { registerSalesHistoryHandlers } from './ipc/register-sales-history-handlers'
import { registerMemberHandlers } from './ipc/register-member-handlers'
import { registerHeldCartHandlers } from './ipc/register-held-cart-handlers'
import { registerImageHandlers } from './ipc/register-image-handlers'
import { registerBackupHandlers } from './ipc/register-backup-handlers'
import { registerReceiptHandlers } from './ipc/register-receipt-handlers'
import { registerLabelHandlers } from './ipc/register-label-handlers'
import { registerReceivingHandlers } from './ipc/register-receiving-handlers'
import { registerWriteOffHandlers } from './ipc/register-write-off-handlers'
import { registerStockCountHandlers } from './ipc/register-stock-count-handlers'
import { registerMoneyHandlers } from './ipc/register-money-handlers'
import { createElectronReceiptPrinting } from './printing/electron-receipt-printing'
import { installQuitBackup } from './backup/quit-backup'
import { readLastDataWrite, recoverInterruptedRestore } from './backup/backup-service'
import { removeLeftoverSettingsTempFiles } from './backup/backup-settings'
import {
  blockCloseWhileRestoring,
  blockReloadWhileRestoring,
  relaunchAfterRestore,
  restartArgs,
  AFTER_RESTORE_ARG,
  RESTORED_DATA_ARG
} from './backup/restore-guard'

protocol.registerSchemesAsPrivileged([
  { scheme: 'app-image', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }
])

let dbClient: DbClient
let backupOnQuit: () => Promise<void> = async () => undefined
let isRestoring: () => boolean = () => false
let settleRestoreOnQuit: () => void = () => undefined

// A second copy would open the same database and write the same backup folder: it hands over to
// the running window and quits.
const isPrimaryInstance = app.requestSingleInstanceLock()
if (!isPrimaryInstance) {
  app.quit()
}

app.on('second-instance', () => {
  const [window] = BrowserWindow.getAllWindows()
  if (!window) {
    return
  }
  if (window.isMinimized()) {
    window.restore()
  }
  window.focus()
})

export function getDb(): DbClient {
  if (!dbClient) {
    throw new Error('Database not initialized yet')
  }
  return dbClient
}

function createWindow(): void {
  // Fit the work area: a 1366x768 screen leaves about 728px above the taskbar.
  const workArea = screen.getPrimaryDisplay().workAreaSize
  // Create the browser window.
  const mainWindow = new BrowserWindow({
    width: Math.min(1280, workArea.width),
    height: Math.min(800, workArea.height),
    minWidth: Math.min(1024, workArea.width),
    minHeight: Math.min(700, workArea.height),
    show: false,
    autoHideMenuBar: true,
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false
    }
  })

  mainWindow.on('ready-to-show', () => {
    mainWindow.show()
  })

  // While a restore replaces the data the window can't be closed or reloaded away from under it.
  blockCloseWhileRestoring(mainWindow, () => isRestoring())
  blockReloadWhileRestoring(mainWindow.webContents, () => isRestoring())

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  // HMR for renderer base on electron-vite cli.
  // Load the remote URL for development or the local html file for production.
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
// Some APIs can only be used after this event occurs.
app.whenReady().then(async () => {
  if (!isPrimaryInstance) {
    return
  }
  // Set app user model id for windows
  electronApp.setAppUserModelId('com.kotechasitz.pos')

  protocol.handle('app-image', (request) => {
    // path.basename strips any directory-traversal attempt from the
    // requested filename before it's joined onto the real storage path —
    // defense in depth, even though this app has no untrusted remote
    // content that could ever craft a malicious app-image:// URL.
    const filename = path.basename(decodeURIComponent(new URL(request.url).hostname))
    const filePath = join(getProductImagesPath(), filename)
    return net.fetch(pathToFileURL(filePath).toString())
  })

  // Default open or close DevTools by F12 in development
  // and ignore CommandOrControl + R in production.
  // see https://github.com/alex8088/electron-toolkit/tree/master/packages/utils
  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  removeLeftoverSettingsTempFiles(getBackupSettingsPath())
  let lastDataWrite: number | null
  try {
    recoverInterruptedRestore(getDbPath(), getProductImagesPath())
    lastDataWrite = await readLastDataWrite(getDbPath())
    dbClient = createDbClient(getDbPath(), getMigrationsPath())
  } catch (err) {
    dialog.showErrorBox(
      'Database Error',
      `Failed to open the local database:\n${err instanceof Error ? err.message : String(err)}`
    )
    app.quit()
    return
  }

  ipcMain.handle('db:health', () => {
    const [{ value }] = dbClient.db.select({ value: count() }).from(products).all()
    return { productCount: value }
  })

  registerProductHandlers(dbClient.db)
  registerProductCsvHandlers(dbClient.db)
  registerCategoryHandlers(dbClient.db)
  registerSaleHandlers(dbClient.db)
  registerDashboardHandlers(dbClient.db)
  registerSalesHistoryHandlers(dbClient.db)
  registerMemberHandlers(dbClient.db)
  registerHeldCartHandlers(dbClient.db)
  registerImageHandlers()
  const printing = createElectronReceiptPrinting()
  registerReceiptHandlers(dbClient.db, printing)
  registerLabelHandlers(dbClient.db, printing)
  registerReceivingHandlers(dbClient.db)
  registerWriteOffHandlers(dbClient.db)
  registerStockCountHandlers(dbClient.db)
  registerMoneyHandlers(dbClient.db)
  const backupHandlers = registerBackupHandlers({
    sqlite: dbClient.sqlite,
    closeDb: () => dbClient.sqlite.close(),
    dbPath: getDbPath(),
    imagesDir: getProductImagesPath(),
    settingsPath: getBackupSettingsPath(),
    defaultFolder: getDefaultBackupFolder(),
    relaunch: (dataReplaced) =>
      relaunchAfterRestore(
        app,
        session.defaultSession,
        restartArgs(process.argv.slice(1), dataReplaced)
      ),
    restoredOnLaunch: process.argv.includes(RESTORED_DATA_ARG)
  })
  backupOnQuit = backupHandlers.backupOnQuit
  isRestoring = backupHandlers.isRestoring
  settleRestoreOnQuit = backupHandlers.settleRestoreOnQuit

  createWindow()
  void backupHandlers.backupOnStartup(lastDataWrite, process.argv.includes(AFTER_RESTORE_ARG))

  app.on('activate', function () {
    // On macOS it's common to re-create a window in the app when the
    // dock icon is clicked and there are no other windows open.
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

// The backup runs while quitting is held (see installQuitBackup), then the database is closed.
installQuitBackup(
  app,
  () => backupOnQuit(),
  () => dbClient?.sqlite.close(),
  () => isRestoring()
)

app.on('will-quit', () => {
  settleRestoreOnQuit()
  dbClient?.sqlite.close()
})

// Quit when all windows are closed, except on macOS. There, it's common
// for applications and their menu bar to stay active until the user quits
// explicitly with Cmd + Q.
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

// In this file you can include the rest of your app's specific main process
// code. You can also put them in separate files and require them here.
