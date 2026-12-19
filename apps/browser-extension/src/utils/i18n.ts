import usePluginSettings from "./settings";

type Dict = Record<string, string>;

const vi: Dict = {
  "common.back": "Quay lại",
  "common.cancel": "Hủy",
  "common.save": "Lưu",
  "common.open": "Mở",
  "common.deleteBookmark": "Xóa dấu trang",
  "common.settings": "Cài đặt",
  "common.close": "Đóng",
  "common.openApp": "Mở Sao Việt Bookmark",
  "common.reload": "Tải lại",

  "save.errorTitle": "Không thể lưu trang này",
  "save.noLink": "Thẻ này không có liên kết để lưu.",
  "save.onlyWeb": "Chỉ có thể lưu trang web (http:// và https://).",
  "save.heading": "Lưu vào Sao Việt Bookmark",
  "save.title": "Tiêu đề",
  "save.untitled": "Chưa có tiêu đề",
  "save.text": "Nội dung",
  "save.note": "Ghi chú",
  "save.optional": "(không bắt buộc)",
  "save.notePlaceholder": "Vì sao bạn lưu trang này?",
  "save.private": "Lưu riêng tư",
  "save.submit": "Lưu dấu trang",
  "save.saving": "Đang lưu vào Sao Việt Bookmark…",
  "save.capturing": "Đang chụp trang…",
  "save.savedSubtitle": "Đã lưu vào Sao Việt Bookmark",

  "signin.email": "Email",
  "signin.password": "Mật khẩu",
  "signin.apiKey": "Khóa API",
  "signin.pasteKey": "Dán khóa của bạn",
  "signin.signIn": "Đăng nhập",
  "signin.signingIn": "Đang đăng nhập…",
  "signin.connectionError":
    "Không thể kết nối tới máy chủ Sao Việt Bookmark. Hãy kiểm tra địa chỉ máy chủ và kết nối mạng rồi thử lại.",
  "signin.badCreds": "Email hoặc mật khẩu không đúng.",
  "signin.badKey": "Khóa API này không hợp lệ.",
  "signin.changeServer": "Đổi máy chủ",
  "signin.useApiKey": "Dùng khóa API",
  "signin.usePassword": "Dùng mật khẩu",
  "signin.newHere": "Chưa có tài khoản Sao Việt Bookmark?",
  "signin.createAccount": "Trang đăng ký",
  "signin.adminNote":
    "Đăng ký công khai đang đóng; tài khoản do quản trị viên cấp qua lời mời.",

  "server.title": "Máy chủ",
  "server.address": "Địa chỉ máy chủ",
  "server.hint":
    "Dùng https://topic.aisaoviet.com cho Sao Việt Bookmark hoặc địa chỉ phiên bản tự lưu trữ của bạn.",
  "server.customHeaders": "Header tùy chỉnh",
  "server.headersHint":
    "Được gửi kèm mọi yêu cầu. Hữu ích khi đứng sau proxy xác thực như Cloudflare Access.",
  "server.name": "Tên",
  "server.value": "Giá trị",
  "server.addHeader": "Thêm header",
  "server.removeHeader": "Xóa header",
  "server.required": "Địa chỉ máy chủ là bắt buộc",
  "server.invalid": "Địa chỉ máy chủ phải bắt đầu bằng http:// hoặc https://",

  "options.title": "Cài đặt",
  "options.account": "Tài khoản",
  "options.signOut": "Đăng xuất",
  "options.notSignedIn": "Chưa đăng nhập",
  "options.error": "Đã xảy ra lỗi",
  "options.saving": "Lưu",
  "options.autoSave": "Tự động lưu khi mở",
  "options.autoSaveDesc":
    "Lưu trang ngay khi mở tiện ích. Khi tắt, bạn sẽ xác nhận trước khi lưu.",
  "options.autoSavePrivate": "Tự động lưu ở chế độ riêng tư",
  "options.autoSavePrivateDesc":
    "Mặc định tắt: bản lưu tự động chia sẻ với cộng đồng. Bật để mọi lần lưu tự động luôn riêng tư.",
  "options.clientCrawl": "Chụp trang phía trình duyệt",
  "options.clientCrawlDesc":
    "Chụp trang đúng như bạn đang thấy. Chậm hơn và cần quyền đọc các trang bạn lưu.",
  "options.includeImages": "Bao gồm ảnh",
  "options.includeImagesDesc": "Làm thời gian tải lên lâu hơn.",
  "options.badge": "Huy hiệu thanh công cụ",
  "options.showBadge": "Hiện huy hiệu trên trang đã lưu",
  "options.showBadgeDesc":
    "Đánh dấu biểu tượng công cụ khi trang hiện tại đã được lưu.",
  "options.cacheBadge": "Lưu đệm trạng thái huy hiệu",
  "options.cacheBadgeDesc":
    "Ít yêu cầu tới máy chủ hơn nhưng huy hiệu có thể cũ.",
  "options.cacheDuration": "Thời gian lưu đệm",
  "options.seconds": "giây",
  "options.appearance": "Giao diện",
  "options.theme": "Chủ đề",
  "options.light": "Sáng",
  "options.dark": "Tối",
  "options.system": "Theo hệ thống",
  "options.language": "Ngôn ngữ",
  "options.languageDesc": "Ngôn ngữ hiển thị của tiện ích.",
  "options.vi": "Tiếng Việt",
  "options.en": "English",

  "saved.hoarded": "Đã lưu!",
  "saved.notFoundTitle": "Không tìm thấy dấu trang",
  "saved.notFoundBody": "Dấu trang này không tồn tại.",
  "saved.deleteError": "Không thể xóa dấu trang",
  "saved.title": "Tiêu đề",
  "saved.note": "Ghi chú",
  "saved.tags": "Thẻ",
  "saved.lists": "Danh sách",
  "saved.open": "Mở",

  "deleted.title": "Đã xóa dấu trang",
  "deleted.body": "Trang này đã bị xóa khỏi Sao Việt Bookmark.",
};

