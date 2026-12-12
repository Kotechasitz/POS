// No imports: the renderer reads this, and label.ts would pull jsbarcode into its bundle.
// One 34-39 mm label per copy on a single page; 100 copies (~3.9 m) hung the Windows print job.
export const LABEL_MAX_COPIES = 50
