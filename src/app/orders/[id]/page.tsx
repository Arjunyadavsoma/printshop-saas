import { notFound, redirect } from 'next/navigation';

/**
 * /orders/[id] lives in the CUSTOMER namespace — it must never bounce a
 * customer into the shopkeeper portal (/shop/orders/:id → /shop/login).
 * Customer order detail lives on /track (by link/token) and /o/[token];
 * an unknown id here is simply a 404.
 */
export default async function CustomerOrderRoute({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!id) redirect('/');
  notFound();
}
