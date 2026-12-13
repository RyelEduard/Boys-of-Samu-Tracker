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

interface BigDataCloudReverseGeocodeResponse {
  locality?: string;
  city?: string;
  principalSubdivision?: string;
  countryName?: string;
  localityInfo?: {
    administrative?: Array<{
      name?: string;
      order?: number;
      adminLevel?: number;
    }>;
  };
}

function buildBigDataCloudPlaceLabel(data: BigDataCloudReverseGeocodeResponse): string {
  const parts: string[] = [];
  const pushUnique = (val?: string) => {
    const clean = (val ?? '').trim();
    if (!clean) return;
    if (parts.some((p) => p.toLowerCase() === clean.toLowerCase())) return;
    parts.push(clean);
  };

  pushUnique(data.locality);
  pushUnique(data.city);

  if (parts.length < 2) {
    const adminItems = (data.localityInfo?.administrative ?? [])
      .filter((a) => typeof a?.name === 'string' && a.name.trim().length > 0)
      .sort((a, b) => (b.adminLevel ?? 0) - (a.adminLevel ?? 0));
    for (const item of adminItems) {
      if ((item.adminLevel ?? 0) <= 2) continue;
      pushUnique(item.name);
      if (parts.length >= 2) break;
    }
  }

  if (parts.length < 2) {
    pushUnique(data.principalSubdivision);
  }

  return parts.join(', ').trim().slice(0, 200);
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

  const task = (async (): Promise<string | null> => {
    const controller =
      typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId =
      typeof window !== 'undefined' && controller
        ? window.setTimeout(() => controller.abort(), 2800)
        : null;

    try {
      const url = `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${encodeURIComponent(
        latitude.toFixed(6)
      )}&longitude=${encodeURIComponent(longitude.toFixed(6))}&localityLanguage=en`;

      const res = await fetch(url, {
        method: 'GET',
        signal: controller?.signal,
      });

      if (!res.ok) {
        return null;
      }

      const data = (await res.json()) as BigDataCloudReverseGeocodeResponse;
      const resolved = buildBigDataCloudPlaceLabel(data);
      geocodeCache.set(key, resolved || null);
      return resolved || null;
    } catch {
      return null;
    } finally {
      if (timeoutId !== null && typeof window !== 'undefined') {
        window.clearTimeout(timeoutId);
      }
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
