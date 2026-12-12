import type {
  ConfidenceLevel,
  DuplicateAssessment,
  DuplicateCandidate,
  DuplicateRelationship,
  GeminiAnalysis,
  HazardCategory,
  ReviewStatus,
  SeverityLevel,
} from '../src/types/incident.ts';

export interface DetectableIncident {
  id: string;
  title: string;
  description: string;
  category: HazardCategory;
  severity: SeverityLevel;
  reviewStatus: ReviewStatus;
  locationName: string;
  sector: string;
  latitude?: number | null;
  longitude?: number | null;
  reportedAt: string;
  evidenceImageUrl?: string;
  aiAnalysis?: GeminiAnalysis | null;
}

const EARTH_RADIUS_METERS = 6_371_000;
const MAX_CANDIDATES = 5;

const STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'has', 'in',
  'is', 'it', 'its', 'near', 'of', 'on', 'or', 'that', 'the', 'this', 'to',
  'was', 'were', 'with', 'demo', 'synthetic', 'report', 'reported', 'incident',
  'zone', 'sector', 'water', 'flood', 'flooding', 'flooded', 'stormwater',
]);

export function hasValidCoordinates(
  latitude: number | null | undefined,
  longitude: number | null | undefined
): latitude is number {
  if (typeof latitude !== 'number' || typeof longitude !== 'number') {
    return false;
  }
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    return false;
  }
  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
    return false;
  }
  return true;
}

export function haversineDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number | null {
  if (!hasValidCoordinates(lat1, lon1) || !hasValidCoordinates(lat2, lon2)) {
    return null;
  }
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(EARTH_RADIUS_METERS * c);
}

export function computeTimeDeltaMinutes(isoA: string, isoB: string): number | null {
  const msA = Date.parse(isoA);
  const msB = Date.parse(isoB);
  if (!Number.isFinite(msA) || !Number.isFinite(msB)) {
    return null;
  }
  return Math.round(Math.abs(msA - msB) / 60_000);
}

export function tokenizeText(input: string): string[] {
  const tokens = input
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((token) => token.length >= 2 && !STOPWORDS.has(token));
  return Array.from(new Set(tokens));
}

export function computeTokenSimilarity(tokensA: string[], tokensB: string[]): {
  score: number;
  sharedTokens: string[];
} {
  if (tokensA.length === 0 || tokensB.length === 0) {
    return { score: 0, sharedTokens: [] };
  }
  const setB = new Set(tokensB);
  const sharedTokens = tokensA.filter((t) => setB.has(t));
  if (sharedTokens.length === 0) {
    return { score: 0, sharedTokens: [] };
  }
  const unionSize = new Set([...tokensA, ...tokensB]).size;
  const jaccard = sharedTokens.length / unionSize;
  const overlapCoeff = sharedTokens.length / Math.min(tokensA.length, tokensB.length);
  // Weighted blend favoring specific shared landmark/hazard nouns without ignoring length mismatch
  const score = Math.min(1, jaccard * 0.65 + overlapCoeff * 0.35);
  return { score, sharedTokens };
}

const GENERIC_LOCATION_TERMS = new Set([
  'road', 'rd', 'street', 'st', 'avenue', 'ave', 'boulevard', 'blvd',
  'lane', 'ln', 'drive', 'dr', 'way', 'alley', 'pad', 'area', 'approach',
  'north', 'south', 'east', 'west', 'block', 'rear', 'front',
]);

function tokenizeLocationName(locationName: string): string[] {
  return tokenizeText(locationName).filter((token) => !GENERIC_LOCATION_TERMS.has(token));
}

function getCombinedTextTokens(inc: DetectableIncident): string[] {
  const hazards = inc.aiAnalysis?.observedHazards?.join(' ') ?? '';
  return tokenizeText(`${inc.title} ${inc.locationName} ${inc.description} ${hazards}`);
}

