import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Mã nguồn · Sao Việt Bookmark",
  description:
    "AGPL-3.0 corresponding source offer for this modified Sao Việt Bookmark deployment (based on Karakeep).",
};

export default function SourceOfferPage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col gap-6 px-6 py-16 text-sm leading-relaxed">
      <h1 className="text-2xl font-semibold">
        Mã nguồn / Source code (AGPL-3.0)
      </h1>
      <p>
        Dịch vụ này chạy <strong>Sao Việt Bookmark</strong>, một phiên bản đã
        được sửa đổi dựa trên{" "}
        <a
          className="underline"
          href="https://github.com/karakeep-app/karakeep"
          rel="noopener noreferrer"
          target="_blank"
        >
          Karakeep
        </a>{" "}
        (GNU Affero General Public License, phiên bản 3) cùng bản chuyển gốc
        TopicScanner. Thay đổi so với bản gốc gồm: đổi thương hiệu thành Sao
        Việt Bookmark, giao diện tiếng Việt mặc định, chia sẻ bookmark cho cộng
        đồng, tin liên quan, khôi phục các tính năng AI/OCR/embedding/sao lưu
        của Karakeep, vá lỗi bảo mật và các bản sửa lỗi khác — được thực hiện
        ngày 2026-12-19. Theo AGPL-3.0, toàn bộ mã nguồn tương ứng của phiên bản
        đã sửa đổi này được cung cấp cho mọi người dùng dịch vụ:
      </p>
      <p>
        <a
          className="font-medium underline"
          href="/agpl/saoviet-v8.0.0-source.tar.gz"
          download
        >
          Tải mã nguồn tương ứng (saoviet-v8.0.0-source.tar.gz)
        </a>
      </p>
      <p className="text-muted-foreground">
        Phiên bản trước (V7.0.0, 2026-12-19) được lưu trữ:{" "}
        <a
          className="underline"
          href="/agpl/saoviet-v7.0.0-source.tar.gz"
          download
        >
          saoviet-v7.0.0-source.tar.gz
        </a>
        . Phiên bản V6 (2026-12-19):{" "}
        <a
          className="underline"
          href="/agpl/karakeep-v6-source.tar.gz"
          download
        >
          karakeep-v6-source.tar.gz
        </a>
        .
      </p>
      <p>
        Dịch vụ này chạy phiên bản Karakeep đã được sửa đổi (cổng TopicScanner
        gốc). Theo giấy phép GNU Affero General Public License v3, toàn bộ mã
        nguồn tương ứng của phiên bản đã sửa đổi được cung cấp cho mọi người
        dùng dịch vụ qua liên kết tải ở trên. Mã nguồn gốc của Karakeep nằm tại{" "}
        <a
          className="underline"
          href="https://github.com/karakeep-app/karakeep"
          rel="noopener noreferrer"
          target="_blank"
        >
          github.com/karakeep-app/karakeep
        </a>
        .
      </p>
      <p className="text-muted-foreground">
        Kho mã nguồn đầy đủ gồm mã nguồn ứng dụng, tệp build, migration cơ sở dữ
        liệu, kiểm thử và tài liệu; không chứa khoá bí mật, dữ liệu người dùng
        hay bản sao lưu. / The archive includes build files, database
        migrations, tests and documentation, and contains no environment
        secrets, user data or backups.
      </p>
      <p>
        <Link className="underline" href="/">
          Quay lại / Back
        </Link>
      </p>
    </main>
  );
}
