import { createTransport } from "nodemailer";

import { getTracer, withSpan } from "@karakeep/shared-server";
import { BRAND_NAME } from "@karakeep/shared/brand";
import serverConfig from "@karakeep/shared/config";
import type {
  ZProblemReportClientDiagnostics,
  ZProblemReportCategory,
} from "@karakeep/shared/types/problemReports";
import { escapeHtml } from "@karakeep/shared/utils/htmlUtils";

const tracer = getTracer("@karakeep/trpc");

function buildTransporter() {
  if (!serverConfig.email.smtp) {
    throw new Error("SMTP is not configured");
  }
  return createTransport({
    host: serverConfig.email.smtp.host,
    port: serverConfig.email.smtp.port,
    secure: serverConfig.email.smtp.secure,
    auth:
      serverConfig.email.smtp.user && serverConfig.email.smtp.password
        ? {
            user: serverConfig.email.smtp.user,
            pass: serverConfig.email.smtp.password,
          }
        : undefined,
  });
}

type Transporter = ReturnType<typeof buildTransporter>;

type Fn<Args extends unknown[] = unknown[]> = (
  transport: Transporter,
  ...args: Args
) => Promise<void>;

interface TracingOptions {
  silentFail?: boolean;
}

function withTracing<Args extends unknown[]>(
  name: string,
  fn: Fn<Args>,
  options: TracingOptions = {},
) {
  return async (...args: Args): Promise<void> => {
    if (options.silentFail && !serverConfig.email.smtp) {
      return;
    }
    const transporter = buildTransporter();
    await withSpan(tracer, name, {}, () => fn(transporter, ...args));
  };
}

export const sendVerificationEmail = withTracing(
  "sendVerificationEmail",
  async function sendVerificationEmail(
    transporter: Transporter,
    email: string,
    name: string,
    verificationUrl: string,
  ) {
    const mailOptions = {
      from: serverConfig.email.smtp!.from,
      to: email,
      subject: `Xác minh địa chỉ email của bạn — ${BRAND_NAME}`,
      html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h2>Chào mừng bạn đến với ${BRAND_NAME}, ${escapeHtml(name)}!</h2>
        <p>Vui lòng xác minh địa chỉ email của bạn bằng cách nhấn vào liên kết bên dưới:</p>
        <p>
          <a href="${verificationUrl}" style="background-color: #007bff; color: white; padding: 10px 20px; text-decoration: none; border-radius: 5px; display: inline-block;">
            Xác minh email
          </a>
        </p>
        <p>Nếu nút không hoạt động, bạn có thể sao chép và dán liên kết sau vào trình duyệt:</p>
        <p><a href="${verificationUrl}">${verificationUrl}</a></p>
        <p>Liên kết này sẽ hết hạn sau 24 giờ.</p>
        <p>Nếu bạn không tạo tài khoản, vui lòng bỏ qua email này.</p>
      </div>
    `,
      text: `
Chào mừng bạn đến với ${BRAND_NAME}, ${name}!

Vui lòng xác minh địa chỉ email của bạn bằng cách truy cập liên kết:
${verificationUrl}

Liên kết này sẽ hết hạn sau 24 giờ.

Nếu bạn không tạo tài khoản, vui lòng bỏ qua email này.
    `,
    };

    await transporter.sendMail(mailOptions);
  },
);

export const sendInviteEmail = withTracing(
  "sendInviteEmail",
  async function sendInviteEmail(
    transporter: Transporter,
    email: string,
    token: string,
    inviterName: string,
  ) {
    const inviteUrl = `${serverConfig.publicUrl}/invite/${encodeURIComponent(token)}`;

    const mailOptions = {
      from: serverConfig.email.smtp!.from,
      to: email,
      subject: `Bạn được mời tham gia ${BRAND_NAME}`,
      html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h2>Bạn được mời tham gia ${BRAND_NAME}!</h2>
        <p>${escapeHtml(inviterName)} đã mời bạn tham gia ${BRAND_NAME} — thư viện bookmark và nghiên cứu trực tuyến.</p>
        <p>Nhấn vào liên kết bên dưới để chấp nhận lời mời và tạo tài khoản:</p>
        <p>
          <a href="${inviteUrl}" style="background-color: #007bff; color: white; padding: 10px 20px; text-decoration: none; border-radius: 5px; display: inline-block;">
            Chấp nhận lời mời
          </a>
        </p>
        <p>Nếu nút không hoạt động, bạn có thể sao chép và dán liên kết sau vào trình duyệt:</p>
        <p><a href="${inviteUrl}">${inviteUrl}</a></p>

        <p>Nếu bạn không mong đợi lời mời này, vui lòng bỏ qua email này.</p>
      </div>
    `,
      text: `
Bạn được mời tham gia ${BRAND_NAME}!

${inviterName} đã mời bạn tham gia ${BRAND_NAME} — thư viện bookmark và nghiên cứu trực tuyến.

Chấp nhận lời mời bằng cách truy cập liên kết:
${inviteUrl}

Nếu bạn không mong đợi lời mời này, vui lòng bỏ qua email này.
    `,
    };

    await transporter.sendMail(mailOptions);
  },
);

