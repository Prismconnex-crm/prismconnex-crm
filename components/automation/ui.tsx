'use client';

import type { ReactNode } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';

export const card = 'rounded-xl border border-slate-200 bg-white dark:border-[#22304A] dark:bg-[#111B2E]';
export const button = 'inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[13px] font-medium text-slate-700 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:cursor-not-allowed disabled:opacity-50 dark:border-[#334155] dark:bg-transparent dark:text-slate-200 dark:hover:bg-slate-800';
export const primary = 'inline-flex items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-[13px] font-medium text-white hover:bg-indigo-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 disabled:cursor-not-allowed disabled:opacity-50';
export const danger = 'inline-flex items-center justify-center gap-1.5 rounded-lg bg-red-600 px-3 py-1.5 text-[13px] font-medium text-white hover:bg-red-700 disabled:opacity-50';
export const input = 'w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[13px] text-slate-800 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 disabled:opacity-60 dark:border-[#334155] dark:bg-[#0B1424] dark:text-slate-100';
export const label = 'mb-1 block text-[12px] font-medium text-slate-600 dark:text-slate-400';

export class RequestError extends Error {
  constructor(message: string, public status: number, public setupRequired = false, public details?: unknown) { super(message); }
}

export async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: 'no-store', ...options, headers: { 'Content-Type': 'application/json', ...options?.headers } });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new RequestError(data?.error?.message || 'Something went wrong. Please try again.', response.status, Boolean(data?.error?.details?.setupRequired), data?.error?.details);
  }
  return data as T;
}

export function Field({ title, children, hint }: { title: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block">
      <span className={label}>{title}</span>
      {children}
      {hint && <span className="mt-1 block text-[11px] text-slate-500">{hint}</span>}
    </label>
  );
}

export function ConfirmDialog({ open, title, body, confirm, destructive, onConfirm, onClose }: {
  open: boolean; title: string; body: string; confirm: string; destructive?: boolean; onConfirm: () => void; onClose: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-md bg-white text-slate-800 dark:bg-[#111B2E] dark:text-slate-100">
        <DialogHeader>
          <DialogTitle className="text-[16px]">{title}</DialogTitle>
          <DialogDescription className="text-[13px] text-slate-600 dark:text-slate-400">{body}</DialogDescription>
        </DialogHeader>
        <DialogFooter className="mt-4 gap-2">
          <button type="button" className={button} onClick={onClose}>Cancel</button>
          <button type="button" className={destructive ? danger : primary} onClick={() => { onConfirm(); onClose(); }}>{confirm}</button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const TONES: Record<string, string> = {
  active: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300',
  succeeded: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300',
  paused: 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300',
  waiting: 'bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300',
  pending: 'bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300',
  running: 'bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300',
  awaiting_approval: 'bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300',
  failed: 'bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-300',
  review: 'bg-orange-100 text-orange-800 dark:bg-orange-500/15 dark:text-orange-300',
  uncertain: 'bg-orange-100 text-orange-800 dark:bg-orange-500/15 dark:text-orange-300',
  replied: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300',
  completed: 'bg-teal-100 text-teal-700 dark:bg-teal-500/15 dark:text-teal-300',
  processing: 'bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300',
};

export function StatusBadge({ status }: { status: string }) {
  return (
    <span className={`inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium ${TONES[status] ?? 'bg-slate-100 text-slate-600 dark:bg-slate-500/20 dark:text-slate-300'}`}>
      {status.replace(/_/g, ' ')}
    </span>
  );
}

export function formatDate(value: string | null | undefined) {
  if (!value) return '—';
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}

export type Member = { userId: string; name: string; email: string; role: string };
/** Conditional sequences an automation can enroll leads into. */
export type SequenceOption = { id: string; name: string; status: string };
export type WebhookOption = { id: string; name: string; isActive: boolean };
