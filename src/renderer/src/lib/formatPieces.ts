// "1 pc", "0 pcs", "5 pcs".
export function formatPieces(quantity: number): string {
  return `${quantity} ${quantity === 1 ? 'pc' : 'pcs'}`
}
