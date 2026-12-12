import { NextRequest, NextResponse } from 'next/server';
import { escapeHtml } from '@/lib/sequences/email-format';
import { verifyUnsubscribeToken } from '@/lib/sequences/unsubscribe';
import { SequenceGraphRepository } from '@/repositories/sequence-graph.repository';
export const dynamic = 'force-dynamic';

/**
 * Public unsubscribe link from sequence emails. GET only shows a confirmation
 * page, so link scanners that prefetch URLs cannot unsubscribe anyone; the
 * button (and RFC 8058 one-click clients) POST. The signed token is the only
 * authority: it names the workspace and address and cannot be forged.
 */

function page(title: string, body: string, status = 200) {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${escapeHtml(title)}</title>
<style>body{font-family:Arial,Helvetica,sans-serif;background:#f8fafc;color:#0f172a;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0}main{background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:32px;max-width:420px;text-align:center}button{background:#4f46e5;color:#fff;border:0;border-radius:8px;padding:10px 18px;font-size:14px;cursor:pointer}p{color:#475569;font-size:14px;line-height:1.5}</style></head>
<body><main><h1 style="font-size:20px">${escapeHtml(title)}</h1>${body}</main></body></html>`;
  return new NextResponse(html, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'Referrer-Policy': 'no-referrer' } });
}

const invalid = () => page('Link not valid', '<p>This unsubscribe link is not valid or has been changed. Reply to the email instead and the sender will stop.</p>', 400);

export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get('t') ?? '';
  const payload = verifyUnsubscribeToken(token);
  if (!payload) return invalid();
  return page('Unsubscribe', `<p>Stop receiving these emails at <b>${escapeHtml(payload.e)}</b>?</p>
<form method="post" action="?t=${encodeURIComponent(token)}"><button type="submit">Unsubscribe</button></form>`);
}

export async function POST(request: NextRequest) {
  const token = request.nextUrl.searchParams.get('t') ?? '';
  const payload = verifyUnsubscribeToken(token);
  if (!payload) return invalid();
  try {
    await SequenceGraphRepository.suppress(payload.w, payload.e, 'Unsubscribed via the email link', 'unsubscribed');
  } catch {
    return page('Something went wrong', '<p>We could not record this right now. Please try again in a few minutes, or reply to the email.</p>', 503);
  }
  return page('You are unsubscribed', `<p>${escapeHtml(payload.e)} will not receive further emails from these sequences.</p>`);
}
