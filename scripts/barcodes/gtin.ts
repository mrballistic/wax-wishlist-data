/** Whether a UPC-A or EAN-13's last digit is the one its others call for. */
export function hasValidCheckDigit(digits: string): boolean {
  if (!/^(?:\d{12}|\d{13})$/.test(digits)) return false
  const sum = [...digits.slice(0, -1)]
    .reverse()
    .reduce((total, d, i) => total + Number(d) * (i % 2 === 0 ? 3 : 1), 0)
  return (10 - (sum % 10)) % 10 === Number(digits.at(-1))
}

/** Digits only, and an EAN-13 that is a UPC-A with a zero in front as the UPC-A: one code, one spelling. */
export function barcodeDigits(printed: string): string {
  const digits = printed.replace(/\D/g, '')
  return digits.length === 13 && digits.startsWith('0') ? digits.slice(1) : digits
}
