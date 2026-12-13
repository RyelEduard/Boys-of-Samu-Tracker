import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AdvancedMarker,
  APILoadingStatus,
  APIProvider,
  Map as GoogleMap,
  Pin,
  useApiLoadingStatus,
  useMap,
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
  selectedPoint: MapPinPoint;
  allPoints: MapPinPoint[];
  fitAllOnMount: boolean;
  resolvedAddress: string;
  onSelectPoint: (pt: MapPinPoint) => void;
  onMapUnavailable: () => void;
}

const MapBoundsController: React.FC<{
  selectedPoint: MapPinPoint;
  allPoints: MapPinPoint[];
  fitAllOnMount: boolean;
}> = ({ selectedPoint, allPoints, fitAllOnMount }) => {
  const map = useMap();
  const hasFittedRef = useRef(false);

  useEffect(() => {
    hasFittedRef.current = false;
  }, [allPoints.length, fitAllOnMount]);

  useEffect(() => {
    if (!map) return;

    if (
      fitAllOnMount &&
      !hasFittedRef.current &&
      allPoints.length > 1 &&
      typeof google !== 'undefined' &&
      google.maps?.LatLngBounds
    ) {
      hasFittedRef.current = true;
      const bounds = new google.maps.LatLngBounds();
      allPoints.forEach((pt) => {
        bounds.extend({ lat: pt.latitude, lng: pt.longitude });
      });
      map.fitBounds(bounds, 48);
      return;
    }

    map.panTo({ lat: selectedPoint.latitude, lng: selectedPoint.longitude });
    if (allPoints.length <= 1) {
      map.setZoom(16);
    }
  }, [allPoints, fitAllOnMount, map, selectedPoint.id, selectedPoint.latitude, selectedPoint.longitude]);

  return null;
};

const InteractiveGoogleMap: React.FC<InteractiveGoogleMapProps> = ({
  selectedPoint,
  allPoints,
  fitAllOnMount,
  resolvedAddress,
  onSelectPoint,
  onMapUnavailable,
}) => {
  const apiStatus = useApiLoadingStatus();

  const mapUnavailable =
    apiStatus === APILoadingStatus.FAILED ||
    apiStatus === APILoadingStatus.AUTH_FAILURE ||
    (typeof navigator !== 'undefined' && !navigator.onLine);

  useEffect(() => {
    if (
      apiStatus === APILoadingStatus.FAILED ||
      apiStatus === APILoadingStatus.AUTH_FAILURE
    ) {
      onMapUnavailable();
    }
  }, [apiStatus, onMapUnavailable]);

  if (mapUnavailable) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center space-y-2">
        <Navigation className="w-6 h-6 text-slate-400" />
        <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
          GPS coordinates recorded
        </p>
        <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
          {formatCoordinates(selectedPoint.latitude, selectedPoint.longitude)}
        </p>
      </div>
    );
  }

  return (
    <GoogleMap
      defaultCenter={{
        lat: selectedPoint.latitude,
        lng: selectedPoint.longitude,
      }}
      defaultZoom={15}
      mapId="DEMO_MAP_ID"
      gestureHandling="greedy"
      disableDefaultUI={false}
      streetViewControl={false}
      internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
      className="w-full h-full"
    >
      <MapBoundsController
        selectedPoint={selectedPoint}
        allPoints={allPoints}
        fitAllOnMount={fitAllOnMount}
      />

      {allPoints.map((pt) => {
        const isSelected = pt.id === selectedPoint.id;
        return (
          <AdvancedMarker
            key={pt.id}
            position={{ lat: pt.latitude, lng: pt.longitude }}
            title={isSelected ? resolvedAddress || pt.title : pt.title}
            onClick={() => onSelectPoint(pt)}
          >
            <Pin
              background={isSelected ? '#C8102E' : '#0F766E'}
              borderColor={isSelected ? '#991B1B' : '#115E59'}
              glyphColor="#FFFFFF"
              scale={isSelected ? 1.05 : 0.85}
            />
          </AdvancedMarker>
        );
      })}
    </GoogleMap>
  );
};

interface TambikeMapModalProps {
  isOpen: boolean;
  heading: string;
  subheading?: string;
  primaryPoint: MapPinPoint | null;
  extraPoints?: MapPinPoint[];
  mapsApiKey?: string;
  onClose: () => void;
}

