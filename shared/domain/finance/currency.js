/**
 * shared/domain/finance/currency.js
 * Locale-aware currency formatting utility using Intl.NumberFormat.
 */

export function formatCurrency(amount, {
  currency = 'INR',
  locale = 'en-IN',
  minimumFractionDigits,
  maximumFractionDigits = 2
} = {}) {
  const numeric = Number(amount);
  const safeValue = Number.isFinite(numeric) ? numeric : 0;
  const resolvedMin = minimumFractionDigits !== undefined
    ? minimumFractionDigits
    : (Number.isInteger(safeValue) ? 0 : Math.min(2, maximumFractionDigits));
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
      minimumFractionDigits: resolvedMin,
      maximumFractionDigits
    }).format(safeValue);
  } catch {
    const symbol = currency === 'USD' ? '$' : currency === 'EUR' ? '€' : currency === 'GBP' ? '£' : '₹';
    return `${symbol}${safeValue.toFixed(maximumFractionDigits === 0 ? 0 : 2)}`;
  }
}

export function formatMinorCurrency(amountMinor, options = {}) {
  const minor = Number(amountMinor);
  return formatCurrency(Number.isFinite(minor) ? minor / 100 : 0, options);
}
