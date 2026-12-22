﻿/*
  StopManagement.jsx

  Map-based Stop Management for Admin.

  Requirements:
    npm install leaflet react-leaflet
*/

import React, { useEffect, useMemo, useState } from "react";
import {
  MapContainer,
  Marker,
  Polyline,
  Popup,
  TileLayer,
  useMapEvents,
  useMap,
} from "react-leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";


// ------------------------------------------------------------
// Leaflet marker fix for Vite
// ------------------------------------------------------------

const markerIcon = L.icon({
  iconUrl:
    "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png",

  iconRetinaUrl:
    "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png",

  shadowUrl:
    "https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png",

  iconSize: [25, 41],
  iconAnchor: [12, 41],
  popupAnchor: [1, -34],
  shadowSize: [41, 41],
});

const routeStopIcon = L.divIcon({
  className: "route-stop-marker",
  html: '<span style="display:block;width:14px;height:14px;border:3px solid #111827;border-radius:50%;background:#fff;box-shadow:0 1px 5px rgba(15,23,42,.35)"></span>',
  iconSize: [20, 20],
  iconAnchor: [10, 10],
});

const routeStartIcon = L.divIcon({
  className: "route-start-marker",
  html: '<svg width="28" height="38" viewBox="0 0 28 38" aria-hidden="true"><path d="M14 1C6.8 1 1 6.8 1 14c0 9.2 13 23 13 23s13-13.8 13-23C27 6.8 21.2 1 14 1Z" fill="#ef4444" stroke="#fff" stroke-width="2"/><circle cx="14" cy="14" r="4" fill="#fff"/></svg>',
  iconSize: [28, 38],
  iconAnchor: [14, 38],
});

function createRouteInfoIcon(route) {
  const minutes = Math.max(1, Math.round(route.duration / 60));
  const kilometers = (route.distance / 1000).toFixed(1);

  return L.divIcon({
    className: "route-info-marker",
    html: `<div style="padding:6px 10px;border-radius:5px;background:#123ed1;color:#fff;box-shadow:0 2px 8px rgba(15,23,42,.35);font-family:Arial,sans-serif;font-size:12px;line-height:1.25;text-align:center;white-space:nowrap"><strong>${minutes} min</strong><br/><strong>${kilometers} km</strong></div>`,
    iconSize: [78, 42],
    iconAnchor: [39, 21],
  });
}


// ------------------------------------------------------------
// Default map center
// ------------------------------------------------------------

const DEFAULT_CENTER = [
  17.3297,
  76.8343,
];

const API_BASE = (import.meta.env.VITE_API_BASE_URL || "https://smart-student-bus-tracker-backend.onrender.com").replace(/\/+$/, "");


// ------------------------------------------------------------
// Map click selector
// ------------------------------------------------------------

function LocationPicker({
  selectedLocation,
  onSelect,
}) {

  useMapEvents({
    click(event) {

      onSelect({
        latitude: event.latlng.lat,
        longitude: event.latlng.lng,
      });

    },
  });

  if (!selectedLocation) {
    return null;
  }

  return (
    <Marker
      position={[
        selectedLocation.latitude,
        selectedLocation.longitude,
      ]}
      icon={markerIcon}
      draggable={true}
      eventHandlers={{
        dragend: (event) => {
          const position = event.target.getLatLng();
          onSelect({
            latitude: position.lat,
            longitude: position.lng,
          });
        },
      }}
    />
  );
}


// ------------------------------------------------------------
// Recenter map when editing a stop
// ------------------------------------------------------------

function MapRecenter({
  location,
}) {

  const map = useMap();

  useEffect(() => {

    if (!location) {
      return;
    }

    map.setView(
      [
        location.latitude,
        location.longitude,
      ],
      Math.max(
        map.getZoom(),
        15
      )
    );

  }, [location, map]);

  return null;
}

function ResponsiveMapSize() {
  const map = useMap();

  useEffect(() => {
    const resizeMap = () => {
      map.invalidateSize({ pan: false });
    };

    const container = map.getContainer();
    const observer = new ResizeObserver(resizeMap);

    observer.observe(container);
    window.addEventListener("resize", resizeMap);
    requestAnimationFrame(resizeMap);

    return () => {
      observer.disconnect();
      window.removeEventListener("resize", resizeMap);
    };
  }, [map]);

  return null;
}

function FitRouteBounds({ positions }) {
  const map = useMap();

  useEffect(() => {
    if (positions?.length) {
      map.fitBounds(positions, { padding: [40, 40], maxZoom: 15 });
    }
  }, [map, positions]);

  return null;
}


// ============================================================
// STOP MANAGEMENT
// ============================================================

