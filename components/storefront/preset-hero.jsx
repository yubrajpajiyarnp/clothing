import Link from 'next/link';
import { formatCurrency } from '@/lib/currency';
import { toPublicImageUrl } from '@/lib/public-image-url.js';
import { categoryHref } from '@/lib/storefront-links.js';

export default function PresetHero({ layout, content, categories, featuredProduct, onlineEnabled, children }) {
  const uploaded = toPublicImageUrl(content['home.hero_image']);
  const editorialImage = uploaded && uploaded !== '/storefront/kitty-hero.webp'
    ? { url: uploaded, alt: '' }
    : featuredProduct?.image
      ? { url: featuredProduct.image, alt: featuredProduct.name }
      : { url: categories.find(category => category.image)?.image, alt: '' };
  const hasVisual = (layout === 'editorial' && editorialImage.url) || (layout === 'showcase' && featuredProduct);
  const quick = layout === 'quick';

  return (
    <section className={`hero preset-hero${hasVisual ? ' preset-hero--visual' : ''}`}>
      <div className="wrap">
        <div className="preset-hero-copy">
          <h1>{content['home.headline']}{' '}<span className="line2">{content['home.headline_accent']}</span></h1>
          <p className="lede">{content['shop.intro']}</p>
          {quick && onlineEnabled ? (
            <form className="preset-search" action="/store" method="get" role="search" aria-label="Find products">
              <label htmlFor="preset-product-search" className="sr-only">Search products</label>
              <input id="preset-product-search" name="query" type="search" placeholder="Search products" maxLength={100} />
              <button className="btn btn-pink" type="submit">Search</button>
            </form>
          ) : children}
          {quick && categories.length > 0 && (
            <nav className="preset-category-links" aria-label="Shop by category">
              {categories.slice(0, 6).map(category => (
                <Link key={category.slug} href={categoryHref(category, onlineEnabled)}>{category.name}</Link>
              ))}
              <Link href="/categories">All categories</Link>
            </nav>
          )}
        </div>
        {layout === 'editorial' && editorialImage.url && (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img className="preset-editorial-photo" src={editorialImage.url} alt={editorialImage.alt} width="760" height="540" fetchPriority="high" />
        )}
        {layout === 'showcase' && featuredProduct && (
          <Link className="preset-spotlight" href={`/products/${featuredProduct.slug}`}>
            {featuredProduct.image && (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img src={featuredProduct.image} alt="" width="640" height="480" fetchPriority="high" />
            )}
            <span className="preset-spotlight-caption">
              <strong>{featuredProduct.name}</strong>
              {featuredProduct.price > 0 && <span>{formatCurrency(featuredProduct.price)}</span>}
              <span>View product <span aria-hidden="true">→</span></span>
            </span>
          </Link>
        )}
      </div>
    </section>
  );
}
