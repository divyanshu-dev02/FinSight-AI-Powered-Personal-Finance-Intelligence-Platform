import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

const currencies=new Map<string,Intl.NumberFormat>();
export function formatCurrency(amount: number | string, currency = 'INR'):string {
  let fmt=currencies.get(currency);
  if (!fmt) {
    fmt=new Intl.NumberFormat('en-IN',{style:'currency',currency,minimumFractionDigits:2,maximumFractionDigits:4});
    currencies.set(currency,fmt);
  }
  return fmt.format(Number(amount));
}
const dayLabel = new Intl.DateTimeFormat('en-IN',{year:'numeric',month:'short',day:'numeric'});
export function formatDate(date: string | Date): string {
  return dayLabel.format(typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)
    ? new Date(`${date}T00:00:00`)
    : new Date(date));
}