export function evaluateCandidatePair(
  target: DetectableIncident,
  candidate: DetectableIncident
): DuplicateCandidate | null {
  if (candidate.id === target.id || candidate.reviewStatus === 'dismissed') {
    return null;
  }

  const matchingCues: string[] = [];
  const differingCues: string[] = [];

  // 1. Geographic proximity (strictly skipped when either coordinate is missing/invalid)
  const targetCoordsValid = hasValidCoordinates(target.latitude, target.longitude);
  const candidateCoordsValid = hasValidCoordinates(candidate.latitude, candidate.longitude);
  let distanceMeters: number | null = null;
  let geoScore = 0;

  if (targetCoordsValid && candidateCoordsValid) {
    distanceMeters = haversineDistanceMeters(
      target.latitude as number,
      target.longitude as number,
      candidate.latitude as number,
      candidate.longitude as number
    );
  }

  if (distanceMeters !== null) {
    if (distanceMeters <= 150) {
      geoScore = 40;
      matchingCues.push(`Very close geographic coordinates (${distanceMeters}m apart)`);
    } else if (distanceMeters <= 400) {
      geoScore = 32;
      matchingCues.push(`Nearby coordinates (${distanceMeters}m apart)`);
    } else if (distanceMeters <= 1000) {
      geoScore = 20;
      matchingCues.push(`Same corridor (~${(distanceMeters / 1000).toFixed(2)} km apart)`);
    } else if (distanceMeters <= 2500) {
      geoScore = 10;
    } else {
      differingCues.push(`Separated by ${(distanceMeters / 1000).toFixed(1)} km`);
      return null;
    }
  } else {
    differingCues.push('Geographic coordinates unavailable on one or both records');
  }

  // 2. Temporal proximity
  const timeDeltaMinutes = computeTimeDeltaMinutes(target.reportedAt, candidate.reportedAt);
  let timeScore = 0;
  if (timeDeltaMinutes !== null) {
    if (timeDeltaMinutes <= 60) {
      timeScore = 25;
      matchingCues.push(`Reported within ${timeDeltaMinutes} min`);
    } else if (timeDeltaMinutes <= 180) {
      timeScore = 20;
      matchingCues.push(`Reported within ${Math.round((timeDeltaMinutes / 60) * 10) / 10} hours`);
    } else if (timeDeltaMinutes <= 360) {
      timeScore = 14;
      matchingCues.push(`Reported within ${Math.round(timeDeltaMinutes / 60)} hours`);
    } else if (timeDeltaMinutes <= 1440) {
      timeScore = 6;
    } else {
      differingCues.push(`Reported ${Math.round(timeDeltaMinutes / 60)} hours apart`);
      return null;
    }
  } else {
    differingCues.push('Timestamp unavailable for temporal comparison');
  }

  // 3. Hazard category & descriptive/location overlap
  const categoryMatch = target.category === candidate.category;
  const categoryScore = categoryMatch ? 10 : 0;
  if (categoryMatch) {
    matchingCues.push(`Matching hazard category (${target.category})`);
  } else {
    differingCues.push(`Different hazard categories (${target.category} vs ${candidate.category})`);
  }

  const targetTokens = getCombinedTextTokens(target);
  const candidateTokens = getCombinedTextTokens(candidate);
  const { score: textSimilarity, sharedTokens } = computeTokenSimilarity(
    targetTokens,
    candidateTokens
  );

  const locationSim = computeTokenSimilarity(
    tokenizeLocationName(target.locationName),
    tokenizeLocationName(candidate.locationName)
  );

  const textScore = Math.round(Math.min(1, textSimilarity * 0.8 + locationSim.score * 0.2) * 25);

  if (sharedTokens.length > 0) {
    matchingCues.push(`Shared descriptors: ${sharedTokens.slice(0, 5).join(', ')}`);
  } else {
    differingCues.push('No shared descriptive or landmark keywords');
  }

  const sectorMatch =
    target.sector.trim().length > 0 &&
    target.sector.toLowerCase().replace(/\s*\(demo\)/g, '') ===
      candidate.sector.toLowerCase().replace(/\s*\(demo\)/g, '');
  if (!sectorMatch && target.sector && candidate.sector) {
    differingCues.push(`Different sector labels (${target.sector} vs ${candidate.sector})`);
  }

  // Track visual evidence availability honestly (deterministic stage does not compare pixels)
  const bothHaveImages = Boolean(target.evidenceImageUrl && candidate.evidenceImageUrl);
  if (!bothHaveImages) {
    differingCues.push('Visual photo comparison unavailable (one or both lack imagery)');
  }

  const rawScore = Math.min(100, geoScore + timeScore + categoryScore + textScore);

  // False-match prevention:
  // Nearby reports alone (without category compatibility OR descriptive/landmark overlap) must not be flagged as duplicates.
  const hasNearbyLandmarkOverlap =
    locationSim.sharedTokens.length >= 1 &&
    distanceMeters !== null &&
    distanceMeters <= 500 &&
    timeDeltaMinutes !== null &&
    timeDeltaMinutes <= 180;
  const hasDescriptiveSupport =
    textSimilarity >= 0.16 ||
    locationSim.score >= 0.34 ||
    sharedTokens.length >= 2 ||
    hasNearbyLandmarkOverlap;
  const hasCorroboration = categoryMatch || hasDescriptiveSupport;

  if (!hasCorroboration) {
    return null;
  }

  // If coordinates are unknown, require stronger text + temporal signal
  if (distanceMeters === null) {
    if (rawScore < 42 || textSimilarity < 0.22 || sharedTokens.length < 2) {
      return null;
    }
  } else {
    // Nearby with differing category requires concrete textual/landmark overlap
    if (!categoryMatch && !hasDescriptiveSupport) {
      return null;
    }
    if (rawScore < 52) {
      return null;
    }
  }

  let relationship: DuplicateRelationship = 'related_nearby_event';
  if (
    rawScore >= 72 &&
    (categoryMatch || textSimilarity >= 0.25) &&
    (distanceMeters === null || distanceMeters <= 500) &&
    sharedTokens.length >= 1
  ) {
    relationship = 'likely_same_incident';
  }

  let confidence: ConfidenceLevel = 'low';
  if (
    rawScore >= 78 &&
    distanceMeters !== null &&
    distanceMeters <= 350 &&
    timeDeltaMinutes !== null &&
    timeDeltaMinutes <= 180 &&
    hasDescriptiveSupport
  ) {
    confidence = 'high';
  } else if (rawScore >= 60) {
    confidence = 'moderate';
  }

  const distText =
    distanceMeters === null
      ? 'unknown distance (coordinates missing)'
      : `${distanceMeters}m apart`;
  const timeText =
    timeDeltaMinutes === null ? 'unknown time delta' : `${timeDeltaMinutes}m apart`;

  const explanation =
    relationship === 'likely_same_incident'
      ? `Deterministic geo/time/text match (${distText}, ${timeText}) with overlapping hazard descriptors. Requires human verification.`
      : `Related nearby report (${distText}, ${timeText}); review whether this represents the same incident or a separate local impact.`;

  return {
    candidateIncidentId: candidate.id,
    candidateTitle: candidate.title,
    candidateCategory: candidate.category,
    candidateSeverity: candidate.severity,
    candidateReviewStatus: candidate.reviewStatus,
    candidateReportedAt: candidate.reportedAt,
    candidateLocationName: candidate.locationName,
    relationship,
    confidence,
    matchScore: rawScore,
    distanceMeters,
    timeDeltaMinutes,
    source: 'deterministic_only',
    explanation,
    matchingCues: matchingCues.slice(0, 6),
    differingCues: differingCues.slice(0, 6),
    evidenceCompared: false,
  };
}

export function detectDeterministicDuplicates(
  target: DetectableIncident,
  existingIncidents: DetectableIncident[]
): DuplicateAssessment {
  const candidates = existingIncidents
    .map((candidate) => evaluateCandidatePair(target, candidate))
    .filter((match): match is DuplicateCandidate => match !== null)
    .sort((a, b) => b.matchScore - a.matchScore)
    .slice(0, MAX_CANDIDATES);

  // Safeguard #1: Automated detection may ONLY produce 'possible_duplicate' or 'none'
  return {
    status: candidates.length > 0 ? 'possible_duplicate' : 'none',
    candidates,
    lastCheckedAt: new Date().toISOString(),
  };
}

export function selectEligibleDuplicateCandidates<
  T extends Pick<DetectableIncident, 'id' | 'reviewStatus'> & {
    duplicateAssessment?: { status?: string };
  }
>(incidents: T[], excludeIncidentId: string): T[] {
  return incidents.filter(
    (inc) =>
      inc.id !== excludeIncidentId &&
      inc.reviewStatus !== 'dismissed' &&
      inc.duplicateAssessment?.status !== 'confirmed_duplicate'
  );
}