const en: Dict = {
  "common.back": "Back",
  "common.cancel": "Cancel",
  "common.save": "Save",
  "common.open": "Open",
  "common.deleteBookmark": "Delete bookmark",
  "common.settings": "Settings",
  "common.close": "Close",
  "common.openApp": "Open Sao Việt Bookmark",
  "common.reload": "Reload",

  "save.errorTitle": "Couldn't save this page",
  "save.noLink": "This tab doesn't have a link to save.",
  "save.onlyWeb": "Only web pages (http:// and https://) can be saved.",
  "save.heading": "Save to Sao Việt Bookmark",
  "save.title": "Title",
  "save.untitled": "Untitled",
  "save.text": "Text",
  "save.note": "Note",
  "save.optional": "(optional)",
  "save.notePlaceholder": "Why are you saving this?",
  "save.private": "Save privately",
  "save.submit": "Save bookmark",
  "save.saving": "Saving to Sao Việt Bookmark…",
  "save.capturing": "Capturing page…",
  "save.savedSubtitle": "Saved to Sao Việt Bookmark",

  "signin.email": "Email",
  "signin.password": "Password",
  "signin.apiKey": "API key",
  "signin.pasteKey": "Paste your key",
  "signin.signIn": "Sign in",
  "signin.signingIn": "Signing in…",
  "signin.connectionError":
    "Couldn't connect to this Sao Việt Bookmark server. Check the server address and your internet connection, then try again.",
  "signin.badCreds": "Incorrect email or password.",
  "signin.badKey": "That API key isn't valid.",
  "signin.changeServer": "Change server",
  "signin.useApiKey": "Use an API key instead",
  "signin.usePassword": "Use your password instead",
  "signin.newHere": "New to Sao Việt Bookmark?",
  "signin.createAccount": "Sign-up page",
  "signin.adminNote":
    "Public signup is closed; accounts are issued by an administrator via invite.",

  "server.title": "Server",
  "server.address": "Server address",
  "server.hint":
    "Use https://topic.aisaoviet.com for Sao Việt Bookmark, or the address of your self-hosted instance.",
  "server.customHeaders": "Custom headers",
  "server.headersHint":
    "Sent with every request. Useful behind an auth proxy such as Cloudflare Access.",
  "server.name": "Name",
  "server.value": "Value",
  "server.addHeader": "Add header",
  "server.removeHeader": "Remove header",
  "server.required": "Server address is required",
  "server.invalid": "Server address must start with http:// or https://",

  "options.title": "Settings",
  "options.account": "Account",
  "options.signOut": "Sign out",
  "options.notSignedIn": "Not signed in",
  "options.error": "Something went wrong",
  "options.saving": "Saving",
  "options.autoSave": "Auto-save on open",
  "options.autoSaveDesc":
    "Save the page as soon as you open the extension. When off, you'll confirm first.",
  "options.autoSavePrivate": "Auto-save privately",
  "options.autoSavePrivateDesc":
    "Off by default: auto-saved bookmarks are shared with the community. Turn on to keep automatic saves private.",
  "options.clientCrawl": "Client-side crawling",
  "options.clientCrawlDesc":
    "Capture the page in your browser, exactly as you see it. Slower, and needs permission to read pages you save.",
  "options.includeImages": "Include images",
  "options.includeImagesDesc": "Makes the upload slower.",
  "options.badge": "Toolbar badge",
  "options.showBadge": "Show badge on saved pages",
  "options.showBadgeDesc":
    "Mark the toolbar icon when the current page is already saved.",
  "options.cacheBadge": "Cache badge status",
  "options.cacheBadgeDesc":
    "Fewer requests to your server, but the badge can be stale.",
  "options.cacheDuration": "Cache duration",
  "options.seconds": "sec",
  "options.appearance": "Appearance",
  "options.theme": "Theme",
  "options.light": "Light mode",
  "options.dark": "Dark mode",
  "options.system": "System mode",
  "options.language": "Language",
  "options.languageDesc": "Display language for the extension.",
  "options.vi": "Tiếng Việt",
  "options.en": "English",

  "saved.hoarded": "Hoarded!",
  "saved.notFoundTitle": "Bookmark not found",
  "saved.notFoundBody": "This bookmark doesn't exist.",
  "saved.deleteError": "Couldn't delete bookmark",
  "saved.title": "Title",
  "saved.note": "Note",
  "saved.tags": "Tags",
  "saved.lists": "Lists",
  "saved.open": "Open",

  "deleted.title": "Bookmark deleted",
  "deleted.body": "This page was removed from Sao Việt Bookmark.",
};

export function useExtI18n() {
  const { settings } = usePluginSettings();
  const lang = settings.lang ?? "vi";
  const table = lang === "en" ? en : vi;
  const t = (key: string) => table[key] ?? en[key] ?? key;
  return { t, lang };
}
