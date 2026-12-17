import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import nodemailer from "nodemailer";
import { renderToBuffer } from "@react-pdf/renderer";
import { createClient } from "@/utils/supabase/server";
import { isAuthSkipEnabled } from "@/lib/auth-skip";
import { getCompany } from "@/lib/company";
import { buildQuoteView } from "@/lib/estimate-print";
import EstimatePdf from "@/lib/pdf/EstimatePdf";
import { handleMail, isMailRequest, settings, MAIL_COOKIE, SESSION_SECONDS } from "@/lib/estimate-mail";

export const runtime = "nodejs";
export const maxDuration = 60;

function transport(sender, password) {
  return nodemailer.createTransport({
    host: "smtp.gmail.com", port: 465, secure: true, pool: false,
    auth: { user: sender, pass: password }, tls: { minVersion: "TLSv1.2" },
    connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 15000,
    disableFileAccess: true, disableUrlAccess: true,
  });
}
async function transmit({ sender, password, recipient, subject, body, filename, pdf, id }) {
  const smtp = transport(sender, password);
  try {
    return await smtp.sendMail({
      from: { name: getCompany().name || "丹内建機サービス", address: sender },
      to: [{ address: recipient, name: "" }],
      envelope: { from: sender, to: [recipient] },
      messageId: "<" + id + "@gmail.com>",
      subject, text: body,
      attachments: [{ filename, content: pdf, contentType: "application/pdf" }],
    });
  } finally { smtp.close(); }
}
async function verify(sender, password) {
  const smtp = transport(sender, password);
  try { await smtp.verify(); } finally { smtp.close(); }
}
async function render(estimate, materials) {
  const company = getCompany();
  const view = buildQuoteView(estimate, materials, company, { showLaborDetail: false });
  return renderToBuffer(<EstimatePdf estimate={estimate} company={company} view={view} />);
}

function json(data, status) {
  return NextResponse.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request, { params }) {
  if (isAuthSkipEnabled()) return json({ error: "送信できません。" }, 403);
  if (!isMailRequest(request)) {
    return json({ error: "送信元を確認してください。" }, 403);
  }
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) return json({ error: "ログインし直してください。" }, 401);
  const { id } = await params;
  if (Number(request.headers.get("content-length")) > 2100000) return json({ error: "データが大きすぎます。" }, 413);
  const input = await request.json().catch(() => null);
  try {
    const result = await handleMail({ db, userId: user.id, id, config: settings(),
      cookie: (await cookies()).get(MAIL_COOKIE)?.value, input, render, verify, transmit });
    const response = json(result.data, result.code);
    if (result.cookie !== undefined) response.cookies.set(MAIL_COOKIE, result.cookie, {
      httpOnly: true, secure: true, sameSite: "strict", path: "/", maxAge: result.cookie ? SESSION_SECONDS : 0,
    });
    return response;
  } catch {
    return json({ error: "処理結果を取得できませんでした。再送の前に履歴をご確認ください。" }, 503);
  }
}