export const sendPasswordResetEmail = withTracing(
  "sendPasswordResetEmail",
  async function sendPasswordResetEmail(
    transporter: Transporter,
    email: string,
    name: string,
    resetUrl: string,
  ) {
    const mailOptions = {
      from: serverConfig.email.smtp!.from,
      to: email,
      subject: `Đặt lại mật khẩu — ${BRAND_NAME}`,
      html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h2>Yêu cầu đặt lại mật khẩu</h2>
        <p>Xin chào ${escapeHtml(name)},</p>
        <p>Bạn đã yêu cầu đặt lại mật khẩu cho tài khoản ${BRAND_NAME}. Nhấn vào liên kết bên dưới để đặt lại mật khẩu:</p>
        <p>
          <a href="${resetUrl}" style="background-color: #007bff; color: white; padding: 10px 20px; text-decoration: none; border-radius: 5px; display: inline-block;">
            Đặt lại mật khẩu
          </a>
        </p>
        <p>Nếu nút không hoạt động, bạn có thể sao chép và dán liên kết sau vào trình duyệt:</p>
        <p><a href="${resetUrl}">${resetUrl}</a></p>
        <p>Liên kết này sẽ hết hạn sau 1 giờ.</p>
        <p>Nếu bạn không yêu cầu đặt lại mật khẩu, vui lòng bỏ qua email này. Mật khẩu của bạn sẽ không thay đổi.</p>
      </div>
    `,
      text: `
Xin chào ${name},

Bạn đã yêu cầu đặt lại mật khẩu cho tài khoản ${BRAND_NAME}. Truy cập liên kết để đặt lại mật khẩu:
${resetUrl}

Liên kết này sẽ hết hạn sau 1 giờ.

Nếu bạn không yêu cầu đặt lại mật khẩu, vui lòng bỏ qua email này. Mật khẩu của bạn sẽ không thay đổi.
    `,
    };

    await transporter.sendMail(mailOptions);
  },
);

export const sendListInvitationEmail = withTracing(
  "sendListInvitationEmail",
  async function sendListInvitationEmail(
    transporter: Transporter,
    email: string,
    inviterName: string,
    listName: string,
    listId: string,
  ) {
    const inviteUrl = `${serverConfig.publicUrl}/dashboard/lists?pendingInvitation=${encodeURIComponent(listId)}`;

    const mailOptions = {
      from: serverConfig.email.smtp!.from,
      to: email,
      subject: `${inviterName} đã mời bạn cộng tác trong danh sách "${listName}"`,
      html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h2>Bạn được mời cộng tác trong một danh sách!</h2>
        <p>${escapeHtml(inviterName)} đã mời bạn cộng tác trong danh sách <strong>"${escapeHtml(listName)}"</strong> trên ${BRAND_NAME}.</p>
        <p>Nhấn vào liên kết bên dưới để xem và chấp nhận hoặc từ chối lời mời:</p>
        <p>
          <a href="${inviteUrl}" style="background-color: #007bff; color: white; padding: 10px 20px; text-decoration: none; border-radius: 5px; display: inline-block;">
            Xem lời mời
          </a>
        </p>
        <p>Nếu nút không hoạt động, bạn có thể sao chép và dán liên kết sau vào trình duyệt:</p>
        <p><a href="${inviteUrl}">${inviteUrl}</a></p>
        <p>Bạn có thể chấp nhận hoặc từ chối lời mời trong bảng điều khiển ${BRAND_NAME}.</p>
        <p>Nếu bạn không mong đợi lời mời này, vui lòng bỏ qua email này hoặc từ chối trong bảng điều khiển.</p>
      </div>
    `,
      text: `
Bạn được mời cộng tác trong một danh sách!

${inviterName} đã mời bạn cộng tác trong danh sách "${listName}" trên ${BRAND_NAME}.

Xem lời mời bằng cách truy cập liên kết:
${inviteUrl}

Bạn có thể chấp nhận hoặc từ chối lời mời trong bảng điều khiển ${BRAND_NAME}.

Nếu bạn không mong đợi lời mời này, vui lòng bỏ qua email này hoặc từ chối trong bảng điều khiển.
    `,
    };

    await transporter.sendMail(mailOptions);
  },
  { silentFail: true },
);

