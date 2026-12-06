export const WEBSITE_LAYOUT_KEY = 'appearance.layout';

export const websiteLayoutOptions = [
  { value: 'original', label: 'Original storefront', description: 'The original illustrated homepage and featured product carousel.' },
  { value: 'clean', label: 'Clean Catalog', description: 'A simple centered introduction, compact category tiles and a clear product grid.' },
  { value: 'editorial', label: 'Editorial Boutique', description: 'A large shop or product photo, serif headlines and roomy product cards.' },
  { value: 'showcase', label: 'Product Showcase', description: 'Spotlight a featured product and bring the product grid above the categories.' },
  { value: 'gallery', label: 'Collection Gallery', description: 'Lead with a photo mosaic that gives shoppers a quick view of your collections.' },
  { value: 'quick', label: 'Quick Shop', description: 'Start with product search and category shortcuts, followed by a compact assortment.' },
];

export function websiteLayout(content) {
  const selected = content?.[WEBSITE_LAYOUT_KEY];
  return websiteLayoutOptions.some(option => option.value === selected) ? selected : 'original';
}
