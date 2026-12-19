export const BRAND_NAME = "Sao Việt Bookmark";
// HTTP header values must be ASCII (ISO-8859-1); non-Latin brand names break
// the OpenAI SDK's header encoding.
export const BRAND_NAME_ASCII = "Sao Viet Bookmark";
export const BRAND_SHORT_NAME = "Sao Việt";
export const BRAND_URL = "https://topic.aisaoviet.com";
export const BRAND_DESCRIPTION =
  "Thư viện bookmark và nghiên cứu trực tuyến — lưu, phân tích, theo dõi và chia sẻ tri thức từ nhiều nguồn.";
export const BRAND_ATTRIBUTION =
  "Sao Việt Bookmark — dựa trên Karakeep (AGPL-3.0)";
export const BRAND_USER_AGENT = `SaoVietBookmark/7.0 (+${BRAND_URL})`;
export const BRAND_USER_AGENT_BROWSER = `Mozilla/5.0 (compatible; SaoVietBookmark/7.0; +${BRAND_URL})`;

// Retained for AGPL attribution, migration and compatibility code.
export const UPSTREAM_PROJECT_NAME = "Karakeep";
export const UPSTREAM_PROJECT_URL = "https://github.com/karakeep-app/karakeep";