export interface ProblemReportEmail {
  reportId: string;
  category: ZProblemReportCategory;
  description: string;
  reporter: {
    id: string;
    name?: string | null;
    email?: string | null;
    role?: string | null;
  };
  server: {
    version?: string;
    publicUrl: string;
    receivedAt: string;
  };
  diagnostics?: ZProblemReportClientDiagnostics;
}

const PROBLEM_REPORT_CATEGORY_LABELS: Record<ZProblemReportCategory, string> = {
  bug: "Có lỗi không hoạt động",
  content: "Nội dung bookmark / lỗi thu thập",
  performance: "Chậm hoặc hiệu năng kém",
  account: "Tài khoản hoặc đăng nhập",
  other: "Khác",
};

function problemReportSections(report: ProblemReportEmail) {
  const d = report.diagnostics;
  const fmt = (v: unknown) =>
    v === undefined || v === null || v === "" ? "—" : String(v);
  return {
    reporter: [
      ["User ID", report.reporter.id],
      ["Name", fmt(report.reporter.name)],
      ["Email", fmt(report.reporter.email)],
      ["Role", fmt(report.reporter.role)],
    ],
    server: [
      ["Report ID", report.reportId],
      ["Received at", report.server.receivedAt],
      ["Server version", fmt(report.server.version)],
      ["Instance URL", report.server.publicUrl],
    ],
    client: d
      ? [
          ["Page", fmt(d.pageUrl)],
          ["User agent", fmt(d.userAgent)],
          ["Language", fmt(d.language)],
          ["Timezone", fmt(d.timezone)],
          ["Viewport", fmt(d.viewport)],
          ["Screen", fmt(d.screen)],
          ["Pixel ratio", fmt(d.devicePixelRatio)],
          ["Theme", fmt(d.theme)],
          ["Online", fmt(d.online)],
          ["Client time", fmt(d.clientTimestamp)],
        ]
      : null,
    recentErrors: d?.recentErrors ?? [],
  };
}

function htmlTable(rows: string[][]) {
  return `<table style="border-collapse: collapse; width: 100%; font-size: 13px;">${rows
    .map(
      ([k, v]) =>
        `<tr><td style="padding: 4px 8px; color: #666; white-space: nowrap; vertical-align: top; border-bottom: 1px solid #eee;">${escapeHtml(k)}</td><td style="padding: 4px 8px; border-bottom: 1px solid #eee; word-break: break-all;">${escapeHtml(v)}</td></tr>`,
    )
    .join("")}</table>`;
}

