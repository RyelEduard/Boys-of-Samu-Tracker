import React, { useEffect, useRef, useState } from 'react';
import {
  AdvancedMarker,
  APILoadingStatus,
  Map as GoogleMap,
  Pin,
  useApiLoadingStatus,
} from '@vis.gl/react-google-maps';
import { ExternalLink, MapPin, Navigation, X } from 'lucide-react';
import {
  formatAccuracyMeters,
  formatCoordinates,
  reverseGeocodeCoordinates,
} from '../utils/location';

export interface MapPinPoint {
  id: string;
  title: string;
  subtitle?: string;
  latitude: number;
  longitude: number;
  accuracy?: number;
  locationName?: string;
}

interface InteractiveGoogleMapProps {
  primaryPoint: MapPinPoint;
  uniqueExtras: MapPinPoint[];
  resolvedAddress: string;
  onAddressResolved: (addr: string) => void;
}

const InteractiveGoogleMap: React.FC<InteractiveGoogleMapProps> = ({
  primaryPoint,
  uniqueExtras,
  resolvedAddress,
  onAddressResolved,
}) => {
  const apiStatus = useApiLoadingStatus();
  const lastGeocodedKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (primaryPoint.locationName && primaryPoint.locationName.trim()) {
      onAddressResolved(primaryPoint.locationName.trim());
      return;
    }

    if (apiStatus !== APILoadingStatus.LOADED) {
      return;
    }

    const coordKey = `${primaryPoint.latitude.toFixed(4)},${primaryPoint.longitude.toFixed(4)}`;
    if (lastGeocodedKeyRef.current === coordKey) return;
    lastGeocodedKeyRef.current = coordKey;

    let cancelled = false;
    reverseGeocodeCoordinates(primaryPoint.latitude, primaryPoint.longitude).then(
      (label) => {
        if (!cancelled && label) {
          onAddressResolved(label);
        }
      }
    );

    return () => {
      cancelled = true;
    };
  }, [
    apiStatus,
    onAddressResolved,
    primaryPoint.latitude,
    primaryPoint.locationName,
    primaryPoint.longitude,
  ]);

  const mapUnavailable =
    apiStatus === APILoadingStatus.FAILED ||
    apiStatus === APILoadingStatus.AUTH_FAILURE ||
    (typeof navigator !== 'undefined' && !navigator.onLine);

  if (mapUnavailable) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center space-y-2">
        <Navigation className="w-6 h-6 text-slate-400" />
        <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
          Interactive map unavailable right now
        </p>
        <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
          {formatCoordinates(primaryPoint.latitude, primaryPoint.longitude)}
        </p>
      </div>
    );
  }

  return (
    <GoogleMap
      defaultCenter={{
        lat: primaryPoint.latitude,
        lng: primaryPoint.longitude,
      }}
      center={{
        lat: primaryPoint.latitude,
        lng: primaryPoint.longitude,
      }}
      defaultZoom={16}
      mapId="DEMO_MAP_ID"
      gestureHandling="greedy"
      disableDefaultUI={false}
      streetViewControl={false}
      internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
      className="w-full h-full"
    >
      <AdvancedMarker
        position={{
          lat: primaryPoint.latitude,
          lng: primaryPoint.longitude,
        }}
        title={resolvedAddress || primaryPoint.title}
      >
        <Pin
          background="#0F766E"
          borderColor="#115E59"
          glyphColor="#FFFFFF"
        />
      </AdvancedMarker>

      {uniqueExtras.map((pt) => (
        <AdvancedMarker
          key={pt.id}
          position={{ lat: pt.latitude, lng: pt.longitude }}
          title={pt.title}
        >
          <Pin
            background="#0284C7"
            borderColor="#0369A1"
            glyphColor="#FFFFFF"
            scale={0.85}
          />
        </AdvancedMarker>
      ))}
    </GoogleMap>
  );
};

interface TambikeMapModalProps {
  isOpen: boolean;
  heading: string;
  subheading?: string;
  primaryPoint: MapPinPoint | null;
  extraPoints?: MapPinPoint[];
  hasMapsApiKey: boolean;
  onClose: () => void;
}

export const TambikeMapModal: React.FC<TambikeMapModalProps> = ({
  isOpen,
  heading,
  subheading,
  primaryPoint,
  extraPoints = [],
  hasMapsApiKey,
  onClose,
}) => {
  const [resolvedAddress, setResolvedAddress] = useState<string>('');

  useEffect(() => {
    setResolvedAddress(primaryPoint?.locationName?.trim() || '');
  }, [primaryPoint]);

  if (!isOpen || !primaryPoint) return null;

  const coordText = formatCoordinates(
    primaryPoint.latitude,
    primaryPoint.longitude
  );
  const accuracyText = formatAccuracyMeters(primaryPoint.accuracy);
  const mapsExternalUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
    `${primaryPoint.latitude},${primaryPoint.longitude}`
  )}`;

  const uniqueExtras = extraPoints.filter(
    (pt) =>
      pt.id !== primaryPoint.id &&
      (Math.abs(pt.latitude - primaryPoint.latitude) > 0.0001 ||
        Math.abs(pt.longitude - primaryPoint.longitude) > 0.0001)
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="tambike-map-modal-title"
        className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="w-10 h-1.5 bg-slate-300 dark:bg-slate-700 rounded-full mx-auto mt-3 sm:hidden" />

        <div className="px-5 pt-4 pb-3 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3
              id="tambike-map-modal-title"
              className="text-base font-bold text-slate-900 dark:text-white truncate"
            >
              {heading}
            </h3>
            {subheading && (
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 truncate">
                {subheading}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close location map"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-400 flex items-center justify-center shrink-0">
              <MapPin className="w-5 h-5" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-slate-900 dark:text-white">
                {resolvedAddress || primaryPoint.locationName || 'Pinned GPS Spot'}
              </p>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                {coordText}
                {accuracyText ? ` · ${accuracyText}` : ''}
              </p>
            </div>
          </div>

          <div className="w-full h-64 sm:h-72 rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950">
            {!hasMapsApiKey ? (
              <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center space-y-2">
                <Navigation className="w-6 h-6 text-slate-400" />
                <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                  GPS coordinates recorded
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                  {coordText}
                </p>
              </div>
            ) : (
              <InteractiveGoogleMap
                primaryPoint={primaryPoint}
                uniqueExtras={uniqueExtras}
                resolvedAddress={resolvedAddress}
                onAddressResolved={setResolvedAddress}
              />
            )}
          </div>

          <div className="flex items-center justify-between gap-3 pt-1">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {uniqueExtras.length > 0
                ? `${uniqueExtras.length + 1} check-in locations recorded`
                : 'Recorded automatically on check-in'}
            </p>
            <a
              href={mapsExternalUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Open in Maps</span>
            </a>
          </div>
        </div>
      </div>
    </div>
  );
};
