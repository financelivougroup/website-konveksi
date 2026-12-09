import { lazy } from 'react';

export const QR_CUSTOMER_PATH = '/qr-customer';
export const QrCustomerRoute = import.meta.env.VITE_QR_CUSTOMER_READY === 'true' ? lazy(() => import('./QrCustomerPage')) : null;
