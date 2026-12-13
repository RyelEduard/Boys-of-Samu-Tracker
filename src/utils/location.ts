import type { LocationSnapshot } from '../types/attendance';

export interface DeviceLocationResult {
  status: 'ready' | 'denied' | 'unavailable';
  snapshot?: LocationSnapshot;
  errorMessage?: string;
}

const geocodeCache = new Map<string, string | null>();
const geocodeInFlight = new Map<string, Promise<string | null>>();

function cacheKey(lat: number, lng: number): string {
  return `${lat.toFixed(3)},${lng.toFixed(3)}`;
}

export function formatCoordinates(lat: number, lng: number): string {
  return `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
}

export function formatAccuracyMeters(accuracy?: number): string {
  if (typeof accuracy !== 'number' || !Number.isFinite(accuracy)) return '';
  return `±${Math.round(accuracy)}m`;
}

export function formatLocationLabel(loc?: {
  locationName?: string;
  latitude?: number;
  longitude?: number;
}): string {
  if (!loc) return '';
  if (loc.locationName && loc.locationName.trim()) {
    return loc.locationName.trim();
  }
  if (
    typeof loc.latitude === 'number' &&
    typeof loc.longitude === 'number'
  ) {
    return formatCoordinates(loc.latitude, loc.longitude);
  }
  return '';
}

export function getCurrentDeviceLocation(
  timeoutMs = 5500
): Promise<DeviceLocationResult> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return Promise.resolve({
      status: 'unavailable',
      errorMessage: 'GPS location is not supported on this browser or device.',
    });
  }

  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const latitude = Number(position.coords.latitude.toFixed(6));
        const longitude = Number(position.coords.longitude.toFixed(6));
        const accuracy = Number.isFinite(position.coords.accuracy)
          ? Math.min(100000, Math.max(0, Math.round(position.coords.accuracy)))
          : undefined;

        resolve({
          status: 'ready',
          snapshot: {
            latitude,
            longitude,
            locationAccuracy: accuracy,
          },
        });
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          resolve({
            status: 'denied',
            errorMessage:
              'Location permission was denied. Enable GPS access in your browser or Android app permissions to log Tambike places automatically.',
          });
          return;
        }
        resolve({
          status: 'unavailable',
          errorMessage:
            err.code === err.TIMEOUT
              ? 'GPS fix timed out — move near an open window or retry.'
              : 'Unable to acquire GPS fix right now.',
        });
      },
      {
        enableHighAccuracy: true,
        timeout: timeoutMs,
        maximumAge: 60000,
      }
    );
  });
}

function buildPlaceLabel(results: google.maps.GeocoderResult[]): string {
  if (!results || results.length === 0) return '';

  const primary = results[0];
  const components = primary.address_components ?? [];

  const pick = (types: string[]) =>
    components.find((c) => types.some((t) => c.types.includes(t)))?.long_name;

  const poi = pick(['point_of_interest', 'establishment', 'premise']);
  const route = pick(['route']);
  const neighborhood = pick([
    'neighborhood',
    'sublocality_level_2',
    'sublocality_level_1',
    'sublocality',
  ]);
  const locality = pick([
    'locality',
    'administrative_area_level_3',
    'administrative_area_level_2',
  ]);
  const region = pick(['administrative_area_level_1']);

  const parts: string[] = [];
  if (poi) parts.push(poi);
  else if (route) parts.push(route);

  if (neighborhood && !parts.includes(neighborhood)) {
    parts.push(neighborhood);
  }
  if (locality && !parts.includes(locality)) {
    parts.push(locality);
  }
  if (parts.length < 2 && region && !parts.includes(region)) {
    parts.push(region);
  }

  const label = parts.join(', ').trim() || primary.formatted_address || '';
  return label.slice(0, 200);
}

function dispatchQuotaIfNeeded(err: unknown): void {
  const msg =
    err instanceof Error
      ? err.message
      : err && typeof err === 'object' && 'code' in err
        ? String((err as { code?: unknown }).code ?? '')
        : String(err ?? '');
  if (/OVER_QUERY_LIMIT|RESOURCE_EXHAUSTED|429/i.test(msg)) {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
    }
  }
}

export async function reverseGeocodeCoordinates(
  latitude: number,
  longitude: number
): Promise<string | null> {
  const key = cacheKey(latitude, longitude);
  if (geocodeCache.has(key)) {
    return geocodeCache.get(key) ?? null;
  }

  const existingPromise = geocodeInFlight.get(key);
  if (existingPromise) {
    return existingPromise;
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return null;
  }

  if (
    typeof google === 'undefined' ||
    !google.maps ||
    typeof google.maps.importLibrary !== 'function'
  ) {
    return null;
  }

  const task = (async (): Promise<string | null> => {
    try {
      const { Geocoder } = (await google.maps.importLibrary(
        'geocoding'
      )) as google.maps.GeocodingLibrary;
      const geocoder = new Geocoder();
      const response = await geocoder.geocode({
        location: { lat: latitude, lng: longitude },
        fulfillOnZeroResults: true,
      });

      const resolved = buildPlaceLabel(response.results ?? []);
      geocodeCache.set(key, resolved || null);
      return resolved || null;
    } catch (err) {
      dispatchQuotaIfNeeded(err);
      geocodeCache.set(key, null);
      return null;
    } finally {
      geocodeInFlight.delete(key);
    }
  })();

  geocodeInFlight.set(key, task);
  return task;
}

export function buildFirestoreLocationFields(loc?: LocationSnapshot): Record<string, unknown> {
  if (!loc) return {};
  const fields: Record<string, unknown> = {};
  if (
    typeof loc.latitude === 'number' &&
    Number.isFinite(loc.latitude) &&
    loc.latitude >= -90 &&
    loc.latitude <= 90
  ) {
    fields.latitude = Number(loc.latitude.toFixed(6));
  }
  if (
    typeof loc.longitude === 'number' &&
    Number.isFinite(loc.longitude) &&
    loc.longitude >= -180 &&
    loc.longitude <= 180
  ) {
    fields.longitude = Number(loc.longitude.toFixed(6));
  }
  if (
    typeof loc.locationAccuracy === 'number' &&
    Number.isFinite(loc.locationAccuracy) &&
    loc.locationAccuracy >= 0 &&
    loc.locationAccuracy <= 100000
  ) {
    fields.locationAccuracy = Math.round(loc.locationAccuracy);
  }
  if (typeof loc.locationName === 'string' && loc.locationName.trim().length > 0) {
    fields.locationName = loc.locationName.trim().slice(0, 200);
  }
  return fields;
}
