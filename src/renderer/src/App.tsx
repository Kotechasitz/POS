import { useEffect, useState } from 'react'
import ProductsPage from './features/products/ProductsPage'
import PosPage from './features/cart/PosPage'
import DashboardPage from './features/dashboard/DashboardPage'
import MoneyPage from './features/money/MoneyPage'
import SalesHistoryPage from './features/sales-history/SalesHistoryPage'
import BackupPage from './features/backup/BackupPage'
import MembersPage from './features/members/MembersPage'
import ReceiptSettingsPage from './features/receipt/ReceiptSettingsPage'
import StockCountPage from './features/stock-count/StockCountPage'
import { useLowStockStore } from './features/dashboard/useLowStockStore'

type Tab =
  | 'pos'
  | 'products'
  | 'stockCount'
  | 'dashboard'
  | 'money'
  | 'salesHistory'
  | 'members'
  | 'backup'
  | 'receipt'

function App(): React.JSX.Element {
  const [tab, setTab] = useState<Tab>('pos')
  const lowStockCount = useLowStockStore((state) => (state.error ? 0 : state.rows.length))
  const reloadLowStock = useLowStockStore((state) => state.reload)

  // On start and on every tab switch, since stock may have changed on the tab just left.
  // The Dashboard's Low Stock card reloads itself on mount, so entering it is skipped here.
  useEffect(() => {
    if (tab !== 'dashboard') {
      void reloadLowStock()
    }
  }, [tab, reloadLowStock])

  return (
    <div className="app-shell">
      <nav className="app-nav">
        <button
          type="button"
          className={`nav-tab ${tab === 'pos' ? 'is-active' : ''}`}
          onClick={() => setTab('pos')}
        >
          POS
        </button>
        <button
          type="button"
          className={`nav-tab ${tab === 'products' ? 'is-active' : ''}`}
          onClick={() => setTab('products')}
        >
          Products
        </button>
        <button
          type="button"
          className={`nav-tab ${tab === 'stockCount' ? 'is-active' : ''}`}
          onClick={() => setTab('stockCount')}
        >
          Stock Count
        </button>
        <button
          type="button"
          className={`nav-tab ${tab === 'dashboard' ? 'is-active' : ''}`}
          onClick={() => setTab('dashboard')}
        >
          Dashboard
          {lowStockCount > 0 && (
            <>
              {' '}
              {/* Sighted users see the number; screen readers hear what it counts. */}
              <span className="nav-badge">
                <span aria-hidden="true">{lowStockCount}</span>
                <span className="sr-only">{`${lowStockCount} low on stock`}</span>
              </span>
            </>
          )}
        </button>
        <button
          type="button"
          className={`nav-tab ${tab === 'money' ? 'is-active' : ''}`}
          onClick={() => setTab('money')}
        >
          Money
        </button>
        <button
          type="button"
          className={`nav-tab ${tab === 'salesHistory' ? 'is-active' : ''}`}
          onClick={() => setTab('salesHistory')}
        >
          Sales History
        </button>
        <button
          type="button"
          className={`nav-tab ${tab === 'members' ? 'is-active' : ''}`}
          onClick={() => setTab('members')}
        >
          Members
        </button>
        <button
          type="button"
          className={`nav-tab ${tab === 'backup' ? 'is-active' : ''}`}
          onClick={() => setTab('backup')}
        >
          Backup
        </button>
        <button
          type="button"
          className={`nav-tab ${tab === 'receipt' ? 'is-active' : ''}`}
          onClick={() => setTab('receipt')}
        >
          Receipt
        </button>
      </nav>
      <div className="app-content">
        {tab === 'pos' && <PosPage />}
        {tab === 'products' && <ProductsPage />}
        {tab === 'stockCount' && <StockCountPage />}
        {tab === 'dashboard' && <DashboardPage />}
        {tab === 'money' && <MoneyPage />}
        {tab === 'salesHistory' && <SalesHistoryPage />}
        {tab === 'members' && <MembersPage />}
        {tab === 'backup' && <BackupPage />}
        {tab === 'receipt' && <ReceiptSettingsPage />}
      </div>
    </div>
  )
}

export default App
