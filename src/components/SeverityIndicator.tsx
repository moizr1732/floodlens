import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  Clock,
  CopyCheck,
  GitCompareArrows,
  Info,
  MinusCircle,
  Radio,
  SearchCheck,
  ShieldCheck,
} from 'lucide-react';
import type { DuplicateStatus, ReviewStatus, SeverityLevel } from '../types/incident.ts';

const SEVERITY_META: Record<
  SeverityLevel,
  {
    label: string;
    textClass: string;
    markerColor: string;
    barColor: string;
    Icon: typeof AlertOctagon;
  }
> = {
  critical: {
    label: 'Critical',
    textClass: 'text-[#B91C1C]',
    markerColor: '#DC2626',
    barColor: '#DC2626',
    Icon: AlertOctagon,
  },
  high: {
    label: 'High',
    textClass: 'text-[#C2410C]',
    markerColor: '#EA580C',
    barColor: '#EA580C',
    Icon: AlertTriangle,
  },
  medium: {
    label: 'Medium',
    textClass: 'text-[#B45309]',
    markerColor: '#D97706',
    barColor: '#D97706',
    Icon: Info,
  },
  low: {
    label: 'Low',
    textClass: 'text-[#475569]',
    markerColor: '#64748B',
    barColor: '#64748B',
    Icon: Info,
  },
};

const REVIEW_META: Record<
  ReviewStatus,
  { label: string; textClass: string; barColor: string; Icon: typeof Clock }
> = {
  unverified: {
    label: 'Unverified',
    textClass: 'text-[#475569]',
    barColor: '#64748B',
    Icon: Clock,
  },
  in_review: {
    label: 'In Review',
    textClass: 'text-[#0F766E]',
    barColor: '#0F9488',
    Icon: SearchCheck,
  },
  verified: {
    label: 'Verified',
    textClass: 'text-[#15803D]',
    barColor: '#16A34A',
    Icon: CheckCircle2,
  },
  dismissed: {
    label: 'Dismissed',
    textClass: 'text-[#64748B]',
    barColor: '#94A3B8',
    Icon: MinusCircle,
  },
};

const DUPLICATE_META: Record<
  DuplicateStatus,
  { label: string; textClass: string; Icon: typeof GitCompareArrows }
> = {
  none: {
    label: 'No Duplicate Flag',
    textClass: 'text-[#64748B]',
    Icon: ShieldCheck,
  },
  possible_duplicate: {
    label: 'Possible Duplicate',
    textClass: 'text-[#B45309]',
    Icon: GitCompareArrows,
  },
  confirmed_duplicate: {
    label: 'Confirmed Duplicate',
    textClass: 'text-[#4338CA]',
    Icon: CopyCheck,
  },
  not_duplicate: {
    label: 'Not Duplicate',
    textClass: 'text-[#15803D]',
    Icon: ShieldCheck,
  },
};

export function SeverityIndicator({ severity }: { severity: SeverityLevel }) {
  const meta = SEVERITY_META[severity];
  const Icon = meta.Icon;
  return (
    <span
      className={`inline-flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap shrink-0 ${meta.textClass}`}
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
      className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${meta.textClass}`}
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
      className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${meta.textClass}`}
    >
      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{meta.label}</span>
    </span>
  );
}

export function RecordOriginIndicator({
  isDemo,
  onDark = false,
}: {
  isDemo: boolean;
  onDark?: boolean;
}) {
  if (isDemo) {
    return (
      <span
        className={`inline-flex items-center text-[11px] font-mono font-semibold tracking-tight whitespace-nowrap shrink-0 ${
          onDark ? 'text-slate-300' : 'text-[#475569]'
        }`}
        title="Synthetic demonstration dataset record"
      >
        DEMO
      </span>
    );
  }

  return (
    <span
      className={`inline-flex items-center gap-1 text-[11px] font-semibold whitespace-nowrap shrink-0 ${
        onDark ? 'text-[#5EEAD4]' : 'text-[#0F766E]'
      }`}
      title="User-submitted field incident report"
    >
      <Radio className="w-3 h-3 shrink-0" aria-hidden="true" />
      <span>Field Report</span>
    </span>
  );
}

export function getSeverityColor(severity: SeverityLevel): string {
  return SEVERITY_META[severity].markerColor;
}

export function getReviewStatusColor(status: ReviewStatus): string {
  return REVIEW_META[status].barColor;
}

export function formatRelativeTime(iso: string): string {
  const ts = new Date(iso).getTime();
  if (!Number.isFinite(ts)) return 'Unknown';
  const diffMs = Date.now() - ts;
  const mins = Math.max(0, Math.floor(diffMs / 60_000));
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}
