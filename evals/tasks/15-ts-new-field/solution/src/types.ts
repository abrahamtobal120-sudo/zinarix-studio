export type Currency = 'MXN' | 'USD';

export interface Invoice {
  id: number;
  amount: number;
  currency: Currency;
}
