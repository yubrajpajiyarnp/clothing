import { Catalog } from '@/components/store/storefront';
export default async function Page({ searchParams }) {
  const { query } = await searchParams;
  const search = typeof query === 'string' ? query.trim().slice(0, 100) : '';
  return <Catalog key={search} initialQuery={search} />;
}
