import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Source code · Karakeep TopicScanner",
  description:
    "AGPL-3.0 corresponding source offer for this modified Karakeep deployment.",
};

export default function SourceOfferPage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col gap-6 px-6 py-16 text-sm leading-relaxed">
      <h1 className="text-2xl font-semibold">
        Source code / Mã nguồn (AGPL-3.0)
      </h1>
      <p>
        This service runs a modified version of{" "}
        <a
          className="underline"
          href="https://github.com/karakeep-app/karakeep"
          rel="noopener noreferrer"
          target="_blank"
        >
          Karakeep
        </a>{" "}
        with the native TopicScanner port. Karakeep is licensed under the GNU
        Affero General Public License, version 3. As required by the AGPL-3.0,
        the complete corresponding source code of this modified version is
        available to every user of the service:
      </p>
      <p>
        <a
          className="font-medium underline"
          href="/agpl/karakeep-v6-source.tar.gz"
          download
        >
          Download corresponding source archive (karakeep-v6-source.tar.gz)
        </a>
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
        The archive includes the build files, database migrations, tests and
        documentation, and contains no environment secrets, user data or
        backups. / Kho mã nguồn không chứa khoá bí mật, dữ liệu người dùng hay
        bản sao lưu.
      </p>
      <p>
        <Link className="underline" href="/">
          Back / Quay lại
        </Link>
      </p>
    </main>
  );
}
