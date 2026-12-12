import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeTimeDeltaMinutes,
  detectDeterministicDuplicates,
  hasValidCoordinates,
  haversineDistanceMeters,
  type DetectableIncident,
} from './duplicateDetectionService.ts';

const BASE_TIME = new Date('2026-12-11T18:00:00.000Z').getTime();
const minsBefore = (mins: number) => new Date(BASE_TIME - mins * 60_000).toISOString();

const existingBase: DetectableIncident[] = [
  {
    id: 'FL-DEMO-101',
    title: 'Submerged lower lanes at Riverbend Underpass',
    description:
      'Standing murky water covering both westbound lanes beneath the concrete rail overpass near orange traffic cones.',
    category: 'Road Flooding',
    severity: 'critical',
    reviewStatus: 'in_review',
    locationName: 'Riverbend Rail Underpass Zone A4',
    sector: 'North Basin (DEMO)',
    latitude: 45.5234,
    longitude: -122.6762,
    reportedAt: minsBefore(30),
    evidenceImageUrl: '/src/assets/images/demo_flood_underpass_1797013749844.jpg',
  },
  {
    id: 'FL-DEMO-103',
    title: 'Wave overtopping along Harbor Promenade seawall',
    description:
      'High-tide storm surge breaking over the concrete seawall and pooling across the pedestrian esplanade.',
    category: 'Coastal Surge',
    severity: 'high',
    reviewStatus: 'unverified',
    locationName: 'South Breakwater Esplanade Zone D2',
    sector: 'Harborfront (DEMO)',
    latitude: 45.5091,
    longitude: -122.6594,
    reportedAt: minsBefore(45),
  },
  {
    id: 'FL-DEMO-107',
    title: 'Dismissed culvert false alarm',
    description: 'Riverbend rail underpass false alarm already dismissed.',
    category: 'Road Flooding',
    severity: 'low',
    reviewStatus: 'dismissed',
    locationName: 'Riverbend Rail Underpass Zone A4',
    sector: 'North Basin (DEMO)',
    latitude: 45.5234,
    longitude: -122.6762,
    reportedAt: minsBefore(10),
  },
];

test('haversineDistanceMeters computes accurate distance and rejects invalid coordinates', () => {
  const dist = haversineDistanceMeters(45.5234, -122.6762, 45.5239, -122.6765);
  assert.ok(dist !== null && dist > 40 && dist < 80, `Expected ~60m, got ${dist}m`);

  assert.equal(hasValidCoordinates(undefined, -122.67), false);
  assert.equal(hasValidCoordinates(null, null), false);
  assert.equal(hasValidCoordinates(Number.NaN, -122.67), false);
  assert.equal(hasValidCoordinates(Number.POSITIVE_INFINITY, -122.67), false);
  assert.equal(hasValidCoordinates(95, -122.67), false);
  assert.equal(hasValidCoordinates(45.5, 190), false);
  assert.equal(hasValidCoordinates(45.5, -122.67), true);

  assert.equal(haversineDistanceMeters(Number.NaN, -122.6762, 45.5239, -122.6765), null);
  assert.equal(haversineDistanceMeters(45.5234, Number.POSITIVE_INFINITY, 45.5239, -122.6765), null);
  assert.equal(haversineDistanceMeters(45.5234, -122.6762, 95, -122.6765), null);
  assert.equal(haversineDistanceMeters(45.5234, -122.6762, 45.5239, 190), null);
});

test('computeTimeDeltaMinutes returns null for invalid or empty timestamps', () => {
  assert.equal(computeTimeDeltaMinutes('', minsBefore(10)), null);
  assert.equal(computeTimeDeltaMinutes(minsBefore(10), ''), null);
  assert.equal(computeTimeDeltaMinutes('not-a-timestamp', minsBefore(10)), null);
  assert.equal(computeTimeDeltaMinutes(minsBefore(10), 'invalid-date'), null);
});

test('detects likely same incident with high/moderate confidence and never confirms automatically', () => {
  const incoming: DetectableIncident = {
    id: 'FL-RPT-9001',
    title: 'Deep water blocking westbound lanes under Riverbend rail overpass',
    description:
      'Cars stopped before orange cones at the Riverbend Underpass because murky water covers westbound lanes.',
    category: 'Road Flooding',
    severity: 'critical',
    reviewStatus: 'unverified',
    locationName: 'Riverbend Rail Underpass',
    sector: 'North Basin',
    latitude: 45.5238,
    longitude: -122.676,
    reportedAt: minsBefore(5),
    evidenceImageUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
  };

  const result = detectDeterministicDuplicates(incoming, existingBase);
  assert.equal(result.status, 'possible_duplicate');
  assert.equal(result.candidates.length, 1);

  const match = result.candidates[0];
  assert.equal(match.candidateIncidentId, 'FL-DEMO-101');
  assert.equal(match.relationship, 'likely_same_incident');
  assert.equal(match.source, 'deterministic_only');
  assert.equal(match.evidenceCompared, false);
  assert.ok(match.distanceMeters !== null && match.distanceMeters < 100);
  assert.equal(match.timeDeltaMinutes, 25);
  assert.ok(match.matchingCues.length > 0);
  // Safeguard #5: candidate must not embed image data
  assert.equal('evidenceImageUrl' in match, false);
  // Dismissed record FL-DEMO-107 must be excluded
  assert.equal(
    result.candidates.some((c) => c.candidateIncidentId === 'FL-DEMO-107'),
    false
  );
});

