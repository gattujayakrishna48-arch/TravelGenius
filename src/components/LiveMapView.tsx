import { useCallback, useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { LocateFixed, Navigation, Search } from 'lucide-react';
import type { GeoPoint, LiveMapRouteResponse } from '../types/travel.ts';

interface LiveMapViewProps {
  initialOrigin?: string;
  initialDestination?: string;
  compact?: boolean;
}

function makePinIcon(color: string, label: string) {
  return L.divIcon({
    className: '',
    html: `<div style="display:flex;align-items:center;justify-content:center;width:28px;height:28px;border-radius:9999px;background:${color};color:#fff;font-weight:700;font-size:12px;border:2px solid #fff;box-shadow:0 2px 8px rgba(15,23,42,0.28);">${label}</div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    popupAnchor: [0, -14],
  });
}

function escapePopupText(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      case "'":
        return '&#39;';
      default:
        return ch;
    }
  });
}

export function LiveMapView({
  initialOrigin = 'Tirupati',
  initialDestination = 'Bengaluru',
  compact = false,
}: LiveMapViewProps) {
  const [origin, setOrigin] = useState(initialOrigin);
  const [destination, setDestination] = useState(initialDestination);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [routeData, setRouteData] = useState<LiveMapRouteResponse | null>(null);
  const [userLocation, setUserLocation] = useState<GeoPoint | null>(null);
  const [locating, setLocating] = useState(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);

  useEffect(() => {
    setOrigin(initialOrigin);
    setDestination(initialDestination);
  }, [initialOrigin, initialDestination]);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = L.map(containerRef.current, {
      center: [13.2, 78.5],
      zoom: 7,
      zoomControl: true,
    });
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 18,
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);
    const group = L.layerGroup().addTo(map);
    mapRef.current = map;
    layerGroupRef.current = group;

    return () => {
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
    };
  }, []);

  const fetchRoute = useCallback(async (orig: string, dest: string) => {
    const cleanOrig = orig.trim();
    const cleanDest = dest.trim();
    if (cleanOrig.length < 2 || cleanDest.length < 2) {
      setError('Enter both a starting point and a destination.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        origin: cleanOrig,
        destination: cleanDest,
      });
      const res = await fetch(`/api/map/route?${params.toString()}`);
      const data = await res.json();
      if (!res.ok) {
        setError(data.detail || 'Could not load route on the map.');
        return;
      }
      setRouteData(data as LiveMapRouteResponse);
    } catch {
      setError('Unable to reach the live map service right now.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (initialOrigin.trim().length >= 2 && initialDestination.trim().length >= 2) {
      void fetchRoute(initialOrigin, initialDestination);
    }
  }, [initialOrigin, initialDestination, fetchRoute]);

  useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group) return;

    group.clearLayers();
    const boundsPoints: [number, number][] = [];

    if (routeData) {
      const startPt: [number, number] = [routeData.origin.lat, routeData.origin.lng];
      const endPt: [number, number] = [routeData.destination.lat, routeData.destination.lng];
      boundsPoints.push(startPt, endPt);

      const lineCoords: [number, number][] =
        routeData.coordinates.length >= 2 ? routeData.coordinates : [startPt, endPt];

      L.polyline(lineCoords, {
        color: '#1d4ed8',
        weight: routeData.isStraightLineFallback ? 3 : 4,
        opacity: 0.88,
        dashArray: routeData.isStraightLineFallback ? '8 8' : undefined,
      }).addTo(group);

      L.marker(startPt, { icon: makePinIcon('#0f172a', 'A') })
        .bindPopup(
          `<strong>Start</strong><br/>${escapePopupText(routeData.origin.name)}`
        )
        .addTo(group);

      L.marker(endPt, { icon: makePinIcon('#1d4ed8', 'B') })
        .bindPopup(
          `<strong>Destination</strong><br/>${escapePopupText(routeData.destination.name)}`
        )
        .addTo(group);

      if (lineCoords.length > 2) {
        const lineBounds = L.latLngBounds(lineCoords);
        map.fitBounds(lineBounds, { padding: [44, 44], maxZoom: 12 });
      }
    }

    if (userLocation) {
      const mePt: [number, number] = [userLocation.lat, userLocation.lng];
      boundsPoints.push(mePt);
      L.marker(mePt, { icon: makePinIcon('#047857', '•') })
        .bindPopup(`<strong>Your Location</strong>`)
        .addTo(group);
      if (!routeData) {
        map.setView(mePt, 12);
      }
    }

    if (boundsPoints.length >= 2 && (!routeData || routeData.coordinates.length <= 2)) {
      map.fitBounds(L.latLngBounds(boundsPoints), { padding: [48, 48], maxZoom: 12 });
    }
  }, [routeData, userLocation]);

  const handleLocateMe = () => {
    if (!navigator.geolocation) {
      setError('Location services are not supported in this browser.');
      return;
    }
    setLocating(true);
    setError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setUserLocation({
          name: 'Current Location',
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
        });
        setLocating(false);
      },
      () => {
        setError('Unable to access your current location. Check browser location permissions.');
        setLocating(false);
      },
      { enableHighAccuracy: false, timeout: 10000 }
    );
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void fetchRoute(origin, destination);
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="p-5 sm:p-6 border-b border-slate-100 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h2 className={`${compact ? 'text-base' : 'text-xl'} font-bold text-slate-900`}>
              {compact ? 'Live Route Map' : 'Interactive Live Map'}
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
              Zoom, pan, inspect road routes, or center on your current location.
            </p>
          </div>
          <button
            type="button"
            onClick={handleLocateMe}
            disabled={locating}
            className="inline-flex items-center gap-1.5 self-start px-3.5 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <LocateFixed className="w-3.5 h-3.5" />
            {locating ? 'Locating...' : 'Use My Location'}
          </button>
        </div>

        {!compact ? (
          <form onSubmit={handleSubmit} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
            <input
              type="text"
              value={origin}
              onChange={(e) => setOrigin(e.target.value)}
              placeholder="Starting city (e.g., Tirupati)"
              aria-label="Route origin"
              className="sm:col-span-5 px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            />
            <input
              type="text"
              value={destination}
              onChange={(e) => setDestination(e.target.value)}
              placeholder="Destination city (e.g., Bengaluru)"
              aria-label="Route destination"
              className="sm:col-span-5 px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            />
            <button
              type="submit"
              disabled={loading}
              className="sm:col-span-2 inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              <Search className="w-4 h-4" />
              {loading ? 'Loading...' : 'Show Route'}
            </button>
          </form>
        ) : null}

        {error ? (
          <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3.5 py-2.5">
            {error}
          </p>
        ) : null}
      </div>

      {/* Explicit pixel height ensures the interactive map never collapses */}
      <div
        ref={containerRef}
        className={`w-full ${compact ? 'h-[320px]' : 'h-[480px]'} bg-slate-100 relative z-0`}
        aria-label="Interactive road trip map"
      />

      <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-slate-600">
        {routeData ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="inline-flex items-center gap-1 font-semibold text-slate-900">
              <Navigation className="w-3.5 h-3.5 text-blue-700" />
              {routeData.distanceKm.toFixed(1)} km
            </span>
            <span aria-hidden="true">·</span>
            <span>Est. {routeData.durationText}</span>
            {routeData.isStraightLineFallback ? (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-amber-800">Direct-line estimate</span>
              </>
            ) : null}
          </div>
        ) : (
          <span>Enter a start and destination to draw a live route.</span>
        )}
        <span className="text-slate-500">Map data &copy; OpenStreetMap contributors</span>
      </div>
    </div>
  );
}
