import { PRIVATE_PATHS, siteUrl } from '../lib/seo';

// /robots.txt: cho bot đọc trang công khai, chặn khu vực cần đăng nhập, và chỉ tới sitemap.
export default function robots() {
  return {
    rules: { userAgent: '*', allow: '/', disallow: PRIVATE_PATHS },
    sitemap: `${siteUrl()}/sitemap.xml`,
  };
}
