'use client';

import { memo } from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { AlertTriangle, Bell, ClipboardCheck, Clock, GitBranch, Linkedin, Mail, OctagonX, Phone, ShieldCheck, Zap } from 'lucide-react';
import type { AutomationNode } from '@/models/automation';
import { KIND_STYLES, kindOf, labelOf, summarize, type NodeKind } from '@/lib/automation/canvas';

/** `view` lets other catalogues (sequences) supply their own labels; Automation falls back to its own. */
export type NodeView = { kind: NodeKind; label: string; summary: string; kindLabel?: string; icon?: 'mail' | 'phone' | 'linkedin' | 'task' };
export type AutomationFlowNode = Node<{ node: AutomationNode; error?: string; view?: NodeView }, 'automation'>;

const ICONS = { trigger: Zap, condition: GitBranch, delay: Clock, action: Bell, stop: OctagonX } as const;
const EXTRA_ICONS = { mail: Mail, phone: Phone, linkedin: Linkedin, task: ClipboardCheck } as const;
const handle = '!h-3 !w-3 !border-2 !border-white dark:!border-[#111B2E]';

function AutomationNodeView({ data, selected }: NodeProps<AutomationFlowNode>) {
  const { node, error } = data;
  const view: NodeView = data.view ?? { kind: kindOf(node.type), label: labelOf(node.type), summary: summarize(node) };
  const kind = view.kind;
  const style = KIND_STYLES[kind];
  const Icon = view.icon ? EXTRA_ICONS[view.icon] : node.type === 'send_email' || node.type === 'internal_email' ? Mail : ICONS[kind];
  const gated = Boolean((node.config as { requireApproval?: boolean }).requireApproval);

  return (
    <div
      className={`w-[230px] rounded-xl border-2 bg-white px-3 py-2.5 shadow-sm transition-shadow dark:bg-[#111B2E] ${style.ring} ${selected ? 'shadow-lg ring-2 ring-indigo-500/60' : ''} ${error ? '!border-red-500' : ''}`}
      aria-label={`${view.label} step`}
    >
      {kind !== 'trigger' && <Handle type="target" position={Position.Top} className={handle} style={{ background: style.dot }} />}
      <div className="flex items-center gap-2">
        <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md ${style.chip}`}>
          <Icon className="h-3.5 w-3.5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">{view.kindLabel ?? kind}</div>
          <div className="truncate text-[13px] font-semibold text-slate-800 dark:text-slate-100">{view.label}</div>
        </div>
        {gated && <span title="Needs approval before it runs"><ShieldCheck className="h-4 w-4 text-violet-500" aria-label="Needs approval" /></span>}
        {error && <span title={error}><AlertTriangle className="h-4 w-4 text-red-500" aria-label={error} /></span>}
      </div>
      {view.summary && <div className="mt-1.5 truncate text-[12px] text-slate-500 dark:text-slate-400">{view.summary}</div>}

      {kind === 'condition' ? (
        <>
          <Handle id="yes" type="source" position={Position.Bottom} className={handle} style={{ left: '28%', background: '#10b981' }} />
          <Handle id="no" type="source" position={Position.Bottom} className={handle} style={{ left: '72%', background: '#ef4444' }} />
          <div className="mt-2 flex justify-between px-6 text-[10px] font-semibold">
            <span className="text-emerald-600 dark:text-emerald-400">YES</span>
            <span className="text-red-500 dark:text-red-400">NO</span>
          </div>
        </>
      ) : kind !== 'stop' ? (
        <Handle type="source" position={Position.Bottom} className={handle} style={{ background: style.dot }} />
      ) : null}
    </div>
  );
}

export const nodeTypes = { automation: memo(AutomationNodeView) };
