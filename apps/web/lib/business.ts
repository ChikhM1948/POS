import type { BusinessType } from '@pos-dz/shared';

export function businessLabels(ar: boolean): Record<BusinessType, string> {
  return ar
    ? { retail: 'متجر', restaurant: 'مطعم', cafe: 'مقهى', fastfood: 'وجبات سريعة' }
    : { retail: 'Commerce', restaurant: 'Restaurant', cafe: 'Café', fastfood: 'Fast-food' };
}
