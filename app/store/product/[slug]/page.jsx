import { cookies } from 'next/headers';
import { storeIdentity } from '@/lib/retail-public-security.js';
import { notFound } from 'next/navigation';
import Database from '@/lib/db/index.js';
import { publicProduct } from '@/lib/retail-storefront.js';
import { Product } from '@/components/store/storefront';
import ProductReviews from '@/components/storefront/product-reviews.jsx';
import { getProductReviewEligibility, getProductReviews } from '@/lib/product-reviews.js';
export const dynamic='force-dynamic';
async function load(params){const {slug}=await params;try{return await publicProduct(Database.getInstance(),slug);}catch(e){if(e.status===404||e.status===503)notFound();throw e;}}
export async function generateMetadata({params}){const p=await load(params);return {title:p.seo_title||p.title,description:p.seo_description||p.summary||p.title,openGraph:{title:p.seo_title||p.title,description:p.seo_description||p.summary||p.title,images:p.images.map(i=>({url:i.url,alt:i.alt||p.title}))},alternates:{canonical:`/store/product/${p.slug||p.id}`}};}
export default async function Page({params}){
  const db = Database.getInstance();
  const publicData = await load(params);
  const [identity, reviews] = await Promise.all([
    cookies().then(cookieStore => storeIdentity(db, { cookies: cookieStore })),
    getProductReviews(db, publicData.id),
  ]);
  const p = identity.customerId ? await publicProduct(db, publicData.slug || publicData.id, { customerId: identity.customerId }) : publicData;
  const reviewEligibility = await getProductReviewEligibility(db, p.id, identity);
  const schema = {'@context':'https://schema.org','@type':'Product',name:p.title,description:p.summary||p.title,image:p.images.map(i=>i.url),...(p.brand?{brand:{'@type':'Brand',name:p.brand}}:{})};
  return <>
    <script type="application/ld+json" dangerouslySetInnerHTML={{__html:JSON.stringify(schema).replace(/</g,'\\u003c')}}/>
    <Product initial={p}/>
    <div className="store-product">
      <ProductReviews key={p.id} productId={p.id} initial={reviews} eligibility={reviewEligibility} />
    </div>
  </>;
}
