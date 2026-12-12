import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  Clock,
  CopyCheck,
  GitCompareArrows,
  Info,
  MinusCircle,
  SearchCheck,
  ShieldCheck,
} from 'lucide-react';
import type { DuplicateStatus, ReviewStatus, SeverityLevel } from '../types/incident.ts';

const SEVERITY_META: Record<
  SeverityLevel,
  { label: string; classes: string; dotColor: string; Icon: typeof AlertOctagon }
> = {
  critical: {
    label: 'Critical',
    classes: 'text-red-700 bg-red-50 border border-red-200',
    dotColor: '#DC2626',
    Icon: AlertOctagon,
  },
  high: {
    label: 'High',
    classes: 'text-orange-700 bg-orange-50 border border-orange-200',
    dotColor: '#EA580C',
    Icon: AlertTriangle,
  },
  medium: {
    label: 'Medium',
    classes: 'text-amber-700 bg-amber-50 border border-amber-200',
    dotColor: '#D97706',
    Icon: Info,
  },
  low: {
    label: 'Low',
    classes: 'text-slate-700 bg-slate-100 border border-slate-200',
    dotColor: '#475569',
    Icon: Info,
  },
};

const REVIEW_META: Record<
  ReviewStatus,
  { label: string; classes: string; Icon: typeof Clock }
> = {
  unverified: {
    label: 'Unverified',
    classes: 'text-slate-700 bg-slate-100 border border-slate-200',
    Icon: Clock,
  },
  in_review: {
    label: 'In Review',
    classes: 'text-teal-800 bg-teal-50 border border-teal-200',
    Icon: SearchCheck,
  },
  verified: {
    label: 'Verified',
    classes: 'text-emerald-800 bg-emerald-50 border border-emerald-200',
    Icon: CheckCircle2,
  },
  dismissed: {
    label: 'Dismissed',
    classes: 'text-slate-500 bg-slate-50 border border-slate-200',
    Icon: MinusCircle,
  },
};

const DUPLICATE_META: Record<
  DuplicateStatus,
  { label: string; classes: string; Icon: typeof GitCompareArrows }
> = {
  none: {
    label: 'No Duplicate Flag',
    classes: 'text-slate-600 bg-slate-50 border border-slate-200',
    Icon: ShieldCheck,
  },
  possible_duplicate: {
    label: 'Possible Duplicate',
    classes: 'text-amber-800 bg-amber-50 border border-amber-200',
    Icon: GitCompareArrows,
  },
  confirmed_duplicate: {
    label: 'Confirmed Duplicate',
    classes: 'text-indigo-800 bg-indigo-50 border border-indigo-200',
    Icon: CopyCheck,
  },
  not_duplicate: {
    label: 'Not Duplicate',
    classes: 'text-emerald-800 bg-emerald-50 border border-emerald-200',
    Icon: ShieldCheck,
  },
};

export function SeverityIndicator({ severity }: { severity: SeverityLevel }) {
  const meta = SEVERITY_META[severity];
  const Icon = meta.Icon;
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-xs font-medium rounded whitespace-nowrap shrink-0 ${meta.classes}`}
    >
      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{meta.label}</span>
    </span>
  );
}

export function ReviewStatusIndicator({ status }: { status: ReviewStatus }) {
  const meta = REVIEW_META[status];
  const Icon = meta.Icon;
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-xs font-medium rounded whitespace-nowrap shrink-0 ${meta.classes}`}
    >
      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{meta.label}</span>
    </span>
  );
}

export function DuplicateStatusIndicator({ status }: { status: DuplicateStatus }) {
  const meta = DUPLICATE_META[status];
  const Icon = meta.Icon;
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-xs font-medium rounded whitespace-nowrap shrink-0 ${meta.classes}`}
    >
      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{meta.label}</span>
    </span>
  );
}

export function getSeverityColor(severity: SeverityLevel): string {
  return SEVERITY_META[severity].dotColor;
}

export function formatRelativeTime(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const mins = Math.max(0, Math.floor(diffMs / 60_000));
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}