export const TambikeMapModal: React.FC<TambikeMapModalProps> = ({
  isOpen,
  heading,
  subheading,
  primaryPoint,
  extraPoints = [],
  mapsApiKey = '',
  onClose,
}) => {
  const [selectedPoint, setSelectedPoint] = useState<MapPinPoint | null>(primaryPoint);
  const [resolvedAddress, setResolvedAddress] = useState<string>('');
  const [mapsUnavailable, setMapsUnavailable] = useState(false);
  const lastGeocodedKeyRef = useRef<string | null>(null);

  const allPoints = useMemo(() => {
    if (!primaryPoint) return [];
    const seen = new Map<string, MapPinPoint>();
    seen.set(primaryPoint.id, primaryPoint);
    for (const pt of extraPoints) {
      if (!seen.has(pt.id)) {
        seen.set(pt.id, pt);
      }
    }
    return Array.from(seen.values());
  }, [extraPoints, primaryPoint]);

  useEffect(() => {
    setSelectedPoint(primaryPoint);
    setResolvedAddress(primaryPoint?.locationName?.trim() || '');
    lastGeocodedKeyRef.current = null;
  }, [primaryPoint]);

  useEffect(() => {
    const disableMaps = () => setMapsUnavailable(true);
    window.addEventListener('gmp-auth-error', disableMaps);
    window.addEventListener('gmp-quota-exceeded', disableMaps);
    return () => {
      window.removeEventListener('gmp-auth-error', disableMaps);
      window.removeEventListener('gmp-quota-exceeded', disableMaps);
    };
  }, []);

  useEffect(() => {
    if (!isOpen || !selectedPoint) return;

    if (selectedPoint.locationName && selectedPoint.locationName.trim()) {
      setResolvedAddress(selectedPoint.locationName.trim());
      return;
    }

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return;
    }

    const coordKey = `${selectedPoint.latitude.toFixed(4)},${selectedPoint.longitude.toFixed(4)}`;
    if (lastGeocodedKeyRef.current === coordKey) return;
    lastGeocodedKeyRef.current = coordKey;

    let cancelled = false;
    reverseGeocodeCoordinates(selectedPoint.latitude, selectedPoint.longitude).then(
      (label) => {
        if (!cancelled && label) {
          setResolvedAddress(label);
        }
      }
    );

    return () => {
      cancelled = true;
    };
  }, [isOpen, selectedPoint]);

  if (!isOpen || !primaryPoint || !selectedPoint) return null;

  const coordText = formatCoordinates(
    selectedPoint.latitude,
    selectedPoint.longitude
  );
  const accuracyText = formatAccuracyMeters(selectedPoint.accuracy);
  const mapsExternalUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
    `${selectedPoint.latitude},${selectedPoint.longitude}`
  )}`;

  const handleSelectPoint = (pt: MapPinPoint) => {
    setSelectedPoint(pt);
    setResolvedAddress(pt.locationName?.trim() || '');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="tambike-map-modal-title"
        className="w-full sm:max-w-lg max-h-[92vh] flex flex-col rounded-t-3xl sm:rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden"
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

        <div className="p-4 sm:p-5 space-y-4 overflow-y-auto">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-400 flex items-center justify-center shrink-0">
              <MapPin className="w-5 h-5" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                {resolvedAddress || selectedPoint.locationName || selectedPoint.title}
              </p>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                {coordText}
                {accuracyText ? ` · ${accuracyText}` : ''}
                {selectedPoint.subtitle ? ` · ${selectedPoint.subtitle}` : ''}
              </p>
            </div>
          </div>

          <div className="w-full h-64 sm:h-72 rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950">
            {!mapsApiKey || mapsUnavailable ? (
              <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center space-y-2">
                <Navigation className="w-6 h-6 text-teal-600 dark:text-teal-400" />
                <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                  {resolvedAddress || 'GPS coordinates recorded'}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                  {coordText}
                </p>
              </div>
            ) : (
              <APIProvider apiKey={mapsApiKey} libraries={['marker']}>
                <InteractiveGoogleMap
                  selectedPoint={selectedPoint}
                  allPoints={allPoints}
                  fitAllOnMount={allPoints.length > 1}
                  resolvedAddress={resolvedAddress}
                  onSelectPoint={handleSelectPoint}
                  onMapUnavailable={() => setMapsUnavailable(true)}
                />
              </APIProvider>
            )}
          </div>

          {allPoints.length > 1 && (
            <div className="space-y-1.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Recorded Spots ({allPoints.length})
              </p>
              <ul className="max-h-36 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                {allPoints.map((pt) => {
                  const active = pt.id === selectedPoint.id;
                  return (
                    <li key={pt.id}>
                      <button
                        type="button"
                        onClick={() => handleSelectPoint(pt)}
                        className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                          active
                            ? 'bg-teal-50/80 dark:bg-teal-950/40'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/70'
                        }`}
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                            {pt.locationName || pt.title}
                          </p>
                          {pt.subtitle && (
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate font-mono">
                              {pt.subtitle}
                            </p>
                          )}
                        </div>
                        <span className="text-[11px] font-semibold text-teal-700 dark:text-teal-400 shrink-0">
                          {active ? 'Viewing' : 'Focus'}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          <div className="flex items-center justify-between gap-3 pt-1">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {allPoints.length > 1
                ? `${allPoints.length} locations recorded`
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