export default function StopManagement({
  routes = [],
  token,
  onRoutesChanged,
}) {

  const [stops, setStops] =
    useState([]);

  const [selectedRouteId, setSelectedRouteId] =
    useState(
      routes.length
        ? routes[0].id
        : ""
    );

  const [stopName, setStopName] =
    useState("");

  const [stopType, setStopType] =
    useState("PICKUP");

  const [stopOrder, setStopOrder] =
    useState(1);

  const [location, setLocation] =
    useState(null);

  const [editingStopId, setEditingStopId] =
    useState(null);

  const [loading, setLoading] =
    useState(false);

  const [message, setMessage] =
    useState("");

  const [error, setError] =
    useState("");

  const [routeFormOpen, setRouteFormOpen] = useState(false);
  const [editingRoute, setEditingRoute] = useState(null);
  const [newRouteName, setNewRouteName] = useState("");
  const [newRouteCode, setNewRouteCode] = useState("");
  const [newRouteDescription, setNewRouteDescription] = useState("");
  const [routeOrigin, setRouteOrigin] = useState(null);
  const [routeOriginLoading, setRouteOriginLoading] = useState(false);
  const [previewRoute, setPreviewRoute] = useState(null);
  const [routeRequestError, setRouteRequestError] = useState({
    key: null,
    message: "",
  });
  const [locationError, setLocationError] = useState("");
  const [locationSearch, setLocationSearch] = useState("");
  const [locationSearchLoading, setLocationSearchLoading] = useState(false);


  const searchLocation = async (event) => {
    event.preventDefault();
    const query = locationSearch.trim();
    if (!query) return;

    setLocationSearchLoading(true);
    setLocationError("");

    try {
      const response = await fetch(
        `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=${encodeURIComponent(query)}`
      );
      const results = await response.json();
      if (!response.ok || !Array.isArray(results) || !results.length) {
        throw new Error("Location not found.");
      }

      setLocation({
        latitude: Number(results[0].lat),
        longitude: Number(results[0].lon),
      });
    } catch (searchError) {
      setLocationError(searchError.message || "Unable to search for this location.");
    } finally {
      setLocationSearchLoading(false);
    }
  };


  // ----------------------------------------------------------
  // Load stops
  // ----------------------------------------------------------

  const loadStops = async () => {

    if (!token) {
      return;
    }

    try {

      const response =
        await fetch(
          `${API_BASE}/api/stops`,
          {
            headers: {
              Authorization:
                `Bearer ${token}`,
            },
          }
        );

      const data =
        await response.json();

      if (!response.ok) {
        throw new Error(
          data.message ||
          "Unable to load stops."
        );
      }

      setStops(
        data.stops || []
      );

    } catch (loadError) {

      setError(
        loadError.message
      );

    }

  };


  useEffect(() => {
    loadStops();
  }, [token]);

  useEffect(() => {
    if (!selectedRouteId && routes.length) {
      setSelectedRouteId(routes[0].id);
    }
  }, [routes, selectedRouteId]);


  // ----------------------------------------------------------
  // Current route
  // ----------------------------------------------------------

  const currentRoute =
    useMemo(
      () =>
        routes.find(
          route =>
            String(route.id) ===
            String(selectedRouteId)
        ),
      [routes, selectedRouteId]
    );


  // ----------------------------------------------------------
  // Filter stops for selected route
  // ----------------------------------------------------------

  const routeStops =
    useMemo(
      () =>
        stops
          .filter(
            stop =>
              String(stop.route_id) ===
              String(selectedRouteId)
          )
          .sort(
            (a, b) =>
              Number(a.stop_order) -
              Number(b.stop_order)
          ),
      [stops, selectedRouteId]
    );

  const routeDestinations = useMemo(
    () =>
      routeStops
        .map((stop) => ({
          latitude: Number(stop.latitude),
          longitude: Number(stop.longitude),
        }))
        .filter(
          (stop) =>
            Number.isFinite(stop.latitude) &&
            Number.isFinite(stop.longitude) &&
            Math.abs(stop.latitude) <= 90 &&
            Math.abs(stop.longitude) <= 180
        ),
    [routeStops]
  );
  const routePreviewKey =
    routeOrigin && routeDestinations.length
      ? JSON.stringify([routeOrigin, routeDestinations])
      : null;
  const currentPreviewRoute =
    previewRoute?.key === routePreviewKey ? previewRoute : null;
  const currentRouteError =
    routeRequestError.key === routePreviewKey
      ? routeRequestError.message
      : "";
  const routePreviewLoading =
    Boolean(routePreviewKey) && !currentPreviewRoute && !currentRouteError;

  useEffect(() => {
    if (!routeOrigin || !routeDestinations.length || !routePreviewKey) {
      return undefined;
    }

    const controller = new AbortController();
    const waypoints = [routeOrigin, ...routeDestinations]
      .map(({ latitude, longitude }) => `${longitude},${latitude}`)
      .join(";");

    const loadDrivingRoute = async () => {
      try {
        const response = await fetch(
          `https://router.project-osrm.org/route/v1/driving/${waypoints}?overview=full&geometries=geojson&steps=false`,
          { signal: controller.signal }
        );
        const data = await response.json();

        if (!response.ok || data.code !== "Ok" || !data.routes?.length) {
          throw new Error(
            data.message || "No driving route could be found for these stops."
          );
        }

        const route = data.routes[0];
        const positions = route.geometry.coordinates
          .filter(
            (coordinate) =>
              Array.isArray(coordinate) &&
              Number.isFinite(coordinate[0]) &&
              Number.isFinite(coordinate[1])
          )
          .map(([longitude, latitude]) => [latitude, longitude]);

        if (!positions.length) {
          throw new Error("The routing service returned an empty route.");
        }

        setPreviewRoute({
          key: routePreviewKey,
          positions,
          distance: route.distance,
          duration: route.duration,
        });
        setRouteRequestError({ key: routePreviewKey, message: "" });
      } catch (routeError) {
        if (routeError.name !== "AbortError") {
          setRouteRequestError({
            key: routePreviewKey,
            message:
              routeError.message || "Unable to calculate the driving route.",
          });
        }
      }
    };

    loadDrivingRoute();

    return () => controller.abort();
  }, [routeOrigin, routeDestinations, routePreviewKey]);


  // ----------------------------------------------------------
  // Reset form
  // ----------------------------------------------------------

  const resetForm = () => {

    setEditingStopId(null);
    setStopName("");
    setStopType("PICKUP");
    setStopOrder(
      routeStops.length + 1
    );
    setLocation(null);
    setError("");

  };


  // ----------------------------------------------------------
  // Start editing
  // ----------------------------------------------------------

  const editStop = (stop) => {

    setEditingStopId(
      stop.id
    );

    setSelectedRouteId(
      stop.route_id
    );

    setStopName(
      stop.stop_name
    );

    setStopType(
      stop.stop_type
    );

    setStopOrder(
      stop.stop_order
    );

    setLocation({
      latitude:
        Number(stop.latitude),
      longitude:
        Number(stop.longitude),
    });

    setMessage("");

    setError("");

  };


  // ----------------------------------------------------------
  // Save stop
  // ----------------------------------------------------------

  const saveStop = async () => {

    setMessage("");
    setError("");

    if (!selectedRouteId) {

      setError(
        "Please select a route."
      );

      return;
    }

    if (!stopName.trim()) {

      setError(
        "Please enter a stop name."
      );

      return;
    }

    if (!location) {

      setError(
        "Click a location on the map before saving."
      );

      return;
    }

    setLoading(true);

    try {

      const url =
        editingStopId
          ? `${API_BASE}/api/stops/${editingStopId}`
          : `${API_BASE}/api/stops`;

      const response =
        await fetch(
          url,
          {
            method:
              editingStopId
                ? "PUT"
                : "POST",

            headers: {
              "Content-Type":
                "application/json",

              Authorization:
                `Bearer ${token}`,
            },

            body:
              JSON.stringify({
                route_id:
                  Number(selectedRouteId),

                stop_name:
                  stopName.trim(),

                stop_type:
                  stopType,

                latitude:
                  location.latitude,

                longitude:
                  location.longitude,

                stop_order:
                  Number(stopOrder),
              }),
          }
        );

      const data =
        await response.json();

      if (!response.ok) {

        throw new Error(
          data.message ||
          "Unable to save stop."
        );

      }

      setMessage(
        editingStopId
          ? "Stop updated successfully."
          : "Stop added successfully."
      );

      resetForm();

      await loadStops();

    } catch (saveError) {

      setError(
        saveError.message
      );

    } finally {

      setLoading(false);

    }

  };


  // ----------------------------------------------------------
  // Delete stop
  // ----------------------------------------------------------

  const deleteStop = async (stop) => {

    const confirmed =
      window.confirm(
        `Delete "${stop.stop_name}"?`
      );

    if (!confirmed) {
      return;
    }

    setError("");
    setMessage("");

    try {

      const response =
        await fetch(
          `${API_BASE}/api/stops/${stop.id}`,
          {
            method: "DELETE",

            headers: {
              Authorization:
                `Bearer ${token}`,
            },
          }
        );

      const data =
        await response.json();

      if (!response.ok) {

        throw new Error(
          data.message ||
          "Unable to delete stop."
        );

      }

      setMessage(
        data.message ||
        "Stop deleted successfully."
      );

      if (
        editingStopId ===
        stop.id
      ) {
        resetForm();
      }

      await loadStops();

    } catch (deleteError) {

      setError(
        deleteError.message
      );

    }

  };


  const saveRoute = async (event) => {
    event.preventDefault();
    setError("");
    setMessage("");
    if (!newRouteName.trim()) {
      setError("Enter a route name.");
      return;
    }
    setLoading(true);
    const routeId = editingRoute?.id;
    try {
      const response = await fetch(
        routeId
          ? `${API_BASE}/api/routes/${routeId}`
          : `${API_BASE}/api/routes`,
        {
        method: routeId ? "PATCH" : "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          route_name: newRouteName.trim(),
          route_code: newRouteCode.trim().toUpperCase(),
          description: newRouteDescription.trim(),
        }),
        }
      );
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.message || data.error || "Unable to save route.");
      }
      setMessage(data.message || (routeId ? "Route updated successfully." : "Route created successfully."));
      setNewRouteName("");
      setNewRouteCode("");
      setNewRouteDescription("");
      setEditingRoute(null);
      setRouteFormOpen(false);
      await onRoutesChanged?.();
      const savedRouteId = data.data?.id || data.route?.id || data.id || data.route_id || routeId;
      if (savedRouteId) setSelectedRouteId(String(savedRouteId));
    } catch (saveError) {
      setError(saveError.message || "Unable to save route.");
    } finally {
      setLoading(false);
    }
  };

  const deactivateRoute = async () => {
    const route = currentRoute;
    if (!route || !window.confirm(
      `Deactivate route "${route.route_name}"? Saved stops and trip history will be preserved.`
    )) {
      return;
    }

    setError("");
    setMessage("");
    setLoading(true);
    try {
      const response = await fetch(`${API_BASE}/api/routes/${route.id}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.message || data.error || "Unable to deactivate route.");
      }
      setMessage(data.message || "Route deactivated successfully.");
      setSelectedRouteId("");
      setEditingRoute(null);
      setRouteFormOpen(false);
      resetForm();
      await onRoutesChanged?.();
    } catch (deleteError) {
      setError(deleteError.message || "Unable to deactivate route.");
    } finally {
      setLoading(false);
    }
  };

  const restoreRoute = async (route) => {
    setError("");
    setMessage("");
    setLoading(true);
    try {
      const response = await fetch(`${API_BASE}/api/routes/${route.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ is_active: 1 }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.message || data.error || "Unable to restore route.");
      }
      await onRoutesChanged?.();
      setSelectedRouteId(String(route.id));
      setMessage(data.message || "Route restored successfully.");
    } catch (restoreError) {
      setError(restoreError.message || "Unable to restore route.");
    } finally {
      setLoading(false);
    }
  };

  const useCurrentLocation = () => {
    setLocationError("");

    if (!navigator.geolocation) {
      setLocationError("This browser does not support location access.");
      return;
    }

    setRouteOriginLoading(true);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setRouteOrigin({
          latitude: coords.latitude,
          longitude: coords.longitude,
        });
        setRouteOriginLoading(false);
      },
      (locationError) => {
        const message =
          locationError.code === locationError.PERMISSION_DENIED
            ? "Location access was denied. Allow location access and try again."
            : locationError.code === locationError.POSITION_UNAVAILABLE
              ? "Your current location is unavailable."
              : "Timed out while getting your location. Try again.";
        setLocationError(message);
        setRouteOriginLoading(false);
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 }
    );
  };


  // ----------------------------------------------------------
  // Render
  // ----------------------------------------------------------

  return (
    <div
      className="stop-management"
      style={{
        display: "grid",
        gridTemplateColumns:
          "360px minmax(0, 1fr)",
        gap: "16px",
        height: "100%",
        minHeight: "620px",
      }}
    >

      {/* =====================================================
          LEFT PANEL
          ===================================================== */}

      <section
        style={{
          background: "#fff",
          border: "1px solid #e4e9f1",
          borderRadius: "18px",
          padding: "18px",
          overflow: "auto",
          boxShadow:
            "0 8px 25px rgba(15,23,42,.05)",
        }}
      >

        <div
          style={{
            marginBottom: "18px",
          }}
        >

          <p
            style={{
              margin: 0,
              color: "#71809a",
              fontSize: "9px",
              fontWeight: 850,
              letterSpacing: ".8px",
            }}
          >
            ROUTE MANAGEMENT
          </p>

          <h2
            style={{
              margin:
                "5px 0 0",
              color: "#172033",
              fontSize: "20px",
              fontWeight: 850,
            }}
          >
            Manage Stops
          </h2>

          <button
            type="button"
            onClick={() => {
              if (routeFormOpen) {
                setRouteFormOpen(false);
                setEditingRoute(null);
                return;
              }
              setEditingRoute(null);
              setNewRouteName("");
              setNewRouteCode("");
              setNewRouteDescription("");
              setRouteFormOpen(true);
            }}
            style={{ marginTop: "12px", border: 0, borderRadius: "9px", padding: "10px 12px", background: "#2563eb", color: "#fff", fontWeight: 700, cursor: "pointer" }}
          >
            {routeFormOpen ? "Close Route Form" : "+ Create Route"}
          </button>

          {editingRoute && (
            <button
              type="button"
              className="crud-edit-backdrop"
              aria-hidden="true"
              tabIndex={-1}
              onClick={() => {
                setRouteFormOpen(false);
                setEditingRoute(null);
              }}
              disabled={loading}
            />
          )}

          {routeFormOpen && (
            <form
              onSubmit={saveRoute}
              className={editingRoute ? "crud-edit-dialog" : undefined}
              role={editingRoute ? "dialog" : undefined}
              aria-modal={editingRoute ? "true" : undefined}
              aria-labelledby={editingRoute ? "route-edit-title" : undefined}
              style={{ marginTop: "12px", display: "grid", gap: "8px" }}
            >
              {editingRoute && (
                <button
                  type="button"
                  className="crud-edit-close"
                  aria-label="Close route editor"
                  onClick={() => {
                    setRouteFormOpen(false);
                    setEditingRoute(null);
                  }}
                  disabled={loading}
                >
                  ×
                </button>
              )}
              <strong id={editingRoute ? "route-edit-title" : undefined}>
                {editingRoute ? "Edit route" : "Create route"}
              </strong>
              <input
                value={newRouteName}
                onChange={(event) => setNewRouteName(event.target.value)}
                placeholder="Route name"
                required
                autoFocus={Boolean(editingRoute)}
              />
              <input value={newRouteCode} onChange={(event) => setNewRouteCode(event.target.value)} placeholder="Unique route code (e.g. RTE-001)" required />
              <input value={newRouteDescription} onChange={(event) => setNewRouteDescription(event.target.value)} placeholder="Description (optional)" />
              <button type="submit" disabled={loading}>{loading ? "Saving…" : editingRoute ? "Save Changes" : "Save Route"}</button>
              {editingRoute && (
                <button
                  type="button"
                  onClick={() => {
                    setRouteFormOpen(false);
                    setEditingRoute(null);
                  }}
                  disabled={loading}
                >
                  Cancel
                </button>
              )}
            </form>
          )}

        </div>


        {/* Route */}

        <label
          style={{
            display: "block",
            marginBottom: "6px",
            color: "#47566f",
            fontSize: "11px",
            fontWeight: 800,
          }}
        >
          Route
        </label>

        <select
          value={selectedRouteId}
          onChange={event => {

            setSelectedRouteId(
              event.target.value
            );

            setEditingRoute(null);
            setRouteFormOpen(false);
            resetForm();

          }}
          style={{
            width: "100%",
            minHeight: "43px",
            padding: "0 11px",
            border:
              "1px solid #dfe6ef",
            borderRadius: "10px",
            background: "#f8fafc",
            color: "#26344c",
            fontFamily: "inherit",
            fontSize: "12px",
            outline: "none",
          }}
        >

          <option value="">
            Select route
          </option>

          {routes
            .filter((route) => Number(route.is_active) !== 0)
            .map(route => (

            <option
              key={route.id}
              value={route.id}
            >
              {route.route_name}
            </option>

          ))}

        </select>

        {routes.some((route) => Number(route.is_active) === 0) && (
          <div style={{ marginTop: "12px", display: "grid", gap: "6px" }}>
            <strong style={{ fontSize: "11px" }}>Inactive routes</strong>
            {routes
              .filter((route) => Number(route.is_active) === 0)
              .map((route) => (
                <div
                  key={`inactive-${route.id}`}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: "8px",
                    padding: "8px",
                    borderRadius: "8px",
                    background: "#f8fafc",
                  }}
                >
                  <span>{route.route_name}</span>
                  <button
                    type="button"
                    onClick={() => restoreRoute(route)}
                    disabled={loading}
                  >
                    Restore
                  </button>
                </div>
              ))}
          </div>
        )}

        {currentRoute && (
          <div style={{ display: "flex", gap: "8px", marginTop: "8px" }}>
            <button
              type="button"
              onClick={() => {
                setEditingRoute(currentRoute);
                setNewRouteName(currentRoute.route_name || "");
                setNewRouteCode(currentRoute.route_code || "");
                setNewRouteDescription(currentRoute.description || "");
                setRouteFormOpen(true);
              }}
            >
              Edit Route
            </button>
            <button
              type="button"
              onClick={deactivateRoute}
              disabled={loading}
            >
              Deactivate Route
            </button>
          </div>
        )}

        {editingStopId && (
          <button
            type="button"
            className="crud-edit-backdrop"
            aria-hidden="true"
            tabIndex={-1}
            onClick={resetForm}
            disabled={loading}
          />
        )}

        <div
          className={editingStopId ? "crud-edit-dialog" : undefined}
          role={editingStopId ? "dialog" : undefined}
          aria-modal={editingStopId ? "true" : undefined}
          aria-labelledby={editingStopId ? "stop-edit-title" : undefined}
        >
        {editingStopId && (
          <>
            <button
              type="button"
              className="crud-edit-close"
              aria-label="Close stop editor"
              onClick={resetForm}
              disabled={loading}
            >
              ×
            </button>
            <h3 id="stop-edit-title" style={{ margin: "0 42px 12px 0" }}>
              Edit stop
            </h3>
          </>
        )}

        {/* Stop name */}

        <label
          style={{
            display: "block",
            margin:
              "14px 0 6px",
            color: "#47566f",
            fontSize: "11px",
            fontWeight: 800,
          }}
        >
          Stop Name
        </label>

        <input
          value={stopName}
          onChange={event =>
            setStopName(
              event.target.value
            )
          }
          placeholder="e.g. Gandhi Nagar"
          style={{
            width: "100%",
            minHeight: "43px",
            padding: "0 11px",
            boxSizing: "border-box",
            border:
              "1px solid #dfe6ef",
            borderRadius: "10px",
            background: "#f8fafc",
            color: "#26344c",
            fontFamily: "inherit",
            fontSize: "12px",
            outline: "none",
          }}
        />


        {/* Stop type */}

        <label
          style={{
            display: "block",
            margin:
              "14px 0 7px",
            color: "#47566f",
            fontSize: "11px",
            fontWeight: 800,
          }}
        >
          Stop Type
        </label>

        <div
          style={{
            display: "grid",
            gridTemplateColumns:
              "1fr 1fr",
            gap: "7px",
          }}
        >

          {["PICKUP", "DROP"].map(type => (

            <button
              key={type}
              type="button"
              onClick={() =>
                setStopType(type)
              }
              style={{
                minHeight: "40px",
                border:
                  stopType === type
                    ? "1px solid #bcd7ff"
                    : "1px solid #e1e7ef",
                borderRadius: "10px",
                background:
                  stopType === type
                    ? "#edf5ff"
                    : "#fff",
                color:
                  stopType === type
                    ? "#2563eb"
                    : "#687991",
                fontFamily: "inherit",
                fontSize: "10px",
                fontWeight: 850,
                cursor: "pointer",
              }}
            >
              {type === "PICKUP"
                ? "🟢 Pickup"
                : "🔴 Drop"}
            </button>

          ))}

        </div>


        {/* Order */}

        <label
          style={{
            display: "block",
            margin:
              "14px 0 6px",
            color: "#47566f",
            fontSize: "11px",
            fontWeight: 800,
          }}
        >
          Stop Order
        </label>

        <input
          type="number"
          min="1"
          value={stopOrder}
          onChange={event =>
            setStopOrder(
              event.target.value
            )
          }
          style={{
            width: "100%",
            minHeight: "43px",
            padding: "0 11px",
            boxSizing: "border-box",
            border:
              "1px solid #dfe6ef",
            borderRadius: "10px",
            background: "#f8fafc",
            color: "#26344c",
            fontFamily: "inherit",
            fontSize: "12px",
            outline: "none",
          }}
        />

        {editingStopId && location && (
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "1fr 1fr",
              gap: "8px",
              marginTop: "12px",
            }}
          >
            <label style={{ display: "grid", gap: "5px", color: "#47566f", fontSize: "11px", fontWeight: 800 }}>
              Latitude
              <input
                type="number"
                step="any"
                value={location.latitude}
                onChange={(event) =>
                  setLocation((previous) => ({
                    ...previous,
                    latitude: Number(event.target.value),
                  }))
                }
              />
            </label>
            <label style={{ display: "grid", gap: "5px", color: "#47566f", fontSize: "11px", fontWeight: 800 }}>
              Longitude
              <input
                type="number"
                step="any"
                value={location.longitude}
                onChange={(event) =>
                  setLocation((previous) => ({
                    ...previous,
                    longitude: Number(event.target.value),
                  }))
                }
              />
            </label>
          </div>
        )}

        {/* Selected location */}

        <div
          style={{
            marginTop: "14px",
            padding: "11px",
            borderRadius: "11px",
            background:
              location
                ? "#edf8f1"
                : "#f7f9fc",
            border:
              location
                ? "1px solid #ccebd9"
                : "1px solid #e6ebf2",
          }}
        >

          <div
            style={{
              color: "#71809a",
              fontSize: "9px",
              fontWeight: 850,
              letterSpacing: ".5px",
            }}
          >
            SELECTED MAP LOCATION
          </div>

          {location ? (

            <div
              style={{
                marginTop: "5px",
                color: "#217447",
                fontSize: "11px",
                fontWeight: 800,
              }}
            >
              📍{" "}
              {location.latitude.toFixed(6)}
              {" , "}
              {location.longitude.toFixed(6)}
            </div>

          ) : (

            <div
              style={{
                marginTop: "5px",
                color: "#8a98ab",
                fontSize: "10px",
              }}
            >
              Click anywhere on the map.
            </div>

          )}

        </div>


        {/* Messages */}

        {message && (

          <div
            style={{
              marginTop: "10px",
              padding: "10px",
              borderRadius: "10px",
              background: "#edf8f1",
              color: "#187343",
              fontSize: "10px",
              fontWeight: 750,
            }}
          >
            ✓ {message}
          </div>

        )}

        {error && (

          <div
            style={{
              marginTop: "10px",
              padding: "10px",
              borderRadius: "10px",
              background: "#fff1f2",
              color: "#b42336",
              fontSize: "10px",
              fontWeight: 750,
            }}
          >
            {error}
          </div>

        )}


        {/* Save / Cancel */}

        <div
          style={{
            display: "grid",
            gridTemplateColumns:
              editingStopId
                ? "1fr 1fr"
                : "1fr",
            gap: "7px",
            marginTop: "13px",
          }}
        >

          {editingStopId && (

            <button
              type="button"
              onClick={resetForm}
              disabled={loading}
              style={{
                minHeight: "43px",
                border:
                  "1px solid #dfe6ef",
                borderRadius: "10px",
                background: "#fff",
                color: "#64748b",
                fontFamily: "inherit",
                fontSize: "10px",
                fontWeight: 800,
                cursor: "pointer",
              }}
            >
              Cancel
            </button>

          )}

          <button
            type="button"
            disabled={loading}
            onClick={saveStop}
            style={{
              minHeight: "43px",
              border: "0",
              borderRadius: "10px",
              background: "#2563eb",
              color: "#fff",
              fontFamily: "inherit",
              fontSize: "10px",
              fontWeight: 850,
              cursor:
                loading
                  ? "wait"
                  : "pointer",
              opacity:
                loading
                  ? .7
                  : 1,
            }}
          >
            {loading
              ? "Saving..."
              : editingStopId
                ? "Save Changes"
                : "📍 Save Stop"}
          </button>

        </div>

        </div>

        {/* Existing stops */}

        <div
          style={{
            marginTop: "22px",
          }}
        >

          <p
            style={{
              margin:
                "0 0 8px",
              color: "#71809a",
              fontSize: "9px",
              fontWeight: 850,
              letterSpacing: ".8px",
            }}
          >
            STOPS ON THIS ROUTE
          </p>

          {routeStops.length === 0 ? (

            <div
              style={{
                padding: "16px",
                textAlign: "center",
                border:
                  "1px dashed #dce3ed",
                borderRadius: "11px",
                color: "#8996a9",
                fontSize: "10px",
              }}
            >
              No stops added yet.
            </div>

          ) : (

            <div
              style={{
                display: "grid",
                gap: "7px",
              }}
            >

              {routeStops.map(stop => (

                <div
                  key={stop.id}
                  style={{
                    padding: "10px",
                    border:
                      "1px solid #e5ebf3",
                    borderRadius: "11px",
                    background: "#f8fafc",
                  }}
                >

                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "8px",
                    }}
                  >

                    <div
                      style={{
                        width: "28px",
                        height: "28px",
                        flex: "0 0 28px",
                        display: "flex",
                        alignItems: "center",
                        justifyContent:
                          "center",
                        borderRadius: "8px",
                        background:
                          stop.stop_type ===
                          "PICKUP"
                            ? "#e9f8ef"
                            : "#fff0f2",
                      }}
                    >
                      {stop.stop_type ===
                      "PICKUP"
                        ? "🟢"
                        : "🔴"}
                    </div>

                    <div
                      style={{
                        flex: 1,
                        minWidth: 0,
                      }}
                    >

                      <strong
                        style={{
                          display: "block",
                          color: "#27344b",
                          fontSize: "11px",
                          fontWeight: 850,
                        }}
                      >
                        {stop.stop_order}.{" "}
                        {stop.stop_name}
                      </strong>

                      <small
                        style={{
                          display: "block",
                          marginTop: "3px",
                          color: "#8592a6",
                          fontSize: "8px",
                        }}
                      >
                        {stop.stop_type}
                        {" • "}
                        {Number(
                          stop.latitude
                        ).toFixed(5)}
                        {", "}
                        {Number(
                          stop.longitude
                        ).toFixed(5)}
                      </small>

                    </div>

                  </div>


                  <div
                    style={{
                      display: "flex",
                      gap: "6px",
                      marginTop: "8px",
                    }}
                  >

                    <button
                      type="button"
                      onClick={() =>
                        editStop(stop)
                      }
                      style={{
                        flex: 1,
                        minHeight: "31px",
                        border:
                          "1px solid #dce6f2",
                        borderRadius: "8px",
                        background: "#fff",
                        color: "#315fd5",
                        fontFamily:
                          "inherit",
                        fontSize: "9px",
                        fontWeight: 800,
                        cursor: "pointer",
                      }}
                    >
                      Edit
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        deleteStop(stop)
                      }
                      style={{
                        flex: 1,
                        minHeight: "31px",
                        border:
                          "1px solid #fecaca",
                        borderRadius: "8px",
                        background: "#fff1f2",
                        color: "#b42336",
                        fontFamily:
                          "inherit",
                        fontSize: "9px",
                        fontWeight: 800,
                        cursor: "pointer",
                      }}
                    >
                      Delete
                    </button>

                  </div>

                </div>

              ))}

            </div>

          )}

        </div>

      </section>


      {/* =====================================================
          RIGHT MAP
          ===================================================== */}

      <section
        style={{
          position: "relative",
          minWidth: 0,
          overflow: "hidden",
          borderRadius: "18px",
          border: "1px solid #e2e8f0",
          background: "#e9eef5",
          boxShadow:
            "0 8px 25px rgba(15,23,42,.05)",
        }}
      >

        <MapContainer
          center={DEFAULT_CENTER}
          zoom={14}
          scrollWheelZoom={true}
          style={{
            width: "100%",
            height: "100%",
            minHeight: "620px",
          }}
        >

          <TileLayer
            attribution='&copy; OpenStreetMap contributors'
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          />

          <ResponsiveMapSize />

          <MapRecenter
            location={location}
          />

          <MapRecenter
            location={routeOrigin}
          />

          <FitRouteBounds
            positions={currentPreviewRoute?.positions}
          />

          <LocationPicker
            selectedLocation={location}
            onSelect={setLocation}
          />

          {currentPreviewRoute && (
            <Polyline
              positions={currentPreviewRoute.positions}
              pathOptions={{ color: "#fff", weight: 10, opacity: 0.95 }}
            />
          )}

          {currentPreviewRoute && (
            <Polyline
              positions={currentPreviewRoute.positions}
              pathOptions={{ color: "#3510ce", weight: 6, opacity: 0.98 }}
            />
          )}

          {routeOrigin && (
            <Marker
              position={[routeOrigin.latitude, routeOrigin.longitude]}
              icon={routeStartIcon}
            >
              <Popup>Current location · Route start</Popup>
            </Marker>
          )}

          {currentPreviewRoute && (
            <Marker
              position={
                currentPreviewRoute.positions[
                  Math.floor(currentPreviewRoute.positions.length / 2)
                ]
              }
              icon={createRouteInfoIcon(currentPreviewRoute)}
              interactive={false}
            />
          )}

          {routeStops.map(stop => (

            <Marker
              key={stop.id}
              position={[
                Number(stop.latitude),
                Number(stop.longitude),
              ]}
              icon={routeStopIcon}
              opacity={
                editingStopId === stop.id
                  ? 0.45
                  : 1
              }
            >
              <Popup>
                {stop.stop_order}. {stop.stop_name}
              </Popup>
            </Marker>

          ))}

        </MapContainer>


        <form
          onSubmit={searchLocation}
          style={{
            position: "absolute",
            zIndex: 1001,
            right: "14px",
            top: "14px",
            display: "flex",
            gap: "6px",
            width: "min(360px, calc(100% - 28px))",
          }}
        >
          <input
            value={locationSearch}
            onChange={(event) => setLocationSearch(event.target.value)}
            placeholder="Search a stop location"
            aria-label="Search a stop location"
            style={{
              flex: 1,
              minWidth: 0,
              padding: "10px 12px",
              border: "1px solid #dbe3ef",
              borderRadius: "10px",
              background: "#fff",
              fontFamily: "inherit",
            }}
          />
          <button
            type="submit"
            disabled={locationSearchLoading}
            style={{
              border: 0,
              borderRadius: "10px",
              background: "#2563eb",
              color: "#fff",
              padding: "10px 12px",
              fontWeight: 800,
            }}
          >
            {locationSearchLoading ? "Searching…" : "Search"}
          </button>
        </form>


        {/* Map instruction */}

        <div
          style={{
            position: "absolute",
            zIndex: 1000,
            left: "14px",
            top: "14px",
            maxWidth: "290px",
            padding: "11px 14px",
            borderRadius: "12px",
            background:
              "rgba(255,255,255,.96)",
            border:
              "1px solid #e3e9f1",
            boxShadow:
              "0 8px 20px rgba(15,23,42,.10)",
          }}
        >

          <strong
            style={{
              display: "block",
              color: "#26344c",
              fontSize: "11px",
              fontWeight: 850,
            }}
          >
            📍 Click the map to select a stop
          </strong>

          <span
            style={{
              display: "block",
              marginTop: "3px",
              color: "#8492a7",
              fontSize: "9px",
            }}
          >
            {currentRoute
              ? currentRoute.route_name
              : "Select a route first"}
          </span>

        </div>

        <div
          style={{
            position: "absolute",
            zIndex: 1000,
            right: "14px",
            top: "14px",
            width: "min(300px, calc(100% - 28px))",
            boxSizing: "border-box",
            padding: "12px",
            borderRadius: "12px",
            background: "rgba(255,255,255,.97)",
            border: "1px solid #e3e9f1",
            boxShadow: "0 8px 20px rgba(15,23,42,.10)",
          }}
        >
          <button
            type="button"
            onClick={useCurrentLocation}
            disabled={routeOriginLoading || routePreviewLoading || !routeStops.length}
            style={{
              width: "100%",
              minHeight: "38px",
              border: 0,
              borderRadius: "8px",
              background: "#2563eb",
              color: "#fff",
              fontFamily: "inherit",
              fontSize: "11px",
              fontWeight: 800,
              cursor:
                routeOriginLoading || routePreviewLoading || !routeStops.length
                  ? "not-allowed"
                  : "pointer",
              opacity:
                routeOriginLoading || routePreviewLoading || !routeStops.length
                  ? 0.65
                  : 1,
            }}
          >
            {routeOriginLoading
              ? "Getting current location…"
              : routePreviewLoading
                ? "Calculating driving route…"
                : routeOrigin
                  ? "Refresh route from my location"
                  : "Build route from my location"}
          </button>

          <p
            style={{
              margin: "8px 0 0",
              color: "#71809a",
              fontSize: "9px",
              lineHeight: 1.45,
            }}
          >
            Route preview sends your location and this route’s stop coordinates
            to the public OSRM routing service.
          </p>

          {(locationError || currentRouteError) && (
            <p
              role="alert"
              style={{
                margin: "8px 0 0",
                color: "#b42336",
                fontSize: "10px",
                lineHeight: 1.4,
              }}
            >
              {locationError || currentRouteError}
            </p>
          )}

          {currentPreviewRoute && !routePreviewLoading && (
            <p
              style={{
                margin: "8px 0 0",
                color: "#26344c",
                fontSize: "10px",
                fontWeight: 750,
              }}
            >
              Driving route · {(currentPreviewRoute.distance / 1000).toFixed(1)} km ·{" "}
              {Math.max(1, Math.round(currentPreviewRoute.duration / 60))} min
            </p>
          )}

          {routeOrigin && !routePreviewLoading && !currentPreviewRoute && !locationError && !currentRouteError && (
            <p
              style={{
                margin: "8px 0 0",
                color: "#71809a",
                fontSize: "10px",
              }}
            >
              Add stops with valid coordinates to preview a route.
            </p>
          )}
        </div>

      </section>

    </div>
  );
}