function textTable(rows: string[][]) {
  return rows.map(([k, v]) => `  ${k}: ${v}`).join("\n");
}

export function buildProblemReportEmail(report: ProblemReportEmail) {
  const sections = problemReportSections(report);
  const categoryLabel = PROBLEM_REPORT_CATEGORY_LABELS[report.category];
  const firstLine = report.description.split(/\r?\n/)[0].trim().slice(0, 80);
  const subject = `[${BRAND_NAME} - báo cáo sự cố] ${categoryLabel}: ${firstLine}`;

  const errorsHtml =
    sections.recentErrors.length > 0
      ? sections.recentErrors
          .map(
            (e) =>
              `<div style="margin-bottom: 8px;"><div style="color: #666; font-size: 12px;">${escapeHtml(e.timestamp)}${e.source ? ` · ${escapeHtml(e.source)}` : ""}</div><pre style="margin: 2px 0 0; white-space: pre-wrap; word-break: break-all; background: #f6f6f6; padding: 6px; border-radius: 4px; font-size: 12px;">${escapeHtml(e.message)}</pre></div>`,
          )
          .join("")
      : `<p style="color: #666; font-size: 13px;">Không ghi nhận lỗi nào.</p>`;

  const html = `
      <div style="font-family: Arial, sans-serif; max-width: 700px; margin: 0 auto;">
        <h2 style="margin-bottom: 4px;">Báo cáo sự cố mới</h2>
        <p style="margin-top: 0; color: #666;">${escapeHtml(categoryLabel)}</p>
        <h3>Mô tả</h3>
        <div style="white-space: pre-wrap; background: #f6f6f6; padding: 12px; border-radius: 6px;">${escapeHtml(report.description)}</div>
        <h3>Người gửi</h3>
        ${htmlTable(sections.reporter)}
        <h3>Máy chủ</h3>
        ${htmlTable(sections.server)}
        <h3>Trình duyệt</h3>
        ${sections.client ? htmlTable(sections.client) : `<p style="color: #666; font-size: 13px;">Người dùng không chia sẻ chẩn đoán trình duyệt.</p>`}
        ${sections.client ? `<h3>Lỗi gần đây trên trình duyệt</h3>${errorsHtml}` : ""}
        <p style="color: #999; font-size: 12px; margin-top: 24px;">Trả lời email này để phản hồi trực tiếp cho người gửi.</p>
      </div>
    `;

  const errorsText =
    sections.recentErrors.length > 0
      ? sections.recentErrors
          .map(
            (e) =>
              `  [${e.timestamp}]${e.source ? ` (${e.source})` : ""} ${e.message}`,
          )
          .join("\n")
      : "  Không ghi nhận lỗi nào.";

  const text = `
Báo cáo sự cố mới: ${categoryLabel}

Mô tả:
${report.description}

Người gửi:
${textTable(sections.reporter)}

Máy chủ:
${textTable(sections.server)}

Trình duyệt:
${sections.client ? textTable(sections.client) : "  Người dùng không chia sẻ chẩn đoán trình duyệt."}
${sections.client ? `\nLỗi gần đây trên trình duyệt:\n${errorsText}\n` : ""}`;

  return { subject, html, text };
}

export const sendProblemReportEmail = withTracing(
  "sendProblemReportEmail",
  async function sendProblemReportEmail(
    transporter: Transporter,
    report: ProblemReportEmail,
  ) {
    const to = serverConfig.problemReports.email;
    if (!to) {
      throw new Error("PROBLEM_REPORTS_EMAIL is not configured");
    }
    const { subject, html, text } = buildProblemReportEmail(report);
    await transporter.sendMail({
      from: serverConfig.email.smtp!.from,
      to,
      replyTo: report.reporter.email ?? undefined,
      subject,
      html,
      text,
    });
  },
);
