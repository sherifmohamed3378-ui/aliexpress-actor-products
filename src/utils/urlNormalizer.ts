export function normalizeAliExpressUrl(rawUrl: string): string {
  if (!rawUrl) return '';

  let url = rawUrl.trim();

  // 1️⃣ تحويل روابط الأقسام العادية /category/ إلى صيغة wholesale الخفيفة
  if (url.includes('/category/')) {
    const match = url.match(/\/category\/\d+\/([^.]+)\.html/);
    if (match && match[1]) {
      const categorySlug = match[1];
      url = `https://www.aliexpress.com/w/wholesale-${categorySlug}.html`;
    }
  }

  // 2️⃣ تنظيف الـ Double Slashes المكررة
  url = url.replace(/(https?:\/\/[^\/]+)\/+/g, '$1/');

  // 3️⃣ إجبار أي نطاق فرعي أو إقليمي (ar, es, fr, m, us... إلخ) على www.aliexpress.com
  if (url.includes('/item/')) {
    url = url.replace(/https?:\/\/[^\/]+\/item\//, 'https://www.aliexpress.com/item/');

    // ضبط معامل gatewayAdapt ليكون glo2en دائماً
    if (!url.includes('gatewayAdapt=')) {
      const separator = url.includes('?') ? '&' : '?';
      url = `${url}${separator}gatewayAdapt=glo2en`;
    } else {
      url = url.replace(/gatewayAdapt=[^&]+/, 'gatewayAdapt=glo2en');
    }
  }

  return url;
}