test('missing coordinates are treated as unknown (null), never zero, and skip geo scoring', () => {
  const incomingNoCoords: DetectableIncident = {
    id: 'FL-RPT-9002',
    title: 'Riverbend Underpass westbound lanes submerged near rail overpass',
    description: 'Murky standing water at Riverbend Rail Underpass blocking westbound traffic near orange cones.',
    category: 'Road Flooding',
    severity: 'high',
    reviewStatus: 'unverified',
    locationName: 'Riverbend Rail Underpass',
    sector: 'North Basin',
    latitude: null,
    longitude: undefined,
    reportedAt: minsBefore(8),
  };

  const result = detectDeterministicDuplicates(incomingNoCoords, existingBase);
  assert.equal(result.status, 'possible_duplicate');
  assert.equal(result.candidates[0].candidateIncidentId, 'FL-DEMO-101');
  assert.equal(result.candidates[0].distanceMeters, null);
  assert.ok(
    result.candidates[0].differingCues.some((cue) =>
      cue.toLowerCase().includes('coordinates unavailable')
    )
  );
});

test('nearby incident with different hazard and no overlapping context is NOT falsely flagged as duplicate', () => {
  const nearbyDistinct: DetectableIncident = {
    id: 'FL-RPT-9003',
    title: 'Electrical transformer vault seepage behind bakery',
    description: 'Utility vault lid weeping clear ground runoff in rear alley behind retail block.',
    category: 'Infrastructure Risk',
    severity: 'medium',
    reviewStatus: 'unverified',
    locationName: 'Oak Alley Rear Service Pad',
    sector: 'North Basin',
    // Very close to FL-DEMO-101 (~90m), same timeframe, but completely unrelated hazard & text
    latitude: 45.5241,
    longitude: -122.6758,
    reportedAt: minsBefore(12),
  };

  const result = detectDeterministicDuplicates(nearbyDistinct, existingBase);
  assert.equal(result.status, 'none');
  assert.equal(result.candidates.length, 0);
});

test('temporally distant incident (>24h) does not match as active duplicate', () => {
  const oldDelta = computeTimeDeltaMinutes(minsBefore(0), minsBefore(2000));
  assert.equal(oldDelta, 2000);

  const staleReport: DetectableIncident = {
    id: 'FL-RPT-9004',
    title: 'Submerged lower lanes at Riverbend Underpass',
    description: 'Standing murky water covering westbound lanes at Riverbend Rail Underpass.',
    category: 'Road Flooding',
    severity: 'high',
    reviewStatus: 'unverified',
    locationName: 'Riverbend Rail Underpass',
    sector: 'North Basin',
    latitude: 45.5234,
    longitude: -122.6762,
    reportedAt: minsBefore(2000),
  };

  const result = detectDeterministicDuplicates(staleReport, existingBase);
  assert.equal(result.status, 'none');
  assert.equal(result.candidates.length, 0);
});

test('nearby incident with same corridor and partial text overlap yields related_nearby_event', () => {
  const nearbyRelated: DetectableIncident = {
    id: 'FL-RPT-9005',
    title: 'Backup at storm drain inlet south of Riverbend bridge',
    description: 'Drainage grate overflowing along approach road feeding into Riverbend area.',
    category: 'Drainage Backup',
    severity: 'medium',
    reviewStatus: 'unverified',
    locationName: 'Riverbend Approach Road',
    sector: 'North Basin',
    latitude: 45.5249,
    longitude: -122.6775,
    reportedAt: minsBefore(15),
  };

  const result = detectDeterministicDuplicates(nearbyRelated, existingBase);
  assert.equal(result.status, 'possible_duplicate');
  assert.equal(result.candidates[0].candidateIncidentId, 'FL-DEMO-101');
  assert.equal(result.candidates[0].relationship, 'related_nearby_event');
});

test('nearby incident with same category and time but no shared descriptive evidence stays related_nearby_event, never likely_same_incident', () => {
  const sameCategoryNoTextOverlap: DetectableIncident = {
    id: 'FL-RPT-9006',
    title: 'Puddle accumulation along Maple Crescent curb',
    description: 'Shallow puddle pooling beside residential driveway apron after heavy downpour.',
    category: 'Road Flooding',
    severity: 'medium',
    reviewStatus: 'unverified',
    locationName: 'Maple Crescent Curb',
    sector: 'North Basin',
    latitude: 45.524,
    longitude: -122.6759,
    reportedAt: minsBefore(10),
  };

  const result = detectDeterministicDuplicates(sameCategoryNoTextOverlap, existingBase);
  assert.equal(result.status, 'possible_duplicate');
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].candidateIncidentId, 'FL-DEMO-101');
  assert.equal(result.candidates[0].relationship, 'related_nearby_event');
  assert.notEqual(result.candidates[0].relationship, 'likely_same_incident');
});
