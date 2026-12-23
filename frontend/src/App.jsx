import { useEffect, useMemo, useRef, useState } from "react";

import {
  MapContainer,
  TileLayer,
  Marker,
  Popup,
  Polyline,
  CircleMarker,
  Tooltip,
  useMap,
} from "react-leaflet";
import { divIcon } from "leaflet";

import "leaflet/dist/leaflet.css";
import "./App.css";
import StopManagement from "./StopManagement";
import AdminWorkspace from "./AdminWorkspace";
import {
  fetchOsrmRoute,
  osrmRouteToLeafletPositions,
} from "./roadRouting";

import {
  parentMenu,
  adminMenu,
  driverMenu,
} from "./flowConfig";
const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:5000").replace(/\/+$/, "");
const INSTITUTION_LOCATION = {
  name: "Shetty Institute of Technology",
  latitude: 17.288002,
  longitude: 76.868086,
};
const ADMIN_MAP_ROUTE_COLORS = [
  "#2563eb",
  "#0f9f92",
  "#8b5cf6",
  "#f97316",
  "#db2777",
  "#16a34a",
  "#0891b2",
  "#ca8a04",
];

function uniqueStopsByLocation(stops = []) {
  const seen = new Set();
  return stops.filter((stop) => {
    const latitude = Number(stop.latitude);
    const longitude = Number(stop.longitude);
    const key = `${latitude.toFixed(5)},${longitude.toFixed(5)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function distanceBetweenCoordinates(first, second) {
  const radians = (degrees) => (degrees * Math.PI) / 180;
  const latitudeDelta = radians(second.latitude - first.latitude);
  const longitudeDelta = radians(second.longitude - first.longitude);
  const latitude1 = radians(first.latitude);
  const latitude2 = radians(second.latitude);
  const haversine =
    Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(latitude1) *
      Math.cos(latitude2) *
      Math.sin(longitudeDelta / 2) ** 2;

  return 6371000 * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine));
}

const STOP_ARRIVAL_RADIUS_METERS = 50;

function bearingBetweenCoordinates(first, second) {
  const radians = (degrees) => (degrees * Math.PI) / 180;
  const latitude1 = radians(first.latitude);
  const latitude2 = radians(second.latitude);
  const longitudeDelta = radians(second.longitude - first.longitude);
  const y = Math.sin(longitudeDelta) * Math.cos(latitude2);
  const x =
    Math.cos(latitude1) * Math.sin(latitude2) -
    Math.sin(latitude1) * Math.cos(latitude2) * Math.cos(longitudeDelta);

  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

function getRemainingRoutePositions(route, location) {
  if (route.length < 2 || !location) return route;

  let closestIndex = 0;
  let closestDistance = Infinity;

  route.forEach(([latitude, longitude], index) => {
    const distance = distanceBetweenCoordinates(location, {
      latitude,
      longitude,
    });

    if (distance < closestDistance) {
      closestDistance = distance;
      closestIndex = index;
    }
  });

  return route.slice(closestIndex);
}

function getLocalDateString() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}


// ============================================================
// FLOW MENU
// ============================================================

function FlowMenu({ items, onSelect, activeItem }) {
  return (
    <div className="flow-menu">
      {items.map((item) => (
        <button
          key={item.id}
          className={`flow-menu-item ${activeItem === item.id ? "active" : ""}`}
          onClick={() => onSelect(item.id)}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}


// ============================================================
// LIVE MAP VIEW
// ============================================================

function LiveLocationView({ location, follow = true }) {
  const map = useMap();

  useEffect(() => {
    if (location && follow) {
      map.setView(
        [location.latitude, location.longitude],
        Math.max(map.getZoom(), 16),
        { animate: true }
      );
    }
  }, [location, follow, map]);

  return null;
}

function AnimatedBusMarker({
  location,
  busNumber,
  follow = false,
  navigationHeading = 0,
}) {
  const [animatedPosition, setAnimatedPosition] = useState([
    location.latitude,
    location.longitude,
  ]);
  const animatedPositionRef = useRef(animatedPosition);
  const animationFrameRef = useRef(null);

  useEffect(() => {
    if (animationFrameRef.current !== null) {
      cancelAnimationFrame(animationFrameRef.current);
    }

    const from = [
      animatedPositionRef.current[0],
      animatedPositionRef.current[1],
    ];
    const to = [location.latitude, location.longitude];
    const startedAt = performance.now();
    const duration = 900;

    const animate = (now) => {
      const progress = Math.min((now - startedAt) / duration, 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      const nextPosition = [
        from[0] + (to[0] - from[0]) * eased,
        from[1] + (to[1] - from[1]) * eased,
      ];
      animatedPositionRef.current = nextPosition;
      setAnimatedPosition(nextPosition);

      if (progress < 1) {
        animationFrameRef.current = requestAnimationFrame(animate);
      } else {
        animationFrameRef.current = null;
      }
    };

    animationFrameRef.current = requestAnimationFrame(animate);

    return () => {
      if (animationFrameRef.current !== null) {
        cancelAnimationFrame(animationFrameRef.current);
        animationFrameRef.current = null;
      }
    };
  }, [location.latitude, location.longitude]);

  const heading =
    location.heading != null && Number.isFinite(Number(location.heading))
      ? Number(location.heading)
      : Number.isFinite(navigationHeading)
        ? navigationHeading
        : 0;
  const navigationIcon = useMemo(
    () =>
      divIcon({
        className: "driver-navigation-marker",
        html: `<span class="driver-navigation-pulse"></span><span class="driver-navigation-arrow" style="transform: rotate(${heading}deg)"></span>`,
        iconSize: [42, 42],
        iconAnchor: [21, 21],
      }),
    [heading]
  );

  return (
    <Marker
      position={animatedPosition}
      icon={navigationIcon}
      title={`Driver location, heading ${Math.round(heading)} degrees`}
    >
      <Popup>
        <strong>🚌 {busNumber || "Assigned bus"}</strong>
        <br />Live driver location
        <br />Accuracy: ±{Math.round(location.accuracy)} m
        <br />
        Heading: {location.heading == null
          ? "Unavailable"
          : `${Math.round(location.heading)}°`}
      </Popup>
    </Marker>
  );
}

async function fetchOsrmRoadRoute(origin, stops) {
  const coordinates = [
    origin,
    ...(Array.isArray(stops) ? stops : []),
  ].filter((point) =>
    point &&
    Number.isFinite(Number(point.latitude)) &&
    Number.isFinite(Number(point.longitude))
  );

  if (coordinates.length < 2) {
    return { positions: [], legs: [] };
  }

  try {
    const route = await fetchOsrmRoute(coordinates, { steps: true });
    if (!route) {
      return { positions: [], legs: [] };
    }

    const positions = osrmRouteToLeafletPositions(route);
    const legs = (route?.legs || []).map((leg, index) => {
      const legCoordinates = (leg.steps || [])
        .flatMap((step) => step.geometry?.coordinates || [])
        .map(([longitude, latitude]) => [latitude, longitude]);
      const pathCoordinates = legCoordinates.length
        ? legCoordinates
        : [coordinates[index], coordinates[index + 1]].map((point) => [
            Number(point.latitude),
            Number(point.longitude),
          ]);
      const segmentLengths = [];
      let totalLength = 0;

      for (let pointIndex = 1; pointIndex < pathCoordinates.length; pointIndex += 1) {
        const [lat1, lon1] = pathCoordinates[pointIndex - 1];
        const [lat2, lon2] = pathCoordinates[pointIndex];
        const latitudeDelta = (lat2 - lat1) * 111320;
        const longitudeDelta =
          (lon2 - lon1) * 111320 * Math.cos((lat1 * Math.PI) / 180);
        const segmentLength = Math.hypot(latitudeDelta, longitudeDelta);
        segmentLengths.push(segmentLength);
        totalLength += segmentLength;
      }

      let midpoint = pathCoordinates[0];
      let distanceToMidpoint = totalLength / 2;
      for (let pointIndex = 0; pointIndex < segmentLengths.length; pointIndex += 1) {
        const segmentLength = segmentLengths[pointIndex];
        if (distanceToMidpoint <= segmentLength) {
          const start = pathCoordinates[pointIndex];
          const end = pathCoordinates[pointIndex + 1];
          const fraction = segmentLength ? distanceToMidpoint / segmentLength : 0;
          midpoint = [
            start[0] + (end[0] - start[0]) * fraction,
            start[1] + (end[1] - start[1]) * fraction,
          ];
          break;
        }
        distanceToMidpoint -= segmentLength;
      }

      return {
        from: index === 0 ? "Current location" : stops[index - 1]?.stop_name,
        to: stops[index]?.stop_name || `Stop ${index + 1}`,
        durationSeconds: Number(leg.duration),
        midpoint,
      };
    });

    return { positions, legs };
  } catch {
    return { positions: [], legs: [] };
  }
}



// ============================================================
// MAP POSITION PERSISTENCE
// ============================================================

function PersistentMapView({ storageKey }) {
  const map = useMap();

  useEffect(() => {
    const saveMapView = () => {
      const center = map.getCenter();

      localStorage.setItem(
        storageKey,
        JSON.stringify({
          latitude: center.lat,
          longitude: center.lng,
          zoom: map.getZoom(),
        })
      );
    };

    map.on("moveend", saveMapView);
    map.on("zoomend", saveMapView);

    return () => {
      map.off("moveend", saveMapView);
      map.off("zoomend", saveMapView);
    };
  }, [map, storageKey]);

  return null;
}

function FitMapToPoints({ points }) {
  const map = useMap();
  const hasFittedRef = useRef(false);

  useEffect(() => {
    if (hasFittedRef.current || points.length === 0) return;

    if (points.length === 1) {
      map.setView(points[0], 14, { animate: true });
    } else {
      map.fitBounds(points, {
        padding: [32, 32],
        maxZoom: 14,
        animate: true,
      });
    }

    hasFittedRef.current = true;
  }, [map, points]);

  return null;
}

function getSavedMapView(storageKey, fallbackCenter, fallbackZoom) {
  try {
    const saved = localStorage.getItem(storageKey);

    if (saved) {
      const parsed = JSON.parse(saved);

      if (
        Number.isFinite(parsed.latitude) &&
        Number.isFinite(parsed.longitude) &&
        Number.isFinite(parsed.zoom)
      ) {
        return {
          center: [parsed.latitude, parsed.longitude],
          zoom: parsed.zoom,
        };
      }
    }
  } catch (error) {
    console.error("Unable to restore saved map view:", error);
  }

  return {
    center: fallbackCenter,
    zoom: fallbackZoom,
  };
}


// ============================================================
// APP
// ============================================================

function App() {

  // ============================================================
  // BASIC APPLICATION STATE
  // ============================================================

  const [showSplash, setShowSplash] = useState(true);

  const [selectedRole, setSelectedRole] = useState(() => {
    const savedUser = localStorage.getItem("user");

    if (!savedUser) {
      return null;
    }

    try {
      const user = JSON.parse(savedUser);

      if (user.role === "PARENT") {
        return "PARENT_HOME";
      }

      if (user.role === "DRIVER") {
        return "DRIVER_HOME";
      }

      if (user.role === "ADMIN") {
        return "ADMIN_HOME";
      }

      return null;
    } catch {
      return null;
    }
  });

  const [selectedMenu, setSelectedMenu] = useState(null);

  const [travelStatus, setTravelStatus] =
    useState("COMING");

  const [travelStatusLoading, setTravelStatusLoading] =
    useState(false);

  // Parent-specific child selection. These IDs come from the
  // children linked to the currently logged-in parent account.
  const [parentChildren, setParentChildren] = useState([]);

  const [selectedParentChildId, setSelectedParentChildId] =
    useState(null);

  const [parentChildrenLoading, setParentChildrenLoading] =
    useState(false);

  const selectedParentChild =
    parentChildren.find(
      (child) => String(child.id) === String(selectedParentChildId)
    ) || parentChildren[0] || null;


  // ============================================================
  // PARENT CALENDAR STATE
  // ============================================================

  const [attendanceHistory, setAttendanceHistory] =
    useState([]);

  const [attendanceHistoryLoading, setAttendanceHistoryLoading] =
    useState(false);

  const [calendarMonth, setCalendarMonth] =
    useState(new Date());


  // ============================================================
  // LOGIN STATE
  // ============================================================

  const [username, setUsername] = useState("");

  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);


  // ============================================================
  // NOTIFICATION STATE
  // ============================================================

  const [notifications, setNotifications] = useState([]);

  const [unreadNotificationCount, setUnreadNotificationCount] =
    useState(0);

  const [notificationsLoading, setNotificationsLoading] =
    useState(false);


  // ============================================================
  // CAMERA STATE
  // ============================================================

  const videoRef = useRef(null);

  const streamRef = useRef(null);

  const [cameraActive, setCameraActive] = useState(false);


  // ============================================================
  // FACE DETECTION STATE
  // ============================================================

  const [detectedFaces, setDetectedFaces] = useState([]);

  const [detecting, setDetecting] = useState(false);


  // ============================================================
  // FACE RECOGNITION STATE
  // ============================================================

  const [recognizedFaces, setRecognizedFaces] = useState([]);


  // ============================================================
  // ATTENDANCE STATE
  // ============================================================

  const [attendanceMessage, setAttendanceMessage] =
    useState("");

  const attendanceMarkedRef = useRef({});
  const recognitionInFlightRef = useRef(false);


  // ============================================================
  // FACE REGISTRATION STATE
  // ============================================================

  const [registrationStatus, setRegistrationStatus] =
    useState("");

  const [registering, setRegistering] =
    useState(false);


  // ============================================================
  // STUDENT MANAGEMENT STATE
  // ============================================================

  const [students, setStudents] =
    useState([]);

  const [studentSearch, setStudentSearch] =
    useState("");

  const [studentFaceFilter, setStudentFaceFilter] =
    useState("ALL");

  // ============================================================
  // ROUTE STATE
  // ============================================================

  const [routes, setRoutes] =
    useState([]);

  const [adminBuses, setAdminBuses] = useState([]);
  const [adminStops, setAdminStops] = useState([]);
  const [adminLegendOpen, setAdminLegendOpen] = useState(false);
  const [adminRoadRoutes, setAdminRoadRoutes] = useState({});
  const [adminRouteFailures, setAdminRouteFailures] = useState(0);

  const adminMapData = useMemo(() => {
    const stopsByRoute = new Map();
    const routeNamesById = new Map(
      routes.map((route) => [String(route.id), route.route_name])
    );
    const stopPointsByLocation = new Map();

    adminStops.forEach((stop) => {
      const latitude = Number(stop.latitude);
      const longitude = Number(stop.longitude);
      if (
        stop.latitude == null ||
        stop.longitude == null ||
        !Number.isFinite(latitude) ||
        !Number.isFinite(longitude) ||
        latitude < -90 ||
        latitude > 90 ||
        longitude < -180 ||
        longitude > 180
      ) {
        return;
      }

      const routeId = String(stop.route_id);
      const routeStops = stopsByRoute.get(routeId) || [];
      routeStops.push({ ...stop, latitude, longitude });
      stopsByRoute.set(routeId, routeStops);

      const locationKey = `${latitude.toFixed(5)},${longitude.toFixed(5)}`;
      const stopPoint = stopPointsByLocation.get(locationKey) || {
        latitude,
        longitude,
        name: stop.stop_name || "Stop",
        routeNames: [],
      };
      const routeName =
        routeNamesById.get(routeId) || stop.route_name || "Route";
      if (!stopPoint.routeNames.includes(routeName)) {
        stopPoint.routeNames.push(routeName);
      }
      stopPointsByLocation.set(locationKey, stopPoint);
    });

    const routeLayers = routes.map((route, index) => {
      const stops = (stopsByRoute.get(String(route.id)) || [])
        .slice()
        .sort(
          (first, second) =>
            Number(first.stop_order || 0) - Number(second.stop_order || 0)
        );

      return {
        id: route.id,
        name: route.route_name || route.route_code || `Route ${index + 1}`,
        color:
          ADMIN_MAP_ROUTE_COLORS[index % ADMIN_MAP_ROUTE_COLORS.length],
        active: !(
          route.is_active === false ||
          route.is_active === 0 ||
          route.is_active === "0"
        ),
        stopCount: stops.length,
        points: adminRoadRoutes[String(route.id)] || [],
      };
    });
    const routeColorsById = new Map(
      routeLayers.map((route) => [String(route.id), route.color])
    );
    const buses = adminBuses.map((bus) => {
      const routeColor = routeColorsById.get(String(bus.route_id)) || "#2563eb";
      return {
        ...bus,
        routeColor,
        icon: divIcon({
          className: "admin-live-bus-marker",
          html: `<span style="--bus-route-color:${routeColor}" aria-hidden="true">🚌</span>`,
          iconSize: [36, 36],
          iconAnchor: [18, 18],
          popupAnchor: [0, -18],
        }),
      };
    });

    const stopPoints = Array.from(stopPointsByLocation.values());
    const liveBuses = buses.flatMap((bus) => {
      const latitude = Number(bus.latitude);
      const longitude = Number(bus.longitude);
      if (
        bus.latitude == null ||
        bus.longitude == null ||
        !Number.isFinite(latitude) ||
        !Number.isFinite(longitude) ||
        latitude < -90 ||
        latitude > 90 ||
        longitude < -180 ||
        longitude > 180
      ) {
        return [];
      }

      return [{ ...bus, latitude, longitude }];
    });
    const pointKeys = new Set();
    const boundsPoints = [
      ...routeLayers.flatMap((route) => route.points),
      ...stopPoints.map((stop) => [stop.latitude, stop.longitude]),
      ...liveBuses.map((bus) => [bus.latitude, bus.longitude]),
    ].filter(([latitude, longitude]) => {
      const key = `${latitude.toFixed(5)},${longitude.toFixed(5)}`;
      if (pointKeys.has(key)) return false;
      pointKeys.add(key);
      return true;
    });

    return {
      routeLayers,
      buses,
      stopPoints,
      liveBuses,
      boundsPoints,
      mappedRouteCount: routeLayers.filter((route) => route.points.length > 1).length,
    };
  }, [adminBuses, adminRoadRoutes, adminStops, routes]);

  const [adminOverview, setAdminOverview] = useState({
    students: 0,
    buses: 0,
    drivers: 0,
    parents: 0,
    routes: 0,
    stops: 0,
    active_trips: 0,
  });

  const [routesLoading, setRoutesLoading] =
    useState(false);

  const [studentsLoading, setStudentsLoading] =
    useState(false);

  const [studentFormOpen, setStudentFormOpen] =
    useState(false);

  const [editingStudent, setEditingStudent] =
    useState(null);

  const [studentCreating, setStudentCreating] =
    useState(false);

  const [showStudentParentPassword, setShowStudentParentPassword] =
    useState(false);

  const [studentCreateMessage, setStudentCreateMessage] =
    useState("");

  const [createdParentCredentials, setCreatedParentCredentials] =
    useState(null);

  const [studentForm, setStudentForm] =
    useState({
      name: "",
      class_name: "",
      father_name: "",
      mother_name: "",
      phone: "",
      email: "",
      parent_username: "",
      parent_password: "",
    });

  const [selectedStudentId, setSelectedStudentId] =
    useState(null);

  const [selectedStudentName, setSelectedStudentName] =
    useState("");

  const [faceRegistrationOpen, setFaceRegistrationOpen] =
    useState(false);


  // ============================================================
  // TRIP STATE
  // ============================================================

  const [tripId, setTripId] = useState(null);

  const [driverTripType, setDriverTripType] = useState("PICKUP");
  const [driverAssignment, setDriverAssignment] = useState(null);
  const driverAssignmentRef = useRef(driverAssignment);
  const [driverAssignmentLoading, setDriverAssignmentLoading] = useState(false);
  const [tripStarting, setTripStarting] = useState(false);
  const [driverOverviewOpen, setDriverOverviewOpen] = useState(false);
  const [driverDashboardPosition, setDriverDashboardPosition] = useState(null);
  const driverDashboardDragRef = useRef(null);

  const [tripStatus, setTripStatus] =
    useState("NOT_STARTED");


  // ============================================================
  // GPS STATE
  // ============================================================

  const [driverLocation, setDriverLocation] =
    useState(null);

  const [gpsStatus, setGpsStatus] =
    useState("GPS not started");
  const [stopArrivalNotice, setStopArrivalNotice] = useState(null);
  const arrivalStopIdsRef = useRef(new Set());
  const departureStopIdsRef = useRef(new Set());
  const arrivalToastTimeoutRef = useRef(null);
  const previousDriverPositionRef = useRef(null);
  const movementHeadingRef = useRef(null);

  const gpsIntervalRef =
    useRef(null);

  // Stores the browser watchPosition() ID.
  const lastGpsUploadRef =
    useRef(0);

  /*
   * IMPORTANT:
   *
   * React state updates asynchronously.
   *
   * We therefore keep the active trip ID in a ref as well.
   *
   * This allows GPS to immediately use the exact trip ID
   * returned by the backend after Start Trip.
   */
  const activeTripIdRef =
    useRef(null);

  useEffect(() => {
    driverAssignmentRef.current = driverAssignment;
  }, [driverAssignment]);

  useEffect(
    () => () => {
      if (arrivalToastTimeoutRef.current) {
        clearTimeout(arrivalToastTimeoutRef.current);
      }
    },
    []
  );


  // ============================================================
  // LIVE BUS LOCATION STATE
  // ============================================================

  const [busLocation, setBusLocation] =
    useState(null);

  const [busLocationStatus, setBusLocationStatus] =
    useState("Waiting for live bus location");
  const [busEta, setBusEta] =
    useState(null);
  const [roadRoutePositions, setRoadRoutePositions] =
    useState([]);
  const [roadRouteLegs, setRoadRouteLegs] =
    useState([]);
  const [navigationFollow, setNavigationFollow] =
    useState(true);


  // ============================================================
  // DRIVER TRAVEL STATUS STATE
  // ============================================================

  const [todayTravelStudents, setTodayTravelStudents] =
    useState([]);

  const [travelStudentsLoading, setTravelStudentsLoading] =
    useState(false);


  // ============================================================
  // CURRENT FLOW MENU
  // ============================================================

  const currentMenu =
    selectedRole === "PARENT_HOME"
      ? parentMenu
      : selectedRole === "ADMIN_HOME"
        ? adminMenu
        : selectedRole === "DRIVER_HOME"
          ? driverMenu
          : [];


  // ============================================================
  // CENTRAL API REQUEST HANDLER
  // Automatically logs out when the JWT has expired.
  // ============================================================

  const apiFetch = async (url, options = {}) => {
    const apiUrl = url.startsWith("http")
      ? url.replace(
          /^https?:\/\/[^/]+/,
         API_BASE_URL
        )
      : `${API_BASE_URL}${url.startsWith("/") ? "" : "/"}${url}`;

    const response = await fetch(apiUrl, options);

    if (response.status === 401) {
     try {
        const errorData = await response.clone().json();
        const message = String(errorData.message || "").toLowerCase();

       const isExpired =
          message.includes("expired") ||
          message.includes("token") ||
          message.includes("unauthorized");

       if (isExpired) {
         handleSessionExpired();
       }
     } catch (error) {
        console.error("Unable to read authentication error:", error);
        handleSessionExpired();
     }
    }

    return response;
  };
  // ============================================================
  // SPLASH SCREEN TIMER
  // ============================================================

  useEffect(() => {

    const timer = setTimeout(() => {

      setShowSplash(false);

    }, 2000);


    return () => {

      clearTimeout(timer);

    };

  }, []);


  // ============================================================
  // AUTOMATIC JWT EXPIRY CHECK
  // ============================================================

  useEffect(() => {

    const checkTokenExpiry = () => {

      const token =
        localStorage.getItem("token");

      if (!token) {
        return;
      }

      try {

        const parts = token.split(".");

        if (parts.length !== 3) {

          handleSessionExpired();
          return;

        }

        const payload =
          JSON.parse(
            atob(
              parts[1]
                .replace(/-/g, "+")
                .replace(/_/g, "/")
            )
          );

        const expiryTime =
          Number(payload.exp) * 1000;

        if (
          !Number.isFinite(expiryTime) ||
          Date.now() >= expiryTime
        ) {

          handleSessionExpired();

        }

      } catch (error) {

        console.error(
          "Invalid authentication token:",
          error
        );

        handleSessionExpired();

      }

    };

    // Check immediately when the application loads.
    checkTokenExpiry();

    // Also check periodically while the application is open.
    const interval =
      setInterval(
        checkTokenExpiry,
        30000
      );

    return () => {

      clearInterval(interval);

    };

  }, [selectedRole]);


  // ============================================================
  // CAMERA + GPS CLEANUP
  // ============================================================

  useEffect(() => {

    return () => {

      if (streamRef.current) {

        streamRef.current
          .getTracks()
          .forEach((track) => track.stop());

      }


      if (gpsIntervalRef.current !== null) {

        navigator.geolocation?.clearWatch(
          gpsIntervalRef.current
        );

        gpsIntervalRef.current = null;

      }

    };

  }, []);


  // ============================================================
  // LOAD PARENT NOTIFICATIONS
  // ============================================================

  const loadParentNotifications = async () => {

    const token =
      localStorage.getItem("token");

    if (!token) {
      return;
    }

    setNotificationsLoading(true);

    try {

      const response =
        await apiFetch(
          "http://127.0.0.1:5000/api/notifications",
          {
            method: "GET",

            headers: {
              Authorization:
                `Bearer ${token}`,
            },
          }
        );


      const data =
        await response.json();


      if (!response.ok) {

        console.error(
          data.message ||
          "Unable to load notifications"
        );

        return;

      }


      setNotifications(
        data.notifications || []
      );


      setUnreadNotificationCount(
        data.unread_count || 0
      );

    } catch (error) {

      console.error(
        "Notification loading error:",
        error
      );

    } finally {

      setNotificationsLoading(false);

    }

  };


  // ============================================================
  // LOAD THE CHILDREN LINKED TO THE LOGGED-IN PARENT
  // ============================================================

  const loadParentChildren = async () => {

    const token = localStorage.getItem("token");

    if (!token) {
      return;
    }

    setParentChildrenLoading(true);

    try {

      const response = await apiFetch(
        "http://127.0.0.1:5000/api/parents/children",
        {
          method: "GET",
          headers: {
            Authorization: `Bearer ${token}`,
          },
        }
      );

      const data = await response.json();

      if (!response.ok) {
        console.error(
          data.message || "Unable to load children for this parent"
        );
        setParentChildren([]);
        setSelectedParentChildId(null);
        return;
      }

      const children = Array.isArray(data.children)
        ? data.children
        : [];

      setParentChildren(children);
      setSelectedParentChildId((currentId) => {
        const currentStillLinked = children.some(
          (child) => String(child.id) === String(currentId)
        );

        return currentStillLinked
          ? currentId
          : (children[0]?.id ?? null);
      });

    } catch (error) {

      console.error("Parent children loading error:", error);
      setParentChildren([]);
      setSelectedParentChildId(null);

    } finally {

      setParentChildrenLoading(false);

    }

  };


  // ============================================================
  // LOAD ATTENDANCE WHEN PARENT OR SELECTED CHILD CHANGES
  // ============================================================

  useEffect(() => {

    if (selectedRole !== "PARENT_HOME") {
      return;
    }

    if (!selectedParentChild?.id) {
      setAttendanceHistory([]);
      return;
    }

    loadAttendanceHistory(selectedParentChild.id);

  }, [selectedRole, selectedParentChild?.id]);


  // ============================================================
  // LOAD PARENT DATA WHEN PARENT LOGS IN
  // ============================================================

  useEffect(() => {

    if (selectedRole !== "PARENT_HOME") {
      return;
    }

    loadParentChildren();
    loadParentNotifications();

  }, [selectedRole]);


  // Poll notifications while a Parent is signed in so pickup/drop events appear automatically.
  useEffect(() => {
    if (selectedRole !== "PARENT_HOME") return;
    const interval = setInterval(() => loadParentNotifications(), 12000);
    return () => clearInterval(interval);
  }, [selectedRole]);


  // ============================================================
  // REFRESH ATTENDANCE WHEN CALENDAR IS OPENED
  // ============================================================

  useEffect(() => {

    if (
      selectedRole !== "PARENT_HOME" ||
      selectedMenu !== "calendar" ||
      !selectedParentChild?.id
    ) {
      return;
    }

    loadAttendanceHistory(selectedParentChild.id);

  }, [selectedRole, selectedMenu, selectedParentChild?.id]);


  // ============================================================
  // LOAD STUDENT ATTENDANCE HISTORY
  // ============================================================

  const loadAttendanceHistory = async (
    studentId = selectedParentChild?.id
  ) => {

    const token =
      localStorage.getItem("token");

    if (!studentId) {
      setAttendanceHistory([]);
      return;
    }

    if (!token) {
      return;
    }

    setAttendanceHistoryLoading(true);

    try {

      const response =
        await apiFetch(
          `http://127.0.0.1:5000/api/attendance/student/${studentId}`,
          {
            method: "GET",
            headers: {
              Authorization:
                `Bearer ${token}`,
            },
          }
        );

      const data =
        await response.json();

      if (!response.ok) {

        console.error(
          data.message ||
          "Unable to load attendance history"
        );

        return;
      }

      setAttendanceHistory(
        data.attendance || []
      );

    } catch (error) {

      console.error(
        "Attendance history loading error:",
        error
      );

    } finally {

      setAttendanceHistoryLoading(false);

    }

  };


  // ============================================================
  // CALENDAR HELPERS
  // ============================================================

  const getAttendanceDateSet = () => {

    const dates = new Set();

    attendanceHistory.forEach((record) => {

      const status =
        String(record.status || "")
          .trim()
          .toUpperCase();

      if (status !== "PRESENT") {
        return;
      }

      // attendance_date is the authoritative calendar date.
      // recognized_at is only a fallback for older records.
      const rawDate =
        record.attendance_date ||
        (
          record.recognized_at
            ? String(record.recognized_at).substring(0, 10)
            : ""
        );

      const date =
        String(rawDate)
          .trim()
          .substring(0, 10);

      if (/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        dates.add(date);
      }

    });

    return dates;

  };


  const getCalendarDays = () => {

    const year =
      calendarMonth.getFullYear();

    const month =
      calendarMonth.getMonth();

    const firstDay =
      new Date(year, month, 1).getDay();

    const daysInMonth =
      new Date(year, month + 1, 0).getDate();

    const days = [];

    for (let index = 0; index < firstDay; index++) {
      days.push(null);
    }

    for (let day = 1; day <= daysInMonth; day++) {
      days.push(day);
    }

    return days;

  };


  const formatCalendarDate = (year, month, day) => {

    return [
      year,
      String(month + 1).padStart(2, "0"),
      String(day).padStart(2, "0"),
    ].join("-");

  };


  const goToPreviousMonth = () => {

    setCalendarMonth(
      (previous) =>
        new Date(
          previous.getFullYear(),
          previous.getMonth() - 1,
          1
        )
    );

  };


  const goToNextMonth = () => {

    setCalendarMonth(
      (previous) =>
        new Date(
          previous.getFullYear(),
          previous.getMonth() + 1,
          1
        )
    );

  };


  const goToCurrentMonth = () => {

    setCalendarMonth(
      new Date()
    );

  };


  // ============================================================
  // LOAD LIVE BUS LOCATION
  // ============================================================

  const loadLiveBusLocation = async (busId = selectedParentChild?.bus_id) => {
    const token = localStorage.getItem("token");

    if (!token) {
      setBusLocation(null);
      setBusLocationStatus("Please login to view live bus location.");
      return;
    }

    if (!busId) {
      setBusLocation(null);
      setBusLocationStatus("No bus is assigned to this child yet. Please contact Admin.");
      return;
    }

    try {
      const [locationResponse, etaResponse] = await Promise.all([
        apiFetch(`${API_BASE_URL}/api/locations/bus/${busId}/latest`, {
          method: "GET",
          headers: { Authorization: `Bearer ${token}` },
        }),
        apiFetch(`${API_BASE_URL}/api/locations/bus/${busId}/eta`, {
          method: "GET",
          headers: { Authorization: `Bearer ${token}` },
        }),
      ]);
      const data = await locationResponse.json();
      const etaData = await etaResponse.json().catch(() => ({}));

      if (!locationResponse.ok) {
        setBusLocation(null);
        setBusLocationStatus(data.message || "Unable to load live bus location.");
        return;
      }

      if (data.location) {
        setBusLocation(data.location);
        setBusEta(etaResponse.ok ? etaData : null);
        setBusLocationStatus(
          etaData.status === "STOPPED"
            ? "STOPPED • Bus location updating"
            : "LIVE • Bus location updating"
        );
      } else {
        setBusLocation(null);
        setBusEta(null);
        setBusLocationStatus("Bus is not currently on an active trip.");
      }
    } catch (error) {
      console.error("Live bus location error:", error);
      setBusLocationStatus("Unable to connect to live location service.");
    }
  };


  // Only poll the bus assigned to the selected Parent child.
  useEffect(() => {
    if (selectedRole !== "PARENT_HOME") {
      setBusLocation(null);
      setBusLocationStatus("Waiting for live bus location");
      return;
    }

    const busId = selectedParentChild?.bus_id;
    if (!busId) {
      setBusLocation(null);
      setBusLocationStatus("No bus is assigned to this child yet. Please contact Admin.");
      return;
    }

    loadLiveBusLocation(busId);
    const interval = setInterval(() => loadLiveBusLocation(busId), 5000);
    return () => clearInterval(interval);
  }, [selectedRole, selectedParentChild?.bus_id]);

  useEffect(() => {
    let cancelled = false;
    const liveLocation =
      selectedRole === "DRIVER_HOME"
        ? driverLocation
        : busLocation;

    if (!liveLocation || !busEta?.stops?.length) {
      setRoadRoutePositions([]);
      setRoadRouteLegs([]);
      return;
    }

    const upcomingStops = busEta.stops.filter(
      (stop, index) =>
        stop.status !== "ARRIVED" || index === busEta.stops.length - 1
    );
    const stopsAfterNext = (() => {
      const nextIndex = upcomingStops.findIndex(
        (stop) => stop.is_next
      );
      return nextIndex >= 0
        ? upcomingStops.slice(nextIndex)
        : upcomingStops;
    })();

    fetchOsrmRoadRoute(
      {
        latitude: liveLocation.latitude,
        longitude: liveLocation.longitude,
      },
      stopsAfterNext.map((stop) => ({
        stop_name: stop.stop_name,
        latitude: stop.latitude,
        longitude: stop.longitude,
      }))
    ).then((route) => {
      if (!cancelled) {
        setRoadRoutePositions(route.positions);
        setRoadRouteLegs(route.legs);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [
    selectedRole,
    busLocation?.latitude,
    busLocation?.longitude,
    driverLocation?.latitude,
    driverLocation?.longitude,
    busEta,
  ]);


  // ============================================================
  // START CAMERA
  // ============================================================

  const startCamera = async () => {

    try {

      if (
        !navigator.mediaDevices ||
        !navigator.mediaDevices.getUserMedia
      ) {

        alert(
          "Your browser does not support camera access."
        );

        return;

      }


      const stream =
        await navigator.mediaDevices.getUserMedia({

          video: true,

          audio: false,

        });


      streamRef.current = stream;


      if (videoRef.current) {

        videoRef.current.srcObject =
          stream;

      }


      setCameraActive(true);

      setAttendanceMessage("");

      setRegistrationStatus("");

    } catch (error) {

      console.error(
        "Camera error:",
        error
      );


      alert(
        "Unable to access the laptop camera. " +
        "Please allow camera permission."
      );

    }

  };


  // ============================================================
  // STOP CAMERA
  // ============================================================

  const stopCamera = () => {

    if (streamRef.current) {

      streamRef.current
        .getTracks()
        .forEach((track) => track.stop());

      streamRef.current = null;

    }


    if (videoRef.current) {

      videoRef.current.srcObject = null;

    }


    setCameraActive(false);

    setDetectedFaces([]);

    setRecognizedFaces([]);

    setDetecting(false);

  };


  // ============================================================
  // CAPTURE CAMERA IMAGE
  // ============================================================

  const captureCameraImage = () => {

    if (!videoRef.current) {

      return null;

    }


    const video =
      videoRef.current;


    if (
      video.videoWidth === 0 ||
      video.videoHeight === 0
    ) {

      return null;

    }


    const canvas =
      document.createElement("canvas");


    canvas.width =
      video.videoWidth;

    canvas.height =
      video.videoHeight;


    const context =
      canvas.getContext("2d");


    context.drawImage(
      video,
      0,
      0,
      canvas.width,
      canvas.height
    );


    return canvas.toDataURL(
      "image/jpeg",
      0.9
    );

  };


  // ============================================================
  // FACE DETECTION
  // ============================================================

  const detectFace = async () => {

    if (!videoRef.current) {

      return;

    }


    if (!cameraActive) {

      return;

    }


    const image =
      captureCameraImage();


    if (!image) {

      return;

    }

    try {

      const token =
        localStorage.getItem("token");


      if (!token) {

        return;

      }


      const response =
        await apiFetch(
          "http://127.0.0.1:5000/api/face/detect",
          {

            method: "POST",

            headers: {

              "Content-Type":
                "application/json",

              Authorization:
                `Bearer ${token}`,

            },

            body: JSON.stringify({

              image: image,

            }),

          }
        );


      const data =
        await response.json();


      if (!response.ok) {

        console.error(
          data.message ||
          "Face detection failed"
        );

        return;

      }


      setDetectedFaces(
        data.faces || []
      );

    } catch (error) {

      console.error(
        "Detection error:",
        error
      );

    }

  };


  // ============================================================
  // MARK ATTENDANCE
  // ============================================================

  const markStudentAttendance = async (
    studentId,
    confidence
  ) => {

    const token =
      localStorage.getItem("token");


    if (!token) {

      return false;

    }


    /*
     * Use the ref first because it contains the
     * latest trip ID immediately after Start Trip.
     */
    const activeTripId =
      activeTripIdRef.current || tripId;


    if (!activeTripId) {

      setAttendanceMessage(
        "Start a trip before marking attendance."
      );

      return false;

    }


    try {

      const response =
        await apiFetch(
          "http://127.0.0.1:5000/api/attendance/mark",
          {

            method: "POST",

            headers: {

              "Content-Type":
                "application/json",

              Authorization:
                `Bearer ${token}`,

            },

            body: JSON.stringify({

              student_id:
                studentId,

              trip_id:
                activeTripId,

              confidence:
                confidence,

              latitude: driverLocation?.latitude ?? null,
              longitude: driverLocation?.longitude ?? null,

            }),

          }
        );


      const data =
        await response.json();


      if (!response.ok) {

        setAttendanceMessage(
          data.message ||
          "Unable to mark attendance."
        );

        return false;

      }


      setAttendanceMessage(
        data.message ||
        "Attendance marked successfully."
      );


      return true;

    } catch (error) {

      console.error(
        "Attendance error:",
        error
      );


      setAttendanceMessage(
        "Unable to connect to attendance API."
      );


      return false;

    }

  };


  // ============================================================
  // FACE RECOGNITION
  // ============================================================

  const recognizeFace = async () => {

    if (recognitionInFlightRef.current) return;

    if (!videoRef.current) {

      return;

    }


    if (!cameraActive) {

      return;

    }


    const image =
      captureCameraImage();


    if (!image) {

      return;

    }

    recognitionInFlightRef.current = true;

    try {

      const token =
        localStorage.getItem("token");


      if (!token) {

        return;

      }


      const response =
        await apiFetch(
          "http://127.0.0.1:5000/api/face/recognize",
          {

            method: "POST",

            headers: {

              "Content-Type":
                "application/json",

              Authorization:
                `Bearer ${token}`,

            },

            body: JSON.stringify({

              image: image,

            }),

          }
        );


      const data =
        await response.json();


      if (!response.ok) {

        console.error(
          data.message ||
          "Face recognition failed"
        );

        return;

      }


      const faces =
        data.faces || [];

      // Recognition response already includes each face bounding box.
      // Reuse it instead of running a second, separate detection inference.
      setDetectedFaces(faces);
      setRecognizedFaces(faces);


      const recognizedStudent =
        faces.find(
          (face) =>
            face.recognized === true
        );


      if (!recognizedStudent) {

        return;

      }


      const studentId =
        recognizedStudent.student_id;


      if (attendanceMarkedRef.current[studentId]) {

        return;

      }


      const success =
        await markStudentAttendance(
          studentId,
          recognizedStudent.similarity
        );


      if (success) {

        attendanceMarkedRef.current[studentId] = true;

      }

    } catch (error) {

      console.error(
        "Recognition error:",
        error
      );

    } finally {
      recognitionInFlightRef.current = false;
    }

  };


  // ============================================================
  // RUN DETECTION + RECOGNITION
  // ============================================================

  useEffect(() => {

    if (!cameraActive) {

      return;

    }


    setDetecting(true);


    const interval =
      setInterval(() => {
        if (selectedRole === "DRIVER_HOME") {
          // One recognition request returns both the face box and identity.
          recognizeFace();
        } else {
          // Admin face registration needs detection boxes only.
          detectFace();
        }
      }, 1200);


    return () => {

      clearInterval(interval);

      setDetecting(false);

    };

  }, [cameraActive]);


  // ============================================================
  // FACE REGISTRATION
  // ============================================================

  const registerStudentFace = async () => {

    if (!selectedStudentId) {

      alert(
        "Please select a student before registering a face."
      );

      return;

    }

    if (!cameraActive) {

      alert(
        "Please start the camera first."
      );

      return;

    }


    if (
      detectedFaces.length !== 1
    ) {

      alert(
        "Please make sure exactly one face is visible."
      );

      return;

    }


    const image =
      captureCameraImage();


    if (!image) {

      alert(
        "Unable to capture camera image."
      );

      return;

    }


    const token =
      localStorage.getItem("token");


    if (!token) {

      alert(
        "Please login as Admin."
      );

      return;

    }


    setRegistering(true);

    setRegistrationStatus(
      "Registering face..."
    );


    try {

      const response =
        await apiFetch(
          `http://127.0.0.1:5000/api/face-registration/${selectedStudentId}`,
          {

            method: "POST",

            headers: {

              "Content-Type":
                "application/json",

              Authorization:
                `Bearer ${token}`,

            },

            body: JSON.stringify({

              image: image,

            }),

          }
        );


      const data =
        await response.json();


      if (!response.ok) {

        setRegistrationStatus(
          data.message ||
          "Face registration failed."
        );

        return;

      }



      setRegistrationStatus(
        `✓ Face registered successfully for ${data.student.name}`
      );


    } catch (error) {

      console.error(
        "Registration error:",
        error
      );


      setRegistrationStatus(
        "Unable to connect to the backend."
      );

    } finally {

      setRegistering(false);

    }

  };


  // ============================================================
  // STUDENT MANAGEMENT
  // ============================================================

  const loadStudents = async () => {

    const token =
      localStorage.getItem("token");

    if (!token) {
      return;
    }

    setStudentsLoading(true);

    try {

      const response =
        await apiFetch(
          `${API_BASE_URL}/api/students?include_inactive=1`,
          {
            method: "GET",
            headers: {
              Authorization:
                `Bearer ${token}`,
            },
          }
        );

      const data =
        await response.json();

      if (!response.ok) {

        setStudentCreateMessage(
          data.message ||
          "Unable to load students."
        );

        return;
      }

      setStudents(
        data.students || []
      );

    } catch (error) {

      console.error(
        "Student loading error:",
        error
      );

      setStudentCreateMessage(
        "Unable to connect to the student service."
      );

    } finally {

      setStudentsLoading(false);

    }

  };


  // ============================================================
  // LOAD ROUTES
  // ============================================================

  const loadRoutes = async () => {

    const token =
      localStorage.getItem("token");

    if (!token) {
      return;
    }

    setRoutesLoading(true);

    try {

      const response =
        await apiFetch(
          `${API_BASE_URL}/api/admin/routes?include_inactive=1`,
          {
            method: "GET",

            headers: {
              Authorization:
                `Bearer ${token}`,
            },
          }
        );

      const data =
        await response.json();

      if (!response.ok) {

        console.error(
          data.message ||
          "Unable to load routes."
        );

        return;
      }

      setRoutes(
        data.routes || []
      );

    } catch (error) {

      console.error(
        "Route loading error:",
        error
      );

    } finally {

      setRoutesLoading(false);

    }

  };


  const loadAdminBuses = async () => {
    const token = localStorage.getItem("token");
    if (!token) return;
    try {
      const response = await apiFetch(`${API_BASE_URL}/api/admin/buses`, {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || "Unable to load buses.");
      setAdminBuses(data.buses || []);
    } catch (error) {
      console.error("Admin buses loading error:", error);
      setStudentCreateMessage(error.message || "Unable to load buses.");
    }
  };

  const loadAdminStops = async () => {
    const token = localStorage.getItem("token");
    if (!token) return;

    try {
      const response = await apiFetch(`${API_BASE_URL}/api/stops`, {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.message || "Unable to load stops.");
      }
      setAdminStops(data.stops || []);
    } catch (error) {
      console.error("Admin map stops loading error:", error);
    }
  };


  const assignStudentBus = async (studentId, rawBusId) => {
    const token = localStorage.getItem("token");
    if (!token) return;
    try {
      const response = await apiFetch(`${API_BASE_URL}/api/students/${studentId}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ bus_id: rawBusId ? Number(rawBusId) : null }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || "Unable to assign bus.");
      setStudentCreateMessage(data.message || "Student bus assignment updated.");
      await loadStudents();
    } catch (error) {
      console.error("Student bus assignment error:", error);
      setStudentCreateMessage(error.message || "Unable to assign bus.");
      await loadStudents();
    }
  };


  const resetStudentForm = () => {

    setEditingStudent(null);

    setStudentForm({
      name: "",
      class_name: "",
      father_name: "",
      mother_name: "",
      phone: "",
      email: "",
      parent_username: "",
      parent_password: "",
    });

    setShowStudentParentPassword(false);
    setStudentCreateMessage("");

    setCreatedParentCredentials(null);

  };


  const createStudent = async (event) => {

    event.preventDefault();

    const token =
      localStorage.getItem("token");

    if (!token) {

      alert(
        "Please login as Admin."
      );

      return;

    }

    if (editingStudent) {
      if (!studentForm.name.trim() || !studentForm.class_name.trim()) {
        setStudentCreateMessage("Student name and class are required.");
        return;
      }

      setStudentCreating(true);
      setStudentCreateMessage("Updating student...");
      try {
        const response = await apiFetch(
          `${API_BASE_URL}/api/students/${editingStudent.id}`,
          {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              name: studentForm.name.trim(),
              class_name: studentForm.class_name.trim(),
            }),
          }
        );
        const data = await response.json();
        if (!response.ok) {
          setStudentCreateMessage(
            data.message || data.error || "Unable to update student."
          );
          return;
        }

        setStudentFormOpen(false);
        resetStudentForm();
        await loadStudents();
        setStudentCreateMessage(data.message || "Student updated successfully.");
      } catch (error) {
        console.error("Update student error:", error);
        setStudentCreateMessage("Unable to connect to the student service.");
      } finally {
        setStudentCreating(false);
      }
      return;
    }

    if (!studentForm.name.trim()) {

      setStudentCreateMessage(
        "Student name is required."
      );

      return;

    }

    if (!studentForm.class_name.trim()) {

      setStudentCreateMessage(
        "Class is required."
      );

      return;

    }

    if (
      !studentForm.father_name.trim() &&
      !studentForm.mother_name.trim() &&
      !studentForm.parent_username.trim()
    ) {

      setStudentCreateMessage(
        "At least one parent name is required, unless an existing Parent ID is used."
      );

      return;

    }

    if (!studentForm.parent_password.trim()) {

      setStudentCreateMessage(
        "Parent password is required."
      );

      return;

    }

    if (studentForm.parent_password.trim().length < 6) {

      setStudentCreateMessage(
        "Parent password must be at least 6 characters."
      );

      return;

    }

    setStudentCreating(true);

    setStudentCreateMessage(
      "Creating student and family account..."
    );

    setCreatedParentCredentials(null);

    try {

      const response =
        await apiFetch(
          `${API_BASE_URL}/api/students`,
          {
            method: "POST",

            headers: {
              "Content-Type":
                "application/json",

              Authorization:
                `Bearer ${token}`,
            },

            body: JSON.stringify(
              studentForm
            ),
          }
        );

      const data =
        await response.json();

      if (!response.ok) {

        setStudentCreateMessage(
          data.message ||
          data.error ||
          "Unable to create student."
        );

        return;

      }

      const newStudentId =
        data.student?.id ||
        data.next_step?.student_id;

      setStudentCreateMessage(
        "Student created successfully. Face registration is ready."
      );

      setCreatedParentCredentials(
        data.parent || null
      );

      setStudentFormOpen(false);

      await loadStudents();

      if (newStudentId) {

        setSelectedStudentId(
          newStudentId
        );

        setSelectedStudentName(
          data.student?.name || ""
        );

        setFaceRegistrationOpen(true);

        setSelectedMenu(
          "student-management"
        );

      }

      setStudentForm({
        name: "",
        class_name: "",
        father_name: "",
        mother_name: "",
        phone: "",
        email: "",
        parent_username: "",
        parent_password: "",
      });

    } catch (error) {

      console.error(
        "Create student error:",
        error
      );

      setStudentCreateMessage(
        "Unable to connect to the backend."
      );

    } finally {

      setStudentCreating(false);

    }

  };


  // ============================================================
  // DEACTIVATE STUDENT
  // ============================================================

  const deleteStudent = async (student) => {

    const token =
      localStorage.getItem("token");

    if (!token) {
      alert("Please login as Admin.");
      return;
    }

    const firstConfirmation =
      window.confirm(
        `DEACTIVATE ${student.name}?\n\n` +
        `Student Code: ${student.student_code}\n\n` +
        `The student will be hidden from active records. ` +
        `Attendance, face data, family links and trip history will be preserved.`
      );

    if (!firstConfirmation) {
      return;
    }

    try {

      const response =
        await apiFetch(
          `${API_BASE_URL}/api/students/${student.id}`,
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
        alert(
          data.message ||
          data.error ||
          "Unable to deactivate student."
        );
        return;
      }

      if (selectedStudentId === student.id) {
        closeFaceRegistration();
      }

      await loadStudents();

      setStudentCreateMessage(
        data.message ||
        `${student.name} was deactivated.`
      );

    } catch (error) {

      console.error(
        "Permanent delete error:",
        error
      );

      alert(
        "Unable to connect to the backend."
      );

    }

  };

  const restoreStudent = async (student) => {
    const token = localStorage.getItem("token");
    if (!token) {
      alert("Please login as Admin.");
      return;
    }

    try {
      const response = await apiFetch(
        `${API_BASE_URL}/api/students/${student.id}/restore`,
        {
          method: "PATCH",
          headers: { Authorization: `Bearer ${token}` },
        }
      );
      const data = await response.json();
      if (!response.ok) {
        alert(data.message || data.error || "Unable to restore student.");
        return;
      }
      await loadStudents();
      setStudentCreateMessage(data.message || `${student.name} was restored.`);
    } catch (error) {
      console.error("Restore student error:", error);
      alert("Unable to connect to the student service.");
    }
  };


  const openFaceRegistration = (student) => {

    setSelectedStudentId(
      student.id
    );

    setSelectedStudentName(
      student.name
    );

    setFaceRegistrationOpen(true);

    setRegistrationStatus("");

    setSelectedMenu(
      "student-management"
    );

  };


  const closeFaceRegistration = () => {

    stopCamera();

    setFaceRegistrationOpen(false);

    setSelectedStudentId(null);

    setSelectedStudentName("");

    setRegistrationStatus("");

  };


  useEffect(() => {

    if (
      selectedRole !== "ADMIN_HOME"
    ) {
      return;
    }

    if (
      selectedMenu === "student-management" ||
      selectedMenu === "students"
    ) {
      loadStudents();
      loadAdminBuses();
    }

    if (
      selectedMenu === "stop-management"
    ) {

      loadRoutes();

    }

    if (selectedMenu === null) {
      loadStudents();
      loadRoutes();
      loadAdminBuses();
      loadAdminStops();
    }

  }, [selectedRole, selectedMenu]);

  useEffect(() => {
    if (selectedRole !== "ADMIN_HOME" || selectedMenu !== null) {
      return undefined;
    }

    const controller = new AbortController();
    const stopsByRoute = new Map();
    adminStops.forEach((stop) => {
      const routeId = String(stop.route_id);
      const routeStops = stopsByRoute.get(routeId) || [];
      routeStops.push(stop);
      stopsByRoute.set(routeId, routeStops);
    });

    const loadRoadRoutes = async () => {
      const results = await Promise.all(
        routes.map(async (route) => {
          const points = (stopsByRoute.get(String(route.id)) || [])
            .slice()
            .sort(
              (first, second) =>
                Number(first.stop_order || 0) -
                Number(second.stop_order || 0)
            )
            .map((stop) => ({
              latitude: Number(stop.latitude),
              longitude: Number(stop.longitude),
            }));

          if (points.length < 2) {
            return { id: String(route.id), positions: [], failed: false };
          }

          try {
            const roadRoute = await fetchOsrmRoute(points, {
              signal: controller.signal,
            });
            const positions = osrmRouteToLeafletPositions(roadRoute);
            if (positions.length < 2) {
              throw new Error("The routing service returned an empty route.");
            }
            return { id: String(route.id), positions, failed: false };
          } catch (error) {
            if (error.name === "AbortError") throw error;
            console.error(
              `Unable to load road route for ${route.route_name || route.id}:`,
              error
            );
            return { id: String(route.id), positions: [], failed: true };
          }
        })
      );

      setAdminRoadRoutes(
        Object.fromEntries(
          results.map(({ id, positions }) => [id, positions])
        )
      );
      setAdminRouteFailures(
        results.filter((result) => result.failed).length
      );
    };

    loadRoadRoutes().catch((error) => {
      if (error.name !== "AbortError") {
        console.error("Unable to load admin road routes:", error);
      }
    });

    return () => controller.abort();
  }, [adminStops, routes, selectedMenu, selectedRole]);

  useEffect(() => {
    if (selectedRole !== "ADMIN_HOME" || selectedMenu !== null) {
      return;
    }

    const interval = setInterval(loadAdminBuses, 5000);
    return () => clearInterval(interval);
  }, [selectedRole, selectedMenu]);


  // Load real Admin counters rather than displaying fixed sample numbers.
  useEffect(() => {
    if (selectedRole !== "ADMIN_HOME") {
      return;
    }

    const token = localStorage.getItem("token");
    if (!token) {
      return;
    }

    let cancelled = false;

    const loadAdminOverview = async () => {
      try {
        const response = await apiFetch(
          "http://127.0.0.1:5000/api/admin/overview",
          {
            method: "GET",
            headers: { Authorization: `Bearer ${token}` },
          }
        );

        const data = await response.json();

        if (response.ok && !cancelled) {
          setAdminOverview(data.counts || {});
        }
      } catch (error) {
        console.error("Admin overview loading error:", error);
      }
    };

    loadAdminOverview();

    return () => {
      cancelled = true;
    };
  }, [selectedRole]);


  // ============================================================
  // LOGIN
  // ============================================================

  const handleLogin = async () => {

    if (!username || !password) {

      alert(
        "Please enter username and password."
      );

      return;

    }


    try {

      const response =
        await apiFetch(
          "http://127.0.0.1:5000/api/auth/login",
          {

            method: "POST",

            headers: {

              "Content-Type":
                "application/json",

            },

            body: JSON.stringify({

              username,
              password,

            }),

          }
        );


      const data =
        await response.json();


      if (!response.ok) {

        alert(
          data.message ||
          "Login failed"
        );

        return;

      }


      localStorage.setItem(
        "token",
        data.token
      );


      localStorage.setItem(
        "user",
        JSON.stringify(
          data.user
        )
      );


      if (
        data.user.role ===
        "PARENT"
      ) {

        setSelectedRole(
          "PARENT_HOME"
        );

      } else if (
        data.user.role ===
        "DRIVER"
      ) {

        setSelectedRole(
          "DRIVER_HOME"
        );

      } else if (
        data.user.role ===
        "ADMIN"
      ) {

        setSelectedRole(
          "ADMIN_HOME"
        );

      }


      setSelectedMenu(null);

    } catch (error) {

      console.error(
        "Login error:",
        error
      );


      alert(
        "Unable to connect to the backend."
      );

    }

  };


  // ============================================================
  // LOGOUT
  // ============================================================

  // ============================================================
  // EXPIRED SESSION HANDLER
  // ============================================================

  const handleSessionExpired = () => {

    stopCamera();

    if (gpsIntervalRef.current !== null) {

      navigator.geolocation?.clearWatch(
        gpsIntervalRef.current
      );

      gpsIntervalRef.current = null;

    }

    activeTripIdRef.current = null;

    localStorage.removeItem("token");
    localStorage.removeItem("user");

    setUsername("");
    setPassword("");
    setSelectedMenu(null);
    setSelectedRole(null);

    attendanceMarkedRef.current = {};
    setAttendanceMessage("");
    setNotifications([]);
    setUnreadNotificationCount(0);
    setParentChildren([]);
    setSelectedParentChildId(null);
    setAttendanceHistory([]);
    setTravelStatus(null);

    setTripId(null);
    setTripStatus("NOT_STARTED");
    setDriverAssignment(null);
    setDriverTripType("PICKUP");
    setDriverOverviewOpen(false);
    setDriverDashboardPosition(null);
    setNavigationFollow(true);
    arrivalStopIdsRef.current = new Set();
    departureStopIdsRef.current = new Set();
    previousDriverPositionRef.current = null;
    movementHeadingRef.current = null;
    if (arrivalToastTimeoutRef.current) {
      clearTimeout(arrivalToastTimeoutRef.current);
      arrivalToastTimeoutRef.current = null;
    }
    setStopArrivalNotice(null);
    setTodayTravelStudents([]);

    setDriverLocation(null);
    setBusLocation(null);
    setBusLocationStatus("Waiting for live bus location");
    setGpsStatus("GPS not started");

  };


  const logout = () => {

    handleSessionExpired();

  };


  // ============================================================
  // MENU SELECTION
  // ============================================================

  const handleMenuSelect =
    (menuId) => {

      setSelectedMenu(
        menuId
      );

      console.log(
        "Selected menu:",
        menuId
      );

    };


  // ============================================================
  // MARK NOTIFICATION AS READ
  // ============================================================

  const markNotificationRead =
    async (notificationId) => {

      const token =
        localStorage.getItem("token");


      if (!token) {

        return;

      }


      try {

        const response =
          await apiFetch(
            `http://127.0.0.1:5000/api/notifications/${notificationId}/read`,
            {

              method: "PUT",

              headers: {

                Authorization:
                  `Bearer ${token}`,

              },

            }
          );


        const data =
          await response.json();


        if (!response.ok) {

          console.error(
            data.message ||
            "Unable to mark notification as read"
          );

          return;

        }


        await loadParentNotifications();

      } catch (error) {

        console.error(
          "Read notification error:",
          error
        );

      }

    };


  // ============================================================
  // TRAVEL STATUS
  // ============================================================

  const loadTravelStatus = async (
    studentId = selectedParentChild?.id
  ) => {

    const token =
      localStorage.getItem("token");

    if (!studentId) {
      setTravelStatus(null);
      return;
    }

    if (!token) {
      return;
    }

    setTravelStatusLoading(true);

    const travelDate = getLocalDateString();

    try {

      const response =
        await apiFetch(
          `http://127.0.0.1:5000/api/travel/status/${studentId}?travel_date=${travelDate}`,
          {
            method: "GET",

            headers: {
              Authorization:
                `Bearer ${token}`,
            },
          }
        );

      const data =
        await response.json();

      if (!response.ok) {

        console.error(
          data.message ||
          "Unable to load travel status"
        );

        return;
      }

      setTravelStatus(
        data.status || "COMING"
      );

    } catch (error) {

      console.error(
        "Travel status loading error:",
        error
      );

    } finally {

      setTravelStatusLoading(false);

    }

  };


  const updateTravelStatus =
    async (status) => {

      const token =
        localStorage.getItem(
          "token"
        );

      const studentId = selectedParentChild?.id;

      if (!token) {
        return;
      }

      if (!studentId) {
        alert("No child is linked to this parent account. Please contact the administrator.");
        return;
      }

      const travelDate = getLocalDateString();

      try {

        const response =
          await apiFetch(
            "http://127.0.0.1:5000/api/travel/status",
            {
              method: "POST",

              headers: {
                "Content-Type":
                  "application/json",

                Authorization:
                  `Bearer ${token}`,
              },

              body: JSON.stringify({
                student_id: studentId,
                status: status,
                travel_date: travelDate,
              }),
            }
          );

        const data =
          await response.json();

        if (!response.ok) {

          alert(
            data.message ||
            "Unable to update travel status"
          );

          return;
        }

        setTravelStatus(
          data.status
        );

      } catch (error) {

        console.error(
          "Travel status error:",
          error
        );

        alert(
          "Unable to connect to backend."
        );

      }

    };


  // Load travel status for the child linked to this parent.
  useEffect(() => {

    if (selectedRole !== "PARENT_HOME") {
      return;
    }

    if (!selectedParentChild?.id) {
      setTravelStatus(null);
      return;
    }

    loadTravelStatus(selectedParentChild.id);

  }, [selectedRole, selectedParentChild?.id]);


  const loadDriverAssignment = async () => {
    const token = localStorage.getItem("token");
    if (!token) return;
    setDriverAssignmentLoading(true);
    try {
      const response = await apiFetch(`${API_BASE_URL}/api/drivers/assignment`, {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await response.json();
      if (!response.ok) {
        setDriverAssignment(null);
        throw new Error(data.message || "No bus assignment found for this Driver.");
      }
      setDriverAssignment(data);
    } catch (error) {
      console.error("Driver assignment loading error:", error);
      setDriverAssignment(null);
      setAttendanceMessage(error.message || "Unable to load assigned route.");
    } finally {
      setDriverAssignmentLoading(false);
    }
  };


  // ============================================================
  // LOAD TODAY'S STUDENT TRAVEL STATUS
  // ============================================================

  const loadTodayTravelStudents = async () => {

    const token =
      localStorage.getItem("token");

    if (!token) {
      return;
    }

    setTravelStudentsLoading(true);

    const travelDate = getLocalDateString();

    try {

      const response =
        await apiFetch(
          `http://127.0.0.1:5000/api/travel/today?travel_date=${travelDate}`,
          {
            method: "GET",
            headers: {
              Authorization:
                `Bearer ${token}`,
            },
          }
        );

      const data =
        await response.json();

      if (!response.ok) {

        console.error(
          data.message ||
          "Unable to load student travel status"
        );

        return;
      }

      setTodayTravelStudents(
        data.students || []
      );

    } catch (error) {

      console.error(
        "Travel students loading error:",
        error
      );

    } finally {

      setTravelStudentsLoading(false);

    }

  };


  // ============================================================
  // DRIVER TRAVEL STATUS SUMMARY
  // ============================================================

  const travelSummary = {
    coming: todayTravelStudents.filter(
      (student) => student.status === "COMING"
    ).length,

    notComing: todayTravelStudents.filter(
      (student) => student.status === "NOT_COMING"
    ).length,

    noStatus: todayTravelStudents.filter(
      (student) => !student.status
    ).length,
  };


  // Load today's travel status when Driver Dashboard opens.
  useEffect(() => {

    if (
      selectedRole !== "DRIVER_HOME"
    ) {
      return;
    }

    loadDriverAssignment();
    loadTodayTravelStudents();

  }, [selectedRole]);


  // Refresh today's travel status every 10 seconds.
  useEffect(() => {

    if (
      selectedRole !== "DRIVER_HOME"
    ) {
      return;
    }

    const interval =
      setInterval(() => {
        loadTodayTravelStudents();
      }, 10000);

    return () => {
      clearInterval(interval);
    };

  }, [selectedRole]);


  // ============================================================
  // LIVE DRIVER GPS
  // ============================================================

  /*
   * No driver coordinates are hard-coded here.
   * The browser supplies the actual device location.
   */

  const announceStopTransition = (position, activeTripId) => {
    if (!activeTripId) return;

    const stops = driverAssignmentRef.current?.stops || [];
    const getStopId = (stop) =>
      String(stop.id ?? stop.stop_id ?? `${stop.latitude},${stop.longitude}`);
    const destinationStop = stops.reduce(
      (lastStop, stop) =>
        !lastStop ||
        Number(stop.stop_order || 0) >= Number(lastStop.stop_order || 0)
          ? stop
          : lastStop,
      null
    );
    const destinationStopId = destinationStop
      ? getStopId(destinationStop)
      : null;
    const currentPosition = {
      latitude: position.coords.latitude,
      longitude: position.coords.longitude,
    };
    const distanceToStop = (stop) => {
      const latitude = Number(stop.latitude);
      const longitude = Number(stop.longitude);
      if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
        return Infinity;
      }

      return distanceBetweenCoordinates(
        currentPosition,
        { latitude, longitude }
      );
    };

    const nearbyStop = stops.find((stop) => {
      const stopId = getStopId(stop);
      return (
        !arrivalStopIdsRef.current.has(stopId) &&
        distanceToStop(stop) <= STOP_ARRIVAL_RADIUS_METERS
      );
    });

    if (nearbyStop) {
      const stopId = getStopId(nearbyStop);

      arrivalStopIdsRef.current.add(stopId);
      setStopArrivalNotice({
        id: `${activeTripId}-${stopId}-arrived-${Date.now()}`,
        name: nearbyStop.stop_name || nearbyStop.name || "your stop",
        status: stopId === destinationStopId ? "DESTINATION" : "ARRIVED",
      });
    } else {
      const departedStop = stops.find((stop) => {
        const stopId = getStopId(stop);

        return (
          arrivalStopIdsRef.current.has(stopId) &&
          !departureStopIdsRef.current.has(stopId) &&
          distanceToStop(stop) > STOP_ARRIVAL_RADIUS_METERS
        );
      });

      if (!departedStop) return;

      const stopId = getStopId(departedStop);
      departureStopIdsRef.current.add(stopId);
      setStopArrivalNotice({
        id: `${activeTripId}-${stopId}-departed-${Date.now()}`,
        name: departedStop.stop_name || departedStop.name || "your stop",
        status: "DEPARTED",
      });
    }

    if (arrivalToastTimeoutRef.current) {
      clearTimeout(arrivalToastTimeoutRef.current);
    }

    arrivalToastTimeoutRef.current = setTimeout(() => {
      setStopArrivalNotice(null);
      arrivalToastTimeoutRef.current = null;
    }, 2000);
  };

  const uploadLiveLocation = async (
    position,
    specificTripId = null
  ) => {

    const token =
      localStorage.getItem("token");

    const activeTripId =
      specificTripId ||
      activeTripIdRef.current ||
      tripId;

    if (!token || !activeTripId) {
      return;
    }

    const latitude =
      position.coords.latitude;

    const longitude =
      position.coords.longitude;

    const speed =
      position.coords.speed !== null &&
      position.coords.speed !== undefined
        ? position.coords.speed * 3.6
        : null;

    const accuracy =
      position.coords.accuracy;
    const currentPosition = { latitude, longitude };
    const previousPosition = previousDriverPositionRef.current;
    if (
      previousPosition &&
      distanceBetweenCoordinates(previousPosition, currentPosition) >= 2
    ) {
      movementHeadingRef.current = bearingBetweenCoordinates(
        previousPosition,
        currentPosition
      );
    }
    previousDriverPositionRef.current = currentPosition;

    const reportedHeading = Number(position.coords.heading);
    const hasReportedHeading =
      position.coords.heading !== null &&
      position.coords.heading !== undefined &&
      Number.isFinite(reportedHeading) &&
      reportedHeading >= 0 &&
      reportedHeading < 360;
    const heading = hasReportedHeading
      ? reportedHeading
      : movementHeadingRef.current;
    const timestamp =
      position.timestamp
        ? new Date(position.timestamp).toISOString()
        : new Date().toISOString();

    // Update the map immediately with the real device position.
    setDriverLocation({
      latitude,
      longitude,
      speed,
      accuracy,
      heading,
      timestamp,
      recordedAt: timestamp,
    });

    announceStopTransition(position, activeTripId);

    setGpsStatus(
      `GPS LIVE • Accuracy ±${Math.round(accuracy)} m`
    );

    // Limit backend writes to roughly one every 3 seconds.
    const now = Date.now();

    if (
      now - lastGpsUploadRef.current < 3000
    ) {
      return;
    }

    lastGpsUploadRef.current = now;

    try {

      const response =
        await apiFetch(
          `${API_BASE_URL}/api/locations`,
          {

            method: "POST",

            headers: {

              "Content-Type":
                "application/json",

              Authorization:
                `Bearer ${token}`,

            },

            body: JSON.stringify({

              trip_id:
                activeTripId,

              latitude:
                latitude,

              longitude:
                longitude,

              speed:
                speed,
              heading:
                heading,
              accuracy:
                accuracy,
              timestamp:
                timestamp,

            }),

          }
        );

      const data =
        await response.json();

      if (!response.ok) {

        console.error(
          "Live GPS upload failed:",
          data
        );

        setGpsStatus(
          data.message ||
          "GPS is live, but location upload failed."
        );

        return;
      }

      console.log(
        "LIVE GPS LOCATION:",
        {
          latitude,
          longitude,
          accuracy,
          backend: data,
        }
      );

      setGpsStatus(
        `GPS LIVE • ±${Math.round(accuracy)} m • uploaded`
      );

    } catch (error) {

      console.error(
        "Live GPS network error:",
        error
      );

      setGpsStatus(
        "GPS is live, but backend connection failed."
      );

    }

  };


  // ============================================================
  // RESTORE ACTIVE DRIVER TRIP
  // ============================================================

  const restoreActiveTrip = async () => {

    const token = localStorage.getItem("token");

    if (!token) {
      return;
    }

    try {

      const response = await apiFetch(
        `${API_BASE_URL}/api/trips/active`,
        {
          method: "GET",
          headers: {
            Authorization: `Bearer ${token}`,
          },
        }
      );

      const data = await response.json();

      if (!response.ok) {
        console.error(
          "Active trip restore failed:",
          data
        );
        return;
      }

      if (
        data.active &&
        data.trip &&
        data.trip.status === "IN_PROGRESS"
      ) {

        const activeTripId = data.trip.id;

        setTripId(activeTripId);
        activeTripIdRef.current = activeTripId;
        setTripStatus("IN_PROGRESS");
        setDriverTripType(data.trip.trip_type || "PICKUP");
        arrivalStopIdsRef.current = new Set();
        departureStopIdsRef.current = new Set();
        previousDriverPositionRef.current = null;
        movementHeadingRef.current = null;
        setNavigationFollow(true);
        setDriverOverviewOpen(false);

        setAttendanceMessage(
          "Active trip restored after refresh."
        );

        startDriverGPS(activeTripId);

      } else {

        setTripId(null);
        activeTripIdRef.current = null;
        setTripStatus("NOT_STARTED");

      }

    } catch (error) {

      console.error(
        "Active trip restore error:",
        error
      );

    }

  };


  // ============================================================
  // RESTORE ACTIVE TRIP WHEN DRIVER DASHBOARD LOADS
  // ============================================================

  useEffect(() => {

    if (selectedRole !== "DRIVER_HOME") {
      return;
    }

    restoreActiveTrip();

  }, [selectedRole]);

  useEffect(() => {
    if (selectedRole !== "DRIVER_HOME" || !tripId) return;
    const busId = driverAssignment?.bus?.id;
    if (!busId) return;

    const loadEta = async () => {
      const token = localStorage.getItem("token");
      try {
        const response = await apiFetch(
          `${API_BASE_URL}/api/locations/bus/${busId}/eta`,
          { headers: { Authorization: `Bearer ${token}` } }
        );
        const data = await response.json();
        if (response.ok) setBusEta(data);
      } catch (error) {
        console.error("Driver ETA load failed:", error);
      }
    };

    loadEta();
    const interval = setInterval(loadEta, 5000);
    return () => clearInterval(interval);
  }, [selectedRole, tripId, driverAssignment?.bus?.id]);


  // ============================================================
  // START DRIVER GPS
  // ============================================================

  const startDriverGPS =
    (specificTripId = null) => {

      const activeTripId =
        specificTripId ||
        activeTripIdRef.current ||
        tripId;

      if (!activeTripId) {

        setGpsStatus(
          "Start a trip before GPS."
        );

        return;

      }

      if (!navigator.geolocation) {

        setGpsStatus(
          "This browser does not provide device geolocation."
        );

        return;

      }

      activeTripIdRef.current =
        activeTripId;

      // Stop an older watcher first.
      if (gpsIntervalRef.current !== null) {

        navigator.geolocation.clearWatch(
          gpsIntervalRef.current
        );

        gpsIntervalRef.current = null;

      }

      lastGpsUploadRef.current = 0;

      setGpsStatus(
        "Requesting your device's live location..."
      );

      /*
       * watchPosition continuously receives the actual
       * device location. There are no fixed coordinates.
       */
      const watchId =
        navigator.geolocation.watchPosition(

          (position) => {

            uploadLiveLocation(
              position,
              activeTripId
            );

          },

          (error) => {

            console.error(
              "LIVE GPS ERROR:",
              error
            );

            if (error.code === 1) {

              setGpsStatus(
                "Location permission denied. Allow location access for this site."
              );

            } else if (error.code === 2) {

              setGpsStatus(
                "Device location is unavailable. Check Windows Location Services."
              );

            } else if (error.code === 3) {

              setGpsStatus(
                "Device location timed out. Waiting for another GPS update..."
              );

            } else {

              setGpsStatus(
                "Unable to read the device's live location."
              );

            }

          },

          {
            enableHighAccuracy: true,
            timeout: 15000,
            maximumAge: 0,
          }

        );

      gpsIntervalRef.current =
        watchId;

    };


  // ============================================================
  // STOP DRIVER GPS
  // ============================================================

  const stopDriverGPS =
    () => {

      if (gpsIntervalRef.current !== null) {

        navigator.geolocation.clearWatch(
          gpsIntervalRef.current
        );

        gpsIntervalRef.current = null;

      }

      activeTripIdRef.current =
        null;

      lastGpsUploadRef.current =
        0;

      setGpsStatus(
        "GPS stopped."
      );

    };


  // ============================================================
  // START PICKUP / DROP TRIP
  // The backend resolves the driver's assigned bus and route.
  // Do not send IDs from stale frontend state.
  // ============================================================

  const startTrip = async () => {
    const token = localStorage.getItem("token");

    if (!token) {
      alert("Your session has ended. Please log in again.");
      return;
    }

    if (tripStarting) return;

    if (tripStatus === "IN_PROGRESS") {
      alert("A trip is already in progress. Stop it before starting another trip.");
      return;
    }

    // The current Flask trip endpoint requires all three fields.
    // Use the IDs returned by /api/drivers/assignment, never hard-coded IDs.
    const busId = Number(driverAssignment?.bus?.id);
    const routeId = Number(driverAssignment?.route?.id);
    const tripType = String(driverTripType || "PICKUP").toUpperCase();

    if (!Number.isInteger(busId) || busId <= 0) {
      const message = "No active bus is assigned to your Driver account. Ask Admin to assign a bus, then refresh your assignment.";
      setAttendanceMessage(`Trip not started: ${message}`);
      alert(message);
      return;
    }

    if (!Number.isInteger(routeId) || routeId <= 0) {
      const message = `Bus ${driverAssignment?.bus?.bus_number || "assigned to you"} has no active route. Admin must assign a route to this bus before you can start a ${tripType.toLowerCase()} trip.`;
      setAttendanceMessage(`Trip not started: ${message}`);
      alert(message);
      return;
    }

    if (!["PICKUP", "DROP"].includes(tripType)) {
      const message = "Choose Pickup or Drop before starting the trip.";
      setAttendanceMessage(`Trip not started: ${message}`);
      alert(message);
      return;
    }

    setTripStarting(true);
    setAttendanceMessage(`Starting ${tripType.toLowerCase()} trip…`);

    try {
      const response = await apiFetch(`${API_BASE_URL}/api/trips/start`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          bus_id: busId,
          route_id: routeId,
          trip_type: tripType,
        }),
      });

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        const message = data.message || data.error || `Unable to start trip (${response.status}).`;
        setAttendanceMessage(`Trip not started: ${message}`);
        alert(message);

        // A previous trip may already be active (for example after a refresh).
        if (response.status === 409 && data.trip_id) {
          await restoreActiveTrip();
        }
        return;
      }

      const newTripId = data.trip_id || data.trip?.id || data.id || null;
      if (!newTripId) {
        const message = data.message || "The server did not return a trip ID.";
        setAttendanceMessage(`Trip not started: ${message}`);
        alert(message);
        return;
      }

      setTripId(newTripId);
      activeTripIdRef.current = newTripId;
      setTripStatus("IN_PROGRESS");
      setDriverTripType(data.trip_type || tripType);
      arrivalStopIdsRef.current = new Set();
      departureStopIdsRef.current = new Set();
      previousDriverPositionRef.current = null;
      movementHeadingRef.current = null;
      setStopArrivalNotice(null);
      setNavigationFollow(true);
      setDriverOverviewOpen(false);
      attendanceMarkedRef.current = {};
      setAttendanceMessage(`${data.trip_type || tripType} trip started. GPS is starting.`);

      // A trip is successfully created even if the browser later denies GPS.
      startDriverGPS(newTripId);
      loadTodayTravelStudents();
    } catch (error) {
      console.error("Start trip error:", error);
      const message = error?.message || "Could not reach the backend. Check that Flask is running on port 5000.";
      setAttendanceMessage(`Trip not started: ${message}`);
      alert(message);
    } finally {
      setTripStarting(false);
    }
  };


  // ============================================================
  // STOP TRIP
  // ============================================================

  const stopTrip =
    async () => {

      const token =
        localStorage.getItem(
          "token"
        );


      if (!token) {

        alert(
          "Please login first."
        );

        return;

      }


      const activeTripId =
        activeTripIdRef.current ||
        tripId;


      if (!activeTripId) {

        alert(
          "There is no active trip."
        );

        return;

      }


      try {

        const response =
          await apiFetch(
            `${API_BASE_URL}/api/trips/${activeTripId}/stop`,
            {

              method: "POST",

              headers: {

                Authorization:
                  `Bearer ${token}`,

              },

            }
          );


        const data =
          await response.json();


        if (!response.ok) {

          alert(
            data.message ||
            "Unable to stop trip"
          );

          return;

        }


        /*
         * Stop GPS.
         */

        stopDriverGPS();

        arrivalStopIdsRef.current = new Set();
        departureStopIdsRef.current = new Set();
        previousDriverPositionRef.current = null;
        movementHeadingRef.current = null;
        if (arrivalToastTimeoutRef.current) {
          clearTimeout(arrivalToastTimeoutRef.current);
          arrivalToastTimeoutRef.current = null;
        }
        setStopArrivalNotice(null);

        setTripStatus(
          "COMPLETED"
        );
        loadTodayTravelStudents();


        setGpsStatus(
          "Trip completed. GPS stopped."
        );


        setAttendanceMessage(
          "Trip completed successfully."
        );


      } catch (error) {

        console.error(
          "Stop trip error:",
          error
        );


        alert(
          "Unable to connect to backend."
        );

      }

    };


  // ============================================================
  // SPLASH SCREEN
  // ============================================================

  if (showSplash) {

    return (

      <main className="splash-screen">

        <div className="splash-content">

          <div className="splash-icon">
            🚌
          </div>


          <h1>
            Smart Student
            <br />
            Bus Tracker
          </h1>


          <p>
            Safe journeys. Smarter tracking.
          </p>

        </div>

      </main>

    );

  }


  // ============================================================
  // ROLE SELECTION
  // ============================================================

  if (!selectedRole) {

    return (

      <main className="role-page">

        <div className="role-container">

          <div className="brand-section">

            <div className="brand-icon">
              🚌
            </div>


            <h1>
              Smart Student
              <br />
              Bus Tracker
            </h1>


            <p>
              Choose your account type
            </p>

          </div>


          <div className="role-cards">

            <button
              className="role-card"
              onClick={() =>
                setSelectedRole(
                  "PARENT_LOGIN"
                )
              }
            >

              <span className="role-icon">
                👨‍👩‍👧
              </span>


              <div>

                <h2>
                  Parent
                </h2>

                <p>
                  Track your child's bus
                  and attendance.
                </p>

              </div>


              <span className="role-arrow">
                →
              </span>

            </button>


            <button
              className="role-card"
              onClick={() =>
                setSelectedRole(
                  "DRIVER_LOGIN"
                )
              }
            >

              <span className="role-icon">
                🚌
              </span>


              <div>

                <h2>
                  Bus Driver
                </h2>

                <p>
                  Manage trips and
                  student attendance.
                </p>

              </div>


              <span className="role-arrow">
                →
              </span>

            </button>


            <button
              className="role-card"
              onClick={() =>
                setSelectedRole(
                  "ADMIN_LOGIN"
                )
              }
            >

              <span className="role-icon">
                🛠️
              </span>


              <div>

                <h2>
                  Admin
                </h2>

                <p>
                  Manage the complete
                  bus tracking system.
                </p>

              </div>


              <span className="role-arrow">
                →
              </span>

            </button>

          </div>

        </div>

      </main>

    );

  }


  // ============================================================
  // LOGIN PAGE
  // ============================================================

  if (
    selectedRole ===
      "PARENT_LOGIN" ||
    selectedRole ===
      "DRIVER_LOGIN" ||
    selectedRole ===
      "ADMIN_LOGIN"
  ) {

    let roleTitle =
      "Login";

    let roleIcon =
      "🔐";


    if (
      selectedRole ===
      "PARENT_LOGIN"
    ) {

      roleTitle =
        "Parent Login";

      roleIcon =
        "👨‍👩‍👧";

    }


    if (
      selectedRole ===
      "DRIVER_LOGIN"
    ) {

      roleTitle =
        "Driver Login";

      roleIcon =
        "🚌";

    }


    if (
      selectedRole ===
      "ADMIN_LOGIN"
    ) {

      roleTitle =
        "Admin Login";

      roleIcon =
        "🛠️";

    }


    return (

      <main className="login-page">

        <div className="login-card">

          <button
            className="back-button"
            onClick={() => {

              setSelectedRole(
                null
              );

              setUsername("");

              setPassword("");

            }}
          >
            ← Back
          </button>


          <div className="login-icon">
            {roleIcon}
          </div>


          <h1>
            {roleTitle}
          </h1>


          <p className="login-subtitle">
            Sign in to continue
          </p>


          <div className="login-form">

            <label>
              Username
            </label>


            <input
              type="text"
              placeholder="Enter username"
              value={username}
              onChange={(event) =>
                setUsername(
                  event.target.value
                )
              }
            />


            <label>
              Password
            </label>


            <div className="login-password-field">
              <input
                type={showPassword ? "text" : "password"}
                placeholder="Enter password"
                value={password}
                onChange={(event) =>
                  setPassword(
                    event.target.value
                  )
                }
              />
              <button
                className="password-toggle"
                type="button"
                aria-label={showPassword ? "Hide password" : "Show password"}
                aria-pressed={showPassword}
                onClick={() => setShowPassword((visible) => !visible)}
              >
                {showPassword ? "Hide" : "Show"}
              </button>
            </div>


            <button
              className="login-button"
              onClick={
                handleLogin
              }
            >
              Login
            </button>

          </div>

        </div>

      </main>

    );

  }


  // ============================================================
  // PARENT DASHBOARD
  // ============================================================

  const parentMapView = getSavedMapView(
    "smart-student-parent-map-view",
    [17.288002, 76.868086],
    15
  );

  const driverNavigationPositions =
    tripStatus === "IN_PROGRESS"
      ? getRemainingRoutePositions(roadRoutePositions, driverLocation)
      : [];
  const nextDriverStop =
    busEta?.stops?.find(
      (stop) => stop.is_next && stop.status !== "ARRIVED"
    ) ||
    busEta?.stops?.find((stop) => stop.status !== "ARRIVED") ||
    driverAssignment?.stops?.[0] ||
    null;
  const directionToNextStop =
    driverLocation && nextDriverStop
      ? bearingBetweenCoordinates(driverLocation, {
          latitude: Number(nextDriverStop.latitude),
          longitude: Number(nextDriverStop.longitude),
        })
      : null;
  const driverNavigationHeading =
    driverLocation?.heading != null &&
    Number.isFinite(Number(driverLocation.heading))
      ? Number(driverLocation.heading)
      : directionToNextStop ?? 0;

  const handleDashboardPointerDown = (event) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;

    const bounds = event.currentTarget.getBoundingClientRect();
    driverDashboardDragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      left: bounds.left,
      top: bounds.top,
      moved: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handleDashboardPointerMove = (event) => {
    const drag = driverDashboardDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;

    const deltaX = event.clientX - drag.startX;
    const deltaY = event.clientY - drag.startY;
    if (!drag.moved && Math.hypot(deltaX, deltaY) < 6) return;
    drag.moved = true;

    setDriverDashboardPosition({
      x: Math.max(
        8,
        Math.min(
          window.innerWidth - event.currentTarget.offsetWidth - 8,
          drag.left + deltaX
        )
      ),
      y: Math.max(
        8,
        Math.min(
          window.innerHeight - event.currentTarget.offsetHeight - 8,
          drag.top + deltaY
        )
      ),
    });
  };

  const handleDashboardPointerUp = (event) => {
    const drag = driverDashboardDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;

    if (!drag.moved) {
      setDriverOverviewOpen((open) => !open);
    }

    driverDashboardDragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  if (
    selectedRole ===
    "PARENT_HOME"
  ) {

    return (
      <main className="parent-admin-dashboard">

        <header className="admin-style-header">
          <div className="admin-style-brand">
            <div className="admin-style-logo">🚌</div>
            <div>
              <p>Smart Student Bus</p>
              <h1>Parent</h1>
            </div>
          </div>

          <div className="admin-style-header-actions">
            <button
              className="admin-style-icon-button"
              onClick={() => {
                setSelectedMenu("notifications");
                loadParentNotifications();
              }}
              title="Notifications"
            >
              🔔
              {unreadNotificationCount > 0 && (
                <span className="notification-dot"></span>
              )}
            </button>

            <button
              className="admin-style-user-button parent-user-button"
              onClick={() => setSelectedMenu("my-profile")}
              title="Profile"
            >
              <span className="header-avatar">P</span>
              <span className="header-role-text">Parent</span>
              <span className="header-chevron">⌄</span>
            </button>
          </div>
        </header>

        <div className="admin-style-workspace">

          <section className="admin-style-map-panel">
            <div className="admin-style-map-title">
              <span className="admin-style-map-title-icon">📍</span>
              <div>
                <strong>Live Bus Tracking</strong>
                <small>Track your child's bus in real time</small>
              </div>
            </div>

            {selectedParentChild && (
              <div className="parent-map-summary-cards">
                <div className="adm-metric-card">
                  <span>Child pickup stop</span>
                  <strong>{selectedParentChild.pickup_stop_name || "Not assigned"}</strong>
                </div>
                <div className="adm-metric-card">
                  <span>Pickup ETA estimate</span>
                  <strong>
                    {(() => {
                      const stop = busEta?.stops?.find(
                        (item) => item.stop_name === selectedParentChild.pickup_stop_name
                      );
                      return stop?.eta_seconds != null
                        ? `${Math.max(1, Math.round(stop.eta_seconds / 60))} min`
                        : "Unavailable";
                    })()}
                  </strong>
                </div>
                <div className="adm-metric-card">
                  <span>Bus status</span>
                  <strong>{busEta?.status || (busLocation ? "LIVE" : "GPS UNAVAILABLE")}</strong>
                </div>
              </div>
            )}

            <MapContainer
              center={parentMapView.center}
              zoom={parentMapView.zoom}
              zoomControl={true}
              attributionControl={true}
              className="admin-style-map"
            >
              <TileLayer
                attribution="&copy; OpenStreetMap contributors"
                url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
              />

              <PersistentMapView
                storageKey="smart-student-parent-map-view"
              />

              {busLocation && (
                <LiveLocationView
                  location={busLocation}
                  follow={false}
                />
              )}

              {roadRoutePositions.length > 1 && (
                <Polyline
                  positions={roadRoutePositions}
                  pathOptions={{ color: "#2563eb", weight: 6, opacity: 0.9 }}
                />
              )}

              {roadRouteLegs.filter((leg) =>
                leg.midpoint?.every(Number.isFinite) &&
                Number.isFinite(leg.durationSeconds)
              ).map((leg, index) => {
                const travelMinutes = Math.max(
                  1,
                  Math.round(leg.durationSeconds / 60)
                );
                return (
                  <CircleMarker
                    key={`parent-leg-time-${index}`}
                    center={leg.midpoint}
                    radius={5}
                    pathOptions={{
                      color: "#ffffff",
                      weight: 2,
                      fillColor: "#f97316",
                      fillOpacity: 1,
                    }}
                  >
                    <Tooltip
                      permanent
                      direction="top"
                      offset={[0, -4]}
                      className="navigation-leg-time-label"
                    >
                      {travelMinutes} min
                    </Tooltip>
                    <Popup>
                      <strong>{leg.from} → {leg.to}</strong>
                      <br />Estimated travel time: {travelMinutes} min
                    </Popup>
                  </CircleMarker>
                );
              })}

              {uniqueStopsByLocation(busEta?.stops || []).map((stop) => (
                <Marker
                  key={`parent-stop-${stop.stop_id}`}
                  position={[stop.latitude, stop.longitude]}
                >
                  <Tooltip
                    permanent
                    direction="right"
                    offset={[10, 0]}
                    className="navigation-stop-label"
                  >
                    {stop.stop_name}
                  </Tooltip>
                  <Popup>
                    <strong>{stop.stop_name}</strong>
                    <br />{stop.status}
                    <br />ETA: {stop.eta_seconds == null ? "Unavailable" : `${Math.max(1, Math.round(stop.eta_seconds / 60))} min`}
                  </Popup>
                </Marker>
              ))}

              {!busEta?.stops?.some(
                (stop) =>
                  Math.abs(Number(stop.latitude) - INSTITUTION_LOCATION.latitude) < 0.00005 &&
                  Math.abs(Number(stop.longitude) - INSTITUTION_LOCATION.longitude) < 0.00005
              ) && (
                <Marker
                  position={[
                    INSTITUTION_LOCATION.latitude,
                    INSTITUTION_LOCATION.longitude,
                  ]}
                >
                  <Tooltip
                    permanent
                    direction="right"
                    offset={[10, 0]}
                    className="navigation-stop-label"
                  >
                    {INSTITUTION_LOCATION.name}
                  </Tooltip>
                  <Popup>
                    <strong>🏫 {INSTITUTION_LOCATION.name}</strong>
                    <br />Institution
                  </Popup>
                </Marker>
              )}

              {busLocation && (
                <Marker
                  position={[
                    busLocation.latitude,
                    busLocation.longitude,
                  ]}
                >
                  <Popup>
                    <strong>🚌 {driverAssignment?.bus?.bus_number || "Assigned bus"}</strong>
                    <br />
                    {selectedParentChild?.name || "Your child's"} school bus
                    <br />
                    Live location
                    <br />
                    <small>Updated: {busLocation.recorded_at}</small>
                  </Popup>
                </Marker>
              )}
            </MapContainer>

            <div className="admin-style-floating-bus">
              <div className="admin-style-bus-icon">🚌</div>
              <div>
                <strong>{selectedParentChild?.bus?.bus_number || "Bus not assigned"}</strong>
                <span>{busLocationStatus}</span>
              </div>
              <span className={busLocation ? "live-pill live" : "live-pill"}>
                {busLocation ? "LIVE" : "OFF"}
              </span>
            </div>
          </section>

          <aside className="admin-style-dashboard-panel">
            <div className="admin-style-panel-heading">
              <div className="admin-style-panel-icon">🚌</div>
              <div>
                <p>SMART STUDENT BUS</p>
                <h2>Parent Dashboard</h2>
              </div>
            </div>

            <div className="admin-style-welcome">
              <p>WELCOME</p>
              <h2>Welcome, Parent 👋</h2>
              <span>Track your child and stay updated.</span>
            </div>

            <div className="admin-style-child-card">
              <div className="admin-style-child-avatar">👨‍🎓</div>
              <div>
                <strong>
                  {selectedParentChild?.name || (
                    parentChildrenLoading ? "Loading child..." : "No child linked"
                  )}
                </strong>
                <span>
                  {selectedParentChild?.student_code || (
                    !parentChildrenLoading && parentChildren.length === 0
                      ? "Please contact the administrator"
                      : ""
                  )}
                </span>
                {parentChildren.length > 1 && (
                  <select
                    aria-label="Select child"
                    value={selectedParentChild?.id ?? ""}
                    onChange={(event) => {
                      setSelectedParentChildId(event.target.value);
                    }}
                    style={{ marginTop: "6px", maxWidth: "100%" }}
                  >
                    {parentChildren.map((child) => (
                      <option key={child.id} value={child.id}>
                        {child.name} ({child.student_code || `ID ${child.id}`})
                      </option>
                    ))}
                  </select>
                )}
              </div>
              <span
                className={
                  travelStatus === "COMING"
                    ? "dashboard-status coming"
                    : travelStatus === "NOT_COMING"
                      ? "dashboard-status not-coming"
                      : "dashboard-status"
                }
              >
                {travelStatus === "COMING"
                  ? "COMING"
                  : travelStatus === "NOT_COMING"
                    ? "NOT COMING"
                    : "NO STATUS"}
              </span>
            </div>

            <div className="admin-style-detail-list">

              <div className="admin-style-detail-card">
                <span>📅</span>
                <div>
                  <strong>Today's Status</strong>
                  <small>
                    {travelStatus === "COMING"
                      ? "Coming"
                      : travelStatus === "NOT_COMING"
                        ? "Not Coming"
                        : "Not selected"}
                  </small>
                  <div className="admin-style-status-actions">
                    <button
                      className={travelStatus === "COMING" ? "selected" : ""}
                      onClick={() => updateTravelStatus("COMING")}
                      disabled={travelStatusLoading || !selectedParentChild}
                    >
                      🚌 Coming
                    </button>
                    <button
                      className={travelStatus === "NOT_COMING" ? "selected" : ""}
                      onClick={() => updateTravelStatus("NOT_COMING")}
                      disabled={travelStatusLoading || !selectedParentChild}
                    >
                      🚫 Not Coming
                    </button>
                  </div>
                </div>
              </div>

              <div className="admin-style-detail-card">
                <span>📍</span>
                <div>
                  <strong>Pickup Time</strong>
                  <small>{selectedParentChild?.pickup_stop?.scheduled_time || "Not scheduled"}</small>
                </div>
              </div>

              <div className="admin-style-detail-card">
                <span>📍</span>
                <div>
                  <strong>Drop Time</strong>
                  <small>{selectedParentChild?.drop_stop?.scheduled_time || "Not scheduled"}</small>
                </div>
              </div>

              <div
                className="admin-style-detail-card admin-style-clickable"
                onClick={() => {
                  setSelectedMenu("calendar");
                  loadAttendanceHistory();
                }}
              >
                <span>â˜‘</span>
                <div>
                  <strong>Attendance</strong>
                  <small>View attendance history</small>
                </div>
              </div>

            </div>

            <p className="admin-style-quick-title">QUICK ACCESS</p>

            <div className="admin-style-quick-list">
              <button onClick={() => setSelectedMenu("bus-schedule")}>
                <span>🚌</span>
                <strong>Bus Schedule</strong>
                <b>›</b>
              </button>

              <button
                onClick={() => {
                  setSelectedMenu("calendar");
                  loadAttendanceHistory();
                }}
              >
                <span>📅</span>
                <strong>Attendance Calendar</strong>
                <b>›</b>
              </button>

              <button
                onClick={() => {
                  setSelectedMenu("notifications");
                  loadParentNotifications();
                }}
              >
                <span>🔔</span>
                <strong>Notifications</strong>
                <b>›</b>
              </button>

              <button onClick={() => setSelectedMenu("my-profile")}>
                <span>👤</span>
                <strong>My Profile</strong>
                <b>›</b>
              </button>
            </div>
          </aside>

        </div>

        <nav className="admin-style-bottom-nav">
          <button
            className={!selectedMenu ? "active" : ""}
            onClick={() => setSelectedMenu(null)}
          >
            <span>🏠</span>
            <small>Home</small>
          </button>

          <button
            className={selectedMenu === "bus-schedule" ? "active" : ""}
            onClick={() => setSelectedMenu("bus-schedule")}
          >
            <span>🚌</span>
            <small>Bus</small>
          </button>

          <button
            className={selectedMenu === "calendar" ? "active" : ""}
            onClick={() => {
              setSelectedMenu("calendar");
              loadAttendanceHistory();
            }}
          >
            <span>📅</span>
            <small>Calendar</small>
          </button>

          <button
            className={selectedMenu === "notifications" ? "active" : ""}
            onClick={() => {
              setSelectedMenu("notifications");
              loadParentNotifications();
            }}
          >
            <span>🔔</span>
            <small>Notifications</small>
          </button>

          <button
            className={selectedMenu === "my-profile" ? "active" : ""}
            onClick={() => setSelectedMenu("my-profile")}
          >
            <span>👤</span>
            <small>Profile</small>
          </button>
        </nav>

        {selectedMenu && (

          <div className="map-menu-panel">

            <button
              className="map-menu-close"
              onClick={() => {

                setSelectedMenu(null);

              }}
            >
              ×
            </button>


            {selectedMenu ===
              "bus-schedule" && (

              <>

                <h2>
                  🚌 Bus Information
                </h2>


                <p>
                  Bus: <strong>{selectedParentChild?.bus?.bus_number || "Not assigned"}</strong>
                </p>


                <p>
                  Driver:
                  {" "}
                  <strong>
                    {selectedParentChild?.bus?.driver_name || "Not assigned"}
                  </strong>
                </p>


                <p>
                  Route:
                  {" "}
                  <strong>
                    {selectedParentChild?.bus?.route_name || "Not assigned"}
                  </strong>
                </p>


                <p>
                  Status:
                  {" "}
                  <strong>
                    Active
                  </strong>
                </p>

              </>

            )}


            {selectedMenu ===
              "calendar" && (

              <>

                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "8px",
                    marginBottom: "12px",
                  }}
                >

                  <button
                    onClick={goToPreviousMonth}
                    style={{
                      border: "none",
                      background: "#f5f7fa",
                      borderRadius: "8px",
                      padding: "8px 12px",
                      cursor: "pointer",
                    }}
                  >
                    ←
                  </button>

                  <div
                    style={{
                      textAlign: "center",
                      flex: 1,
                    }}
                  >
                    <h2 style={{ margin: 0 }}>
                      📅 Attendance Calendar
                    </h2>

                    <strong>
                      {calendarMonth.toLocaleString(
                        "default",
                        {
                          month: "long",
                          year: "numeric",
                        }
                      )}
                    </strong>
                  </div>

                  <button
                    onClick={goToNextMonth}
                    style={{
                      border: "none",
                      background: "#f5f7fa",
                      borderRadius: "8px",
                      padding: "8px 12px",
                      cursor: "pointer",
                    }}
                  >
                    →
                  </button>

                </div>


                <div
                  style={{
                    display: "flex",
                    gap: "8px",
                    marginBottom: "14px",
                  }}
                >

                  <button
                    onClick={goToCurrentMonth}
                    style={{
                      flex: 1,
                      padding: "8px",
                      border: "none",
                      borderRadius: "8px",
                      cursor: "pointer",
                    }}
                  >
                    Today
                  </button>

                  <button
                    onClick={loadAttendanceHistory}
                    disabled={attendanceHistoryLoading}
                    style={{
                      flex: 1,
                      padding: "8px",
                      border: "none",
                      borderRadius: "8px",
                      cursor: attendanceHistoryLoading
                        ? "not-allowed"
                        : "pointer",
                      opacity: attendanceHistoryLoading ? 0.6 : 1,
                    }}
                  >
                    {attendanceHistoryLoading
                      ? "Refreshing..."
                      : "→» Refresh"}
                  </button>

                </div>


                {attendanceHistoryLoading ? (

                  <p>
                    Loading attendance...
                  </p>

                ) : (

                  <>

                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns:
                          "repeat(7, 1fr)",
                        gap: "4px",
                        textAlign: "center",
                      }}
                    >

                      {[
                        "Sun",
                        "Mon",
                        "Tue",
                        "Wed",
                        "Thu",
                        "Fri",
                        "Sat",
                      ].map((day) => (

                        <strong
                          key={day}
                          style={{
                            fontSize: "12px",
                            padding: "6px 0",
                          }}
                        >
                          {day}
                        </strong>

                      ))}


                      {getCalendarDays().map(
                        (day, index) => {

                          if (!day) {

                            return (
                              <div
                                key={`empty-${index}`}
                                style={{
                                  minHeight: "48px",
                                }}
                              />
                            );

                          }


                          const year =
                            calendarMonth.getFullYear();

                          const month =
                            calendarMonth.getMonth();

                          const dateKey =
                            formatCalendarDate(
                              year,
                              month,
                              day
                            );

                          const attendanceDates =
                            getAttendanceDateSet();

                          const came =
                            attendanceDates.has(
                              dateKey
                            );


                          return (

                            <div
                              key={dateKey}
                              style={{
                                minHeight: "48px",
                                borderRadius: "8px",
                                padding: "5px 2px",
                                boxSizing: "border-box",
                                background: came
                                  ? "#e8f7ed"
                                  : "#f5f7fa",
                                border: came
                                  ? "1px solid #8fd19e"
                                  : "1px solid #e5e7eb",
                              }}
                            >

                              <div
                                style={{
                                  fontSize: "13px",
                                  fontWeight: "600",
                                }}
                              >
                                {day}
                              </div>

                              <div
                                style={{
                                  fontSize: "11px",
                                  marginTop: "3px",
                                }}
                              >
                                {came
                                  ? "🟢 Came to Bus"
                                  : "⚪ No record"}
                              </div>

                            </div>

                          );

                        }
                      )}

                    </div>


                    <div
                      style={{
                        marginTop: "14px",
                        fontSize: "13px",
                      }}
                    >
                      <div>🟢 Came to Bus</div>
                      <div>⚪ No attendance record</div>
                    </div>

                  </>

                )}

              </>

            )}


            {selectedMenu ===
              "notifications" && (

              <>

                <h2>
                  🔔 Notifications
                </h2>


                {notificationsLoading && (

                  <p>
                    Loading notifications...
                  </p>

                )}


                {!notificationsLoading &&
                  notifications.length === 0 && (

                  <p>
                    No notifications yet.
                  </p>

                )}


                {!notificationsLoading &&
                  notifications.map(
                    (notification) => (

                      <div
                        key={
                          notification.id
                        }
                        className="parent-notification-item"
                      >

                        <strong>
                          {notification.title}
                        </strong>


                        <p>
                          {notification.message}
                        </p>


                        <small>
                          {notification.created_at}
                        </small>


                        {!notification.is_read && (

                          <button
                            className="notification-read-button"
                            onClick={() =>
                              markNotificationRead(
                                notification.id
                              )
                            }
                          >
                            Mark as read
                          </button>

                        )}

                      </div>

                    )
                  )}

              </>

            )}


            {selectedMenu ===
              "my-profile" && (

              <>

                <h2>
                  👤 My Profile
                </h2>


                <p>
                  Parent account
                </p>


                <p>
                  Student:
                  {" "}
                  <strong>
                    {selectedParentChild?.name || (
                      parentChildrenLoading ? "Loading child..." : "No child linked"
                    )}
                  </strong>
                </p>


                <p>
                  Student ID:
                  {" "}
                  <strong>
                    {selectedParentChild?.student_code ||
                      (selectedParentChild?.id
                        ? `ID ${selectedParentChild.id}`
                        : "Not available")}
                  </strong>
                </p>


                <button
                  className="map-logout-button"
                  onClick={logout}
                >
                  Logout
                </button>

              </>

            )}

          </div>

        )}


      </main>
    );

  }


  // ============================================================
  // DRIVER DASHBOARD
  // ============================================================

  if (
    selectedRole ===
    "DRIVER_HOME"
  ) {

    return (
      <main className="driver-admin-dashboard">

        <header className="admin-style-header">
          <div className="admin-style-brand">
            <div className="admin-style-logo">🚌</div>
            <div>
              <p>Smart Student Bus</p>
              <h1>Driver</h1>
            </div>
          </div>

          <div className="admin-style-header-actions">
            <button
              className="admin-style-icon-button"
              onClick={() => setSelectedMenu("alerts")}
              title="Alerts"
            >
              🔔
            </button>

            <button
              className="admin-style-user-button driver-user-button"
              onClick={() => setSelectedMenu("my-profile")}
              title="Profile"
            >
              <span className="header-avatar">D</span>
              <span className="header-role-text">Driver</span>
              <span className="header-chevron">⌄</span>
            </button>
            <button
              type="button"
              onClick={logout}
              title="Logout"
              aria-label="Logout"
              style={{
                border: "1px solid #d7dee8",
                borderRadius: "10px",
                background: "#ffffff",
                color: "#b42318",
                padding: "10px 14px",
                fontWeight: 700,
                cursor: "pointer",
                whiteSpace: "nowrap",
              }}
            >
              ↪ Logout
            </button>
          </div>
        </header>

        <div className="admin-style-workspace">

          <section className="admin-style-map-panel">
            <div className="admin-style-map-title">
              <span className="admin-style-map-title-icon">📍</span>
              <div>
                <strong>
                  {tripStatus === "IN_PROGRESS"
                    ? "Trip Navigation"
                    : "Live Bus Location"}
                </strong>
                <small>
                  {tripStatus === "IN_PROGRESS"
                    ? "Following your route to the next stop"
                    : "Your current location in real time"}
                </small>
              </div>
            </div>

            <div className="admin-style-driver-map">
              {(driverLocation || driverAssignment?.stops?.length > 0) ? (
                <MapContainer
                  center={driverLocation
                    ? [driverLocation.latitude, driverLocation.longitude]
                    : [Number(driverAssignment.stops[0].latitude), Number(driverAssignment.stops[0].longitude)]}
                  zoom={15}
                  className="admin-style-map"
                  onDragStart={() => setNavigationFollow(false)}
                >
                  <TileLayer
                    attribution="&copy; OpenStreetMap contributors"
                    url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                  />
                  {driverLocation && (
                    <LiveLocationView
                      location={driverLocation}
                      follow={navigationFollow}
                    />
                  )}
                  {tripStatus === "IN_PROGRESS" &&
                    driverNavigationPositions.length > 1 && (
                    <Polyline
                      positions={driverNavigationPositions}
                      pathOptions={{
                        color: "#2563eb",
                        weight: 7,
                        opacity: 0.95,
                        className: "navigation-road-route",
                      }}
                    />
                  )}
                  {tripStatus === "IN_PROGRESS" && roadRouteLegs.filter((leg) =>
                    leg.midpoint?.every(Number.isFinite) &&
                    Number.isFinite(leg.durationSeconds)
                  ).map((leg, index) => {
                    const travelMinutes = Math.max(
                      1,
                      Math.round(leg.durationSeconds / 60)
                    );
                    return (
                      <CircleMarker
                        key={`driver-leg-time-${index}`}
                        center={leg.midpoint}
                        radius={5}
                        pathOptions={{
                          color: "#ffffff",
                          weight: 2,
                          fillColor: "#f97316",
                          fillOpacity: 1,
                        }}
                      >
                        <Tooltip
                          permanent
                          direction="top"
                          offset={[0, -4]}
                          className="navigation-leg-time-label"
                        >
                          {travelMinutes} min
                        </Tooltip>
                        <Popup>
                          <strong>{leg.from} → {leg.to}</strong>
                          <br />Estimated travel time: {travelMinutes} min
                        </Popup>
                      </CircleMarker>
                    );
                  })}
                  {uniqueStopsByLocation(driverAssignment?.stops || []).map((stop) => (
                    <Marker
                      key={`stop-${stop.id}`}
                      position={[Number(stop.latitude), Number(stop.longitude)]}
                    >
                      <Tooltip
                        permanent
                        direction="right"
                        offset={[10, 0]}
                        className="navigation-stop-label"
                      >
                        {stop.stop_order}. {stop.stop_name}
                      </Tooltip>
                      <Popup>
                        <strong>{stop.stop_order}. {stop.stop_name}</strong>
                        <br />{stop.stop_type || "STOP"}
                        <br />Pickup: {stop.scheduled_pickup_time || "—"}
                        <br />Drop: {stop.scheduled_drop_time || "—"}
                      </Popup>
                    </Marker>
                  ))}
                  {driverLocation && (
                    <AnimatedBusMarker
                      location={driverLocation}
                      busNumber={driverAssignment?.bus?.bus_number}
                      follow={navigationFollow}
                      navigationHeading={driverNavigationHeading}
                    />
                  )}
                </MapContainer>
              ) : (
                <div className="admin-style-map-empty">
                  <div>📍</div>
                  <strong>{driverAssignmentLoading ? "Loading assigned route…" : "No route assigned"}</strong>
                  <p>Ask Admin to assign a bus, route and route stops.</p>
                </div>
              )}
              {tripStatus === "IN_PROGRESS" && driverLocation && (
                <div
                  className="driver-navigation-compass"
                  role="img"
                  aria-label={`Bus heading ${Math.round(driverNavigationHeading)} degrees`}
                >
                  <b className="driver-navigation-compass-north">N</b>
                  <span
                    className="driver-navigation-compass-direction"
                    style={{ transform: `rotate(${driverNavigationHeading}deg)` }}
                  >
                    <i aria-hidden="true">▲</i>
                  </span>
                  <small>{Math.round(driverNavigationHeading)}°</small>
                </div>
              )}
            </div>

            {tripStatus === "IN_PROGRESS" && nextDriverStop && (
              <div className="driver-navigation-guidance" role="status">
                <span aria-hidden="true">↗</span>
                <div>
                  <small>NEXT STOP</small>
                  <strong>{nextDriverStop.stop_name || nextDriverStop.name}</strong>
                </div>
                <b>
                  {nextDriverStop.eta_seconds == null
                    ? "Follow route"
                    : `${Math.max(1, Math.round(nextDriverStop.eta_seconds / 60))} min`}
                </b>
              </div>
            )}

            {stopArrivalNotice && (
              <div
                key={stopArrivalNotice.id}
                className={`stop-arrival-toast${stopArrivalNotice.status === "DEPARTED" ? " is-departure" : " is-arrival"}${stopArrivalNotice.status === "DESTINATION" ? " is-destination" : ""}`}
                role="status"
                aria-live="polite"
              >
                {stopArrivalNotice.status !== "DEPARTED" ? (
                  <>
                    <div className="stop-arrival-celebration" aria-hidden="true">
                      <div className="stop-arrival-confetti">
                        {Array.from({ length: 16 }, (_, index) => (
                          <i key={index} />
                        ))}
                      </div>
                      <div className="stop-arrival-success-icon">
                        <svg viewBox="0 0 64 64" focusable="false">
                          <path d="M14 34 27 47 51 19" />
                        </svg>
                      </div>
                    </div>
                    <div className="stop-arrival-copy">
                      <small>
                        {stopArrivalNotice.status === "DESTINATION"
                          ? "DESTINATION REACHED"
                          : "STOP REACHED"}
                      </small>
                      <strong>{stopArrivalNotice.name}</strong>
                    </div>
                  </>
                ) : (
                  <>
                    <span aria-hidden="true">↗</span>
                    <div>
                      <small>BUS DEPARTED</small>
                      <strong>{stopArrivalNotice.name}</strong>
                    </div>
                    <span aria-hidden="true">✓</span>
                  </>
                )}
              </div>
            )}

            {!navigationFollow && (
              <button
                type="button"
                onClick={() => setNavigationFollow(true)}
                style={{
                  position: "absolute",
                  right: "24px",
                  top: "98px",
                  zIndex: 1000,
                  border: 0,
                  borderRadius: "10px",
                  background: "#2563eb",
                  color: "#fff",
                  padding: "10px 14px",
                  fontWeight: 800,
                  boxShadow: "0 8px 20px rgba(37,99,235,.25)",
                }}
              >
                Resume Navigation
              </button>
            )}

            <div className="admin-style-floating-bus">
              <div className="admin-style-bus-icon">🚌</div>
              <div>
                <strong>{driverAssignment?.bus?.bus_number || "Bus not assigned"}</strong>
                <span>{gpsStatus}</span>
              </div>
              <span className={tripStatus === "IN_PROGRESS" ? "live-pill live" : "live-pill"}>
                {tripStatus === "IN_PROGRESS" ? "LIVE" : "WAITING"}
              </span>
            </div>
          </section>

          {driverOverviewOpen && (
          <aside className="admin-style-dashboard-panel driver-dashboard-overview">
            <button
              type="button"
              className="driver-overview-close"
              aria-label="Close driver overview"
              onClick={() => setDriverOverviewOpen(false)}
            >
              ×
            </button>

            <div className="admin-style-panel-heading">
              <div className="admin-style-panel-icon">🚌</div>
              <div>
                <p>SMART STUDENT BUS</p>
                <h2>Driver Dashboard</h2>
              </div>
            </div>

            <div className="admin-style-welcome">
              <p>DRIVER</p>
              <h2>Good morning, {driverAssignment?.driver?.name || "Driver"} 👋</h2>
              <span>Manage your trip and students.</span>
            </div>

            {busEta?.stops?.length > 0 && (
              <div
                className="admin-style-eta-card"
              >
                <strong>Upcoming stop estimates</strong>
                <p className="admin-style-eta-note">
                  ETA estimates; not traffic guarantees.
                </p>
                {busEta.stops.map((stop) => (
                  <div
                    key={`eta-${stop.stop_id}`}
                    className="admin-style-eta-row"
                  >
                    <span>
                      {stop.is_next ? "• " : ""}{stop.stop_name}
                    </span>
                    <strong>
                      {stop.status === "ARRIVED"
                        ? "Arrived"
                        : stop.eta_seconds == null
                          ? "Unavailable"
                          : `${Math.max(1, Math.round(stop.eta_seconds / 60))} min`}
                    </strong>
                  </div>
                ))}
                {busEta.final_destination_eta_seconds != null && (
                  <p style={{ marginBottom: 0 }}>
                    Final destination: <strong>{Math.max(1, Math.round(busEta.final_destination_eta_seconds / 60))} min</strong>
                  </p>
                )}
              </div>
            )}

            <div className="admin-style-child-card driver-bus-summary">
              <div className="admin-style-child-avatar">🚌</div>
              <div>
                <strong>{driverAssignment?.bus?.bus_number || "No bus assigned"}</strong>
                <span>{driverAssignment?.route?.route_name || "No route assigned"}</span>
                <small>Driver: {driverAssignment?.driver?.name || "Loading driver"}</small>
              </div>
              <span className="dashboard-status coming">• ASSIGNED</span>
            </div>

            <div className="admin-style-trip-buttons">
              {tripStatus !== "IN_PROGRESS" ? (
                <>
                  <label style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "10px" }}>
                    Trip type
                    <select value={driverTripType} onChange={(event) => setDriverTripType(event.target.value)} disabled={!driverAssignment?.bus?.id}>
                      <option value="PICKUP">Pickup</option>
                      <option value="DROP">Drop</option>
                    </select>
                  </label>
                  <button className="start-trip" onClick={startTrip} disabled={tripStarting}>
                    {tripStarting
                      ? "Starting trip…"
                      : `▶ Start ${driverTripType === "PICKUP" ? "Pickup" : "Drop"} Trip`}
                  </button>
                </>
              ) : (
                <>
                  <p>Active trip: <strong>{driverTripType}</strong></p>
                  <button className="stop-trip" onClick={stopTrip}>
                    ■ Stop Trip
                  </button>
                </>
              )}
              {driverAssignmentLoading && <p className="detection-status">Loading assigned bus and route…</p>}
              {!driverAssignmentLoading && !driverAssignment?.bus && (
                <div>
                  <p className="detection-status">No active bus assignment found. Ask Admin to assign a bus and route.</p>
                  <button
                    type="button"
                    className="camera-button"
                    onClick={loadDriverAssignment}
                    disabled={driverAssignmentLoading}
                  >
                    ↻ Refresh bus assignment
                  </button>
                </div>
              )}
              {!driverAssignmentLoading && driverAssignment?.bus && !driverAssignment?.route && (
                <div>
                  <p className="detection-status">Bus {driverAssignment.bus.bus_number} is assigned, but no active route is assigned. Ask Admin to assign a route before starting a trip.</p>
                  <button
                    type="button"
                    className="camera-button"
                    onClick={loadDriverAssignment}
                    disabled={driverAssignmentLoading}
                  >
                    ↻ Refresh bus assignment
                  </button>
                </div>
              )}
              {attendanceMessage && <p className="detection-status" role="status">{attendanceMessage}</p>}
            </div>

            {driverAssignment?.stops?.length > 0 && (
              <div className="admin-style-driver-students" style={{ marginTop: "12px" }}>
                <p className="section-label">Assigned Route Stops</p>
                {driverAssignment.stops.map((stop) => (
                  <div className="attendance-row" key={`route-stop-${stop.id}`}>
                    <div className="attendance-item">
                      <span className="attendance-icon">📍</span>
                      <div>
                        <strong>{stop.stop_order}. {stop.stop_name}</strong>
                        <p>{stop.stop_type || "STOP"}</p>
                      </div>
                    </div>
                    <span className="attendance-badge pending">{driverTripType === "PICKUP" ? (stop.scheduled_pickup_time || "—") : (stop.scheduled_drop_time || "—")}</span>
                  </div>
                ))}
              </div>
            )}

            <p className="admin-style-quick-title">TODAY'S STUDENTS</p>

            <div className="admin-style-student-counts">
              <div>
                <span>🟢</span>
                <strong>{travelSummary.coming}</strong>
                <small>Coming</small>
              </div>
              <div>
                <span>🔴</span>
                <strong>{travelSummary.notComing}</strong>
                <small>Not Coming</small>
              </div>
              <div>
                <span>⚪</span>
                <strong>{travelSummary.noStatus}</strong>
                <small>No Status</small>
              </div>
            </div>

            <p className="admin-style-quick-title">QUICK ACCESS</p>

            <div className="admin-style-quick-list">
              <button onClick={() => setSelectedMenu("students")}>
                <span>👥</span>
                <strong>Student Attendance</strong>
                <b>›</b>
              </button>

              <button
                onClick={() =>
                  document.querySelector(".driver-face-card")?.scrollIntoView({
                    behavior: "smooth",
                    block: "center",
                  })
                }
              >
                <span>📷</span>
                <strong>Face Recognition</strong>
                <b>›</b>
              </button>

              <button
                onClick={() =>
                  document.querySelector(".driver-gps-card")?.scrollIntoView({
                    behavior: "smooth",
                    block: "center",
                  })
                }
              >
                <span>📍</span>
                <strong>GPS / Alerts</strong>
                <b>›</b>
              </button>

              <button onClick={() => setSelectedMenu("my-profile")}>
                <span>👤</span>
                <strong>My Profile</strong>
                <b>›</b>
              </button>
            </div>

            <div className="admin-style-driver-students">
              <p className="section-label">Today's Students</p>

              {travelStudentsLoading && (
                <p className="detection-status">
                  Loading student travel status...
                </p>
              )}

              {!travelStudentsLoading &&
                todayTravelStudents.map((student) => (
                  <div
                    key={student.student_id}
                    className="attendance-row"
                  >
                    <div className="attendance-item">
                      <span className="attendance-icon">👨‍🎓</span>
                      <div>
                        <strong>{student.student_name}</strong>
                        <p>{student.student_code}</p>
                      </div>
                    </div>

                    <div style={{ display: "flex", flexDirection: "column", gap: "4px", alignItems: "flex-end" }}>
                      <span
                        className={student.status === "COMING" ? "attendance-badge present" : "attendance-badge pending"}
                      >
                        {student.status === "COMING" ? "🟢 COMING" : student.status === "NOT_COMING" ? "🔴 NOT COMING" : "⚪ NO STATUS"}
                      </span>
                      <small>Pickup: {student.pickup_status === "PICKED_UP" ? "✓ Picked up" : "Waiting"}</small>
                      <small>Drop: {student.drop_status === "DROPPED_OFF" ? "✓ Dropped off" : "Waiting"}</small>
                    </div>
                  </div>
                ))}
            </div>

            <div className="admin-style-hidden-details">
              <section className="travel-status-card driver-trip-card">
                <div>
                  <p className="section-label">Today's Trip</p>
                  <h2>Morning Pickup Trip</h2>
                  <p>
                    Trip ID: <strong>{tripId || "Not started"}</strong>
                  </p>
                  <p>
                    Status: <strong>{tripStatus}</strong>
                  </p>
                </div>
              </section>

        {/* CAMERA + RECOGNITION */}

        <section className="attendance-card driver-face-card">

          <p className="section-label">
            Face Recognition
          </p>


          <div className="camera-container">

            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className="camera-video"
            />


            {!cameraActive && (

              <div className="camera-overlay">

                <span className="camera-large-icon">
                  📷
                </span>


                <p>
                  Laptop camera is ready
                </p>

              </div>

            )}


            {cameraActive &&
              detectedFaces.map(
                (face, index) => {

                  const video =
                    videoRef.current;


                  if (
                    !video ||
                    !video.videoWidth ||
                    !video.videoHeight
                  ) {

                    return null;

                  }


                  const label =
                    face.recognized
                      ? `✓ ${face.name || "Recognized student"}${
                          face.student_code
                            ? ` (${face.student_code})`
                            : ""
                        }`
                      : "Unknown student";


                  return (

                    <div
                      key={index}
                      className={`face-box ${
                        face.recognized
                          ? "face-recognized"
                          : "face-unknown"
                      }`}
                      style={{

                        left:
                          `${(
                            face.x /
                            video.videoWidth
                          ) * 100}%`,

                        top:
                          `${(
                            face.y /
                            video.videoHeight
                          ) * 100}%`,

                        width:
                          `${(
                            face.width /
                            video.videoWidth
                          ) * 100}%`,

                        height:
                          `${(
                            face.height /
                            video.videoHeight
                          ) * 100}%`,

                      }}
                    >

                      <span className="face-label">
                        {label}
                      </span>

                    </div>

                  );

                }
              )}

          </div>


          <button
            type="button"
            className="camera-button"
            onClick={
              cameraActive
                ? stopCamera
                : startCamera
            }
          >

            {cameraActive
              ? "â¹ Stop Camera"
              : "📷 Start Camera"}

          </button>


          {cameraActive && (

            <p className="detection-status">

              {detecting
                ? `🔍 Detecting faces... (${detectedFaces.length} found)`
                : "Camera ready"}

            </p>

          )}


          {recognizedFaces.length >
            0 && (

            <div>

              {recognizedFaces.map(
                (face, index) => (

                  <p
                    key={index}
                    className="detection-status"
                  >

                    {face.recognized
                      ? `✓ ${face.name} (${face.student_code})`
                      : "âš  Unknown student"}

                  </p>

                )
              )}

            </div>

          )}


          {attendanceMessage && (

            <p className="detection-status">

              ✓ {attendanceMessage}

            </p>

          )}

        </section>


        {/* ATTENDANCE */}

        <section className="attendance-card driver-attendance-card">

          <p className="section-label">
            Attendance
          </p>


          <div className="attendance-row">

            <div className="attendance-item">

              <span className="attendance-icon">
                👤
              </span>


              <div>

                <strong>
                  Student Recognition
                </strong>


                <p>

                  {recognizedFaces.length === 0

                    ? "Waiting for a student..."

                    : recognizedFaces
                        .map(
                          (face) =>
                            face.recognized
                              ? `${face.name} (${face.student_code})`
                              : "Unknown student"
                        )
                        .join(", ")}

                </p>

              </div>

            </div>


            <span
              className={
                recognizedFaces.some(
                  (face) =>
                    face.recognized
                )
                  ? "attendance-badge present"
                  : "attendance-badge pending"
              }
            >

              {recognizedFaces.some(
                (face) =>
                  face.recognized
              )
                ? "Recognized"
                : "Waiting"}

            </span>

          </div>

        </section>


        {/* GPS */}

        <section className="attendance-card driver-gps-card">

          <p className="section-label">
            Location Tracking
          </p>


          <div className="attendance-row">

            <div className="attendance-item">

              <span className="attendance-icon">
                📍
              </span>


              <div>

                <strong>
                  Driver GPS
                </strong>


                <p>
                  {gpsStatus}
                </p>


                {driverLocation && (

                  <p>

                    Latitude:
                    {" "}
                    {driverLocation.latitude.toFixed(6)}

                    <br />

                    Longitude:
                    {" "}
                    {driverLocation.longitude.toFixed(6)}

                    <br />

                    Speed:
                    {" "}
                    {driverLocation.speed !== null
                      ? `${driverLocation.speed.toFixed(1)} km/h`
                      : "Unavailable"}

                    <br />

                    Accuracy:
                    {" "}
                    ±{Math.round(driverLocation.accuracy)} m

                  </p>

                )}

              </div>

            </div>


            <span
              className={
                gpsStatus.startsWith("GPS LIVE")
                  ? "attendance-badge present"
                  : "attendance-badge pending"
              }
            >
              {gpsStatus.startsWith("GPS LIVE")
                ? "LIVE"
                : "Waiting"}
            </span>

          </div>


          <p className="detection-status">

            {tripStatus ===
            "IN_PROGRESS"
              ? "Live device location is tracked automatically while the trip is active."
              : "Start a trip to begin live driver-location tracking."}

          </p>

        </section>



            </div>

          </aside>
          )}
        </div>

        <button
          type="button"
          className="driver-dashboard-toggle"
          aria-label={driverOverviewOpen ? "Close driver dashboard" : "Open driver dashboard"}
          aria-expanded={driverOverviewOpen}
          style={driverDashboardPosition
            ? {
                left: `${driverDashboardPosition.x}px`,
                top: `${driverDashboardPosition.y}px`,
                right: "auto",
                bottom: "auto",
              }
            : undefined}
          onPointerDown={handleDashboardPointerDown}
          onPointerMove={handleDashboardPointerMove}
          onPointerUp={handleDashboardPointerUp}
          onPointerCancel={() => {
            driverDashboardDragRef.current = null;
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              setDriverOverviewOpen((open) => !open);
            }
          }}
        >
          <span aria-hidden="true">▦</span>
          <small>Dashboard</small>
        </button>

        <nav className="admin-style-bottom-nav">
          <button
            className={!selectedMenu ? "active" : ""}
            onClick={() => {
              setSelectedMenu(null);
              setDriverOverviewOpen((open) => !open);
            }}
          >
            <span>▦</span>
            <small>Dashboard</small>
          </button>

          <button
            className={selectedMenu === "students" ? "active" : ""}
            onClick={() => setSelectedMenu("students")}
          >
            <span>👥</span>
            <small>Students</small>
          </button>

          <button
            className="admin-nav-scroll"
            onClick={() => setDriverOverviewOpen(true)}
          >
            <span>🚌</span>
            <small>Trip</small>
          </button>

          <button
            className="admin-nav-scroll"
            onClick={() => setDriverOverviewOpen(true)}
          >
            <span>📍</span>
            <small>GPS</small>
          </button>

          <button
            className={selectedMenu === "my-profile" ? "active" : ""}
            onClick={() => setSelectedMenu("my-profile")}
          >
            <span>👤</span>
            <small>Profile</small>
          </button>
        </nav>

      </main>
    );

  }


  // ============================================================
  // ADMIN DASHBOARD
  // ============================================================


  const adminMapView = getSavedMapView(
    "smart-student-admin-map-view",
    [17.288002, 76.868086],
    15
  );

  if (
    selectedRole ===
    "ADMIN_HOME"
  ) {

    return (

      <main
        className={`parent-home admin-reference-dashboard admin-clean-shell ${
          selectedMenu ? "admin-has-menu" : ""
        }`}
      >

        <header className="parent-header admin-reference-header">

          <div className="admin-reference-brand">
            <div className="admin-reference-logo">🚌</div>

            <div>
              <p className="admin-reference-brand-name">
                Smart Student Bus
              </p>

              <h1>
                Admin
              </h1>
            </div>
          </div>

          <div className="admin-reference-header-actions">

            <button
              className="admin-reference-notification"
              onClick={() => setSelectedMenu("notifications")}
              title="Notifications"
            >
              🔔
            </button>

            <button
              className="admin-reference-profile"
              onClick={() => setSelectedMenu("my-profile")}
              title="Profile"
            >
              <span className="admin-reference-avatar">
                A
              </span>

              <span>
                Admin
              </span>

              <span className="admin-reference-chevron">
                ⌄
              </span>
            </button>

          </div>

        </header>


        <aside className="admin-sidebar">

          {/* BRAND */}
          <div className="admin-sidebar-brand">

            <div className="admin-sidebar-logo">
              🚌
            </div>

            <div>
              <strong>Smart Student Bus</strong>
              <span>Administration</span>
            </div>

          </div>


          {/* WORKSPACE */}
          <div className="admin-sidebar-section">

            <p className="admin-sidebar-label">
              WORKSPACE
            </p>


            <button
              className={
                !selectedMenu
                  ? "admin-sidebar-item active"
                  : "admin-sidebar-item"
              }
              onClick={() => setSelectedMenu(null)}
            >
              <span>🏠</span>
              <span>Dashboard</span>
            </button>


            <button
              className={
                selectedMenu === "students" ||
                selectedMenu === "student-management"
                  ? "admin-sidebar-item active"
                  : "admin-sidebar-item"
              }
              onClick={() => setSelectedMenu("students")}
            >
              <span>👨‍🎓</span>
              <span>Students</span>
            </button>


            <button
              className={
                selectedMenu === "buses"
                  ? "admin-sidebar-item active"
                  : "admin-sidebar-item"
              }
              onClick={() => setSelectedMenu("buses")}
            >
              <span>🚌</span>
              <span>Buses</span>
            </button>


            <button
              className={
                selectedMenu === "drivers"
                  ? "admin-sidebar-item active"
                  : "admin-sidebar-item"
              }
              onClick={() => setSelectedMenu("drivers")}
            >
              <span>👨‍✈️</span>
              <span>Drivers</span>
            </button>


            <button
              className={
                selectedMenu === "parents"
                  ? "admin-sidebar-item active"
                  : "admin-sidebar-item"
              }
              onClick={() => setSelectedMenu("parents")}
            >
              <span>👨‍👩‍👧</span>
              <span>Parents</span>
            </button>


            <button
              className={
                selectedMenu === "stop-management"
                  ? "admin-sidebar-item active"
                  : "admin-sidebar-item"
              }
              onClick={() => setSelectedMenu("stop-management")}
            >
              <span>🗺️</span>
              <span>Routes & Stops</span>
            </button>


            <button
              className={
                selectedMenu === "live-bus-location"
                  ? "admin-sidebar-item active"
                  : "admin-sidebar-item"
              }
              onClick={() => setSelectedMenu("live-bus-location")}
            >
              <span>📍</span>
              <span>Live Bus Tracking</span>
            </button>


            <button
              className={
                selectedMenu === "attendance"
                  ? "admin-sidebar-item active"
                  : "admin-sidebar-item"
              }
              onClick={() => setSelectedMenu("attendance")}
            >
              <span>📊</span>
              <span>Attendance</span>
            </button>

          </div>


          {/* COMMUNICATION */}
          <div className="admin-sidebar-section">

            <p className="admin-sidebar-label">
              COMMUNICATION
            </p>


            <button
              className={
                selectedMenu === "notifications"
                  ? "admin-sidebar-item active"
                  : "admin-sidebar-item"
              }
              onClick={() => setSelectedMenu("notifications")}
            >
              <span>🔔</span>
              <span>Notifications</span>
            </button>


            <button
              className={
                selectedMenu === "announcements"
                  ? "admin-sidebar-item active"
                  : "admin-sidebar-item"
              }
              onClick={() => setSelectedMenu("announcements")}
            >
              <span>📢</span>
              <span>Announcements</span>
            </button>

          </div>


          {/* SYSTEM */}
          <div className="admin-sidebar-section">

            <p className="admin-sidebar-label">
              SYSTEM
            </p>


            <button
              className={
                selectedMenu === "settings"
                  ? "admin-sidebar-item active"
                  : "admin-sidebar-item"
              }
              onClick={() => setSelectedMenu("settings")}
            >
              <span>⚙️</span>
              <span>Settings</span>
            </button>


            <button
              className={
                selectedMenu === "my-profile"
                  ? "admin-sidebar-item active"
                  : "admin-sidebar-item"
              }
              onClick={() => setSelectedMenu("my-profile")}
            >
              <span>👤</span>
              <span>My Profile</span>
            </button>

          </div>


          {/* LOGOUT */}
          <div className="admin-sidebar-bottom">

            <button
              className="admin-sidebar-item admin-logout-item"
              onClick={logout}
            >
              <span>🚪</span>
              <span>Logout</span>
            </button>

          </div>

        </aside>

        <div className="admin-clean-content">

        {selectedMenu === "stop-management" && (

          <section className="attendance-card">

            <StopManagement
              routes={routes}
              token={localStorage.getItem("token")}
              onRoutesChanged={loadRoutes}
            />

          </section>

        )}


        {(selectedMenu === "student-management" ||
          selectedMenu === "students") && (

          <section className="attendance-card figma-student-page">

            <div
              className="figma-student-heading"
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: "12px",
                flexWrap: "wrap",
              }}
            >

              <div>

                <p className="section-label figma-kicker">
                  Student Transport Network
                </p>

                <h2>
                  Student intelligence
                </h2>

                <p>
                  Identity, journey assignment and live attendance status.
                </p>

              </div>


              <button
                className="camera-button"
                onClick={() => {

                  resetStudentForm();

                  setStudentFormOpen(true);

                  setFaceRegistrationOpen(false);

                }}
              >
                + Add Student
              </button>

            </div>

            <div className="adm-metric-row figma-student-metrics">
              <div className="adm-metric-card">
                <span>Student records</span>
                <strong>{students.length}</strong>
                <small>Students in the transport directory</small>
              </div>
              <div className="adm-metric-card">
                <span>Bus assignments</span>
                <strong>
                  {students.filter((student) => student.bus_id != null).length}
                </strong>
                <small>Students currently linked to a bus</small>
              </div>
              <div className="adm-metric-card">
                <span>Parent links</span>
                <strong>
                  {students.filter((student) => student.parent?.username).length}
                </strong>
                <small>Students with a linked family account</small>
              </div>
            </div>

            {studentCreateMessage && (

              <p className="detection-status">
                {studentCreateMessage}
              </p>

            )}


            {createdParentCredentials && (

              <div
                style={{
                  marginTop: "14px",
                  padding: "14px",
                  borderRadius: "12px",
                  background: "#eef7ff",
                  border: "1px solid #cfe5ff",
                }}
              >

                <strong>
                  Family account created
                </strong>

                <p style={{ margin: "8px 0 4px" }}>
                  Parent ID:
                  {" "}
                  <strong>
                    {createdParentCredentials.username}
                  </strong>
                </p>

                {(createdParentCredentials.password ||
                  createdParentCredentials.temporary_password) && (

                  <p style={{ margin: "4px 0" }}>
                    Parent Password:
                    {" "}
                    <strong>
                      {createdParentCredentials.password ||
                        createdParentCredentials.temporary_password}
                    </strong>
                  </p>

                )}

                <small>
                  Save these credentials and provide them
                  to the family. The password is shown here only
                  after it is created or changed by the Admin.
                </small>

              </div>

            )}


            {studentFormOpen && (

              <>
              {editingStudent && (
                <button
                  type="button"
                  className="crud-edit-backdrop"
                  aria-hidden="true"
                  tabIndex={-1}
                  onClick={() => {
                    setStudentFormOpen(false);
                    resetStudentForm();
                  }}
                  disabled={studentCreating}
                />
              )}
              <form
                className={editingStudent ? "crud-edit-dialog" : undefined}
                role={editingStudent ? "dialog" : undefined}
                aria-modal={editingStudent ? "true" : undefined}
                aria-labelledby={editingStudent ? "student-edit-title" : undefined}
                onSubmit={createStudent}
                style={{
                  marginTop: "18px",
                  padding: "16px",
                  borderRadius: "14px",
                  background: "#f7f9fc",
                  border: "1px solid #e4e8ef",
                }}
              >
                {editingStudent && (
                  <button
                    type="button"
                    className="crud-edit-close"
                    aria-label="Close student editor"
                    onClick={() => {
                      setStudentFormOpen(false);
                      resetStudentForm();
                    }}
                    disabled={studentCreating}
                  >
                    ×
                  </button>
                )}

                <h3 id={editingStudent ? "student-edit-title" : undefined}>
                  {editingStudent ? "Edit Student" : "Add Student"}
                </h3>

                <p>
                  {editingStudent
                    ? "Update the student name and class. Parent accounts are managed separately."
                    : "Enter the parent details and create a password for the parent account. If an existing Parent ID is used, the password will be changed for that account."}
                </p>


                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns:
                      "repeat(auto-fit, minmax(220px, 1fr))",
                    gap: "12px",
                  }}
                >

                  <label
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: "6px",
                    }}
                  >
                    Student Name

                    <input
                      type="text"
                      value={studentForm.name}
                      onChange={(event) =>
                        setStudentForm(
                          (previous) => ({
                            ...previous,
                            name: event.target.value,
                          })
                        )
                      }
                      placeholder="Enter student name"
                      required
                      autoFocus={Boolean(editingStudent)}
                    />

                  </label>

                  <label
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: "6px",
                    }}
                  >
                    Class

                    <input
                      type="text"
                      value={studentForm.class_name}
                      onChange={(event) =>
                        setStudentForm(
                          (previous) => ({
                            ...previous,
                            class_name: event.target.value,
                          })
                        )
                      }
                      placeholder="Example: 10-A"
                      required
                    />

                  </label>

                  {!editingStudent && <>

                  <label
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: "6px",
                    }}
                  >
                    Father Name

                    <input
                      type="text"
                      value={studentForm.father_name}
                      onChange={(event) =>
                        setStudentForm(
                          (previous) => ({
                            ...previous,
                            father_name: event.target.value,
                          })
                        )
                      }
                      placeholder="Optional"
                    />

                  </label>


                  <label
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: "6px",
                    }}
                  >
                    Mother Name

                    <input
                      type="text"
                      value={studentForm.mother_name}
                      onChange={(event) =>
                        setStudentForm(
                          (previous) => ({
                            ...previous,
                            mother_name: event.target.value,
                          })
                        )
                      }
                      placeholder="Optional"
                    />

                  </label>


                  <label
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: "6px",
                    }}
                  >
                    Existing Parent ID

                    <input
                      type="text"
                      value={studentForm.parent_username}
                      onChange={(event) =>
                        setStudentForm(
                          (previous) => ({
                            ...previous,
                            parent_username: event.target.value,
                          })
                        )
                      }
                      placeholder="Example: parent00001 (optional)"
                    />

                  </label>


                  <label
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: "6px",
                    }}
                  >
                    Parent Password

                    <div className="adm-password-field">
                      <input
                        type={showStudentParentPassword ? "text" : "password"}
                        value={studentForm.parent_password}
                        onChange={(event) =>
                          setStudentForm(
                            (previous) => ({
                              ...previous,
                              parent_password: event.target.value,
                            })
                          )
                        }
                        placeholder="Create password (min 6 characters)"
                        minLength={6}
                        required
                      />
                      <button
                        className="password-toggle"
                        type="button"
                        aria-label={showStudentParentPassword ? "Hide password" : "Show password"}
                        aria-pressed={showStudentParentPassword}
                        onClick={() =>
                          setShowStudentParentPassword((visible) => !visible)
                        }
                      >
                        {showStudentParentPassword ? "Hide" : "Show"}
                      </button>
                    </div>

                  </label>


                  <label
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: "6px",
                    }}
                  >
                    Parent Phone

                    <input
                      type="text"
                      value={studentForm.phone}
                      onChange={(event) =>
                        setStudentForm(
                          (previous) => ({
                            ...previous,
                            phone: event.target.value,
                          })
                        )
                      }
                      placeholder="Optional"
                    />

                  </label>


                  <label
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: "6px",
                    }}
                  >
                    Parent Email

                    <input
                      type="email"
                      value={studentForm.email}
                      onChange={(event) =>
                        setStudentForm(
                          (previous) => ({
                            ...previous,
                            email: event.target.value,
                          })
                        )
                      }
                      placeholder="Optional"
                    />

                  </label>

                </>}
                </div>


                <div
                  style={{
                    display: "flex",
                    gap: "10px",
                    marginTop: "16px",
                    flexWrap: "wrap",
                  }}
                >

                  <button
                    type="submit"
                    className="camera-button"
                    disabled={studentCreating}
                  >
                    {studentCreating
                      ? (editingStudent ? "Saving..." : "Creating...")
                      : (editingStudent ? "Save Changes" : "Create Student")}
                  </button>


                  <button
                    type="button"
                    className="camera-button"
                    onClick={() => {

                      setStudentFormOpen(false);

                      resetStudentForm();

                    }}
                    disabled={studentCreating}
                  >
                    Cancel
                  </button>

                </div>

              </form>
              </>

            )}


            <div className="figma-student-list-wrap">

              <div className="figma-student-toolbar">

                <div className="figma-student-search-wrap">
                  <span className="figma-student-search-icon" aria-hidden="true">⌕</span>
                  <input
                    type="search"
                    value={studentSearch}
                    onChange={(event) => setStudentSearch(event.target.value)}
                    placeholder="Search students, ID or parent..."
                    aria-label="Search students"
                  />
                </div>

                <label className="figma-student-filter">
                  <span>FACE</span>
                  <select
                    value={studentFaceFilter}
                    onChange={(event) => setStudentFaceFilter(event.target.value)}
                    aria-label="Filter students by face registration"
                  >
                    <option value="ALL">All</option>
                    <option value="VERIFIED">Verified</option>
                    <option value="PENDING">Pending</option>
                  </select>
                </label>

                <span className="figma-student-results">
                  {students.length} RECORDS
                </span>

              </div>

              {studentsLoading && (
                <div className="figma-student-state">
                  <span className="figma-loading-dot" aria-hidden="true"></span>
                  <div>
                    <strong>SYNCING STUDENT NETWORK</strong>
                    <p>Loading current student records...</p>
                  </div>
                </div>
              )}

              {!studentsLoading && students.length === 0 && (
                <div className="figma-student-state">
                  <strong>NO STUDENT RECORDS</strong>
                  <p>Create your first student record to populate the transport network.</p>
                </div>
              )}

              {!studentsLoading && students.length > 0 && (() => {
                const query = studentSearch.trim().toLowerCase();
                const visibleStudents = students.filter((student) => {
                  const parent = student.parent || {};
                  const parentText = [
                    parent.username,
                    parent.father_name,
                    parent.mother_name,
                  ]
                    .filter(Boolean)
                    .join(" ")
                    .toLowerCase();

                  const haystack = [
                    student.name,
                    student.student_code,
                    student.class_name,
                    student.status,
                    parentText,
                    student.bus_id,
                  ]
                    .filter((value) => value !== null && value !== undefined)
                    .join(" ")
                    .toLowerCase();

                  const matchesSearch = !query || haystack.includes(query);
                  const matchesFace =
                    studentFaceFilter === "ALL" ||
                    (studentFaceFilter === "VERIFIED" && student.has_face) ||
                    (studentFaceFilter === "PENDING" && !student.has_face);

                  return matchesSearch && matchesFace;
                });

                if (visibleStudents.length === 0) {
                  return (
                    <div className="figma-student-state">
                      <strong>NO MATCHING RECORDS</strong>
                      <p>Adjust the search or face filter and try again.</p>
                    </div>
                  );
                }

                return (
                  <div
                    className="adm-attendance-bus-grid admin-record-grid"
                    role="list"
                    aria-label="Student records"
                  >
                    {visibleStudents.map((student) => {
                      const parent = student.parent || {};
                      const parentName =
                        parent.father_name ||
                        parent.mother_name ||
                        parent.username ||
                        "Not assigned";
                      const status = student.is_active
                        ? String(student.status || "ACTIVE").toUpperCase()
                        : "INACTIVE";
                      const assignedBus = adminBuses.find(
                        (bus) => String(bus.id) === String(student.bus_id)
                      );

                      return (
                        <article
                          className="adm-attendance-bus-card admin-record-card student-record-card"
                          key={student.id}
                          role="listitem"
                        >
                          <div className="adm-attendance-bus-card-top">
                            <span>👨‍🎓 STUDENT</span>
                            <span className={`figma-status-chip ${status === "ACTIVE" ? "success" : "neutral"}`}>
                              <i aria-hidden="true"></i>
                              {status}
                            </span>
                          </div>
                          <strong className="admin-record-card-title">
                            {student.name || "Unnamed student"}
                          </strong>
                          <span className="adm-attendance-bus-route">
                            {student.student_code || `Student ID ${student.id}`}
                            {" · "}
                            {student.class_name || "Class not assigned"}
                          </span>
                          <div className="admin-record-card-details">
                            <p className="admin-record-card-detail">
                              <strong>Parent:</strong>{" "}
                              {parent.username || "Not assigned"} · {parentName}
                            </p>
                            <p className="admin-record-card-detail">
                              <strong>Assigned bus:</strong>{" "}
                              {assignedBus?.bus_number ||
                                (student.bus_id ? `Bus ID ${student.bus_id}` : "Not assigned")}
                            </p>
                            <p className="admin-record-card-detail">
                              <strong>Face:</strong>{" "}
                              {student.has_face ? "Verified" : "Registration pending"}
                            </p>
                          </div>

                          <label className="admin-record-select-label">
                            Assign bus
                            <select
                              aria-label={`Assign bus to ${student.name}`}
                              value={student.bus_id ?? ""}
                              onChange={(event) => assignStudentBus(student.id, event.target.value)}
                              disabled={!student.is_active}
                            >
                              <option value="">Unassigned</option>
                              {adminBuses.map((bus) => (
                                <option key={bus.id} value={bus.id}>{bus.bus_number}</option>
                              ))}
                            </select>
                          </label>

                          <div className="admin-record-card-actions">
                            {!student.is_active ? (
                              <button
                                type="button"
                                className="figma-row-action primary"
                                onClick={() => restoreStudent(student)}
                                title="Restore student"
                                aria-label={`Restore ${student.name}`}
                              >
                                RESTORE
                              </button>
                            ) : (
                              <>
                            <button
                              type="button"
                              className="figma-row-action primary"
                              onClick={() => {
                                setEditingStudent(student);
                                setStudentForm({
                                  name: student.name || "",
                                  class_name: student.class_name || "",
                                  father_name: "",
                                  mother_name: "",
                                  phone: "",
                                  email: "",
                                  parent_username: "",
                                  parent_password: "",
                                });
                                setStudentCreateMessage("");
                                setStudentFormOpen(true);
                                setFaceRegistrationOpen(false);
                              }}
                              title="Edit student"
                              aria-label={`Edit ${student.name}`}
                            >
                              EDIT
                            </button>

                            <button
                              type="button"
                              className="figma-row-action primary"
                              onClick={() => openFaceRegistration(student)}
                              title={student.has_face ? "Update face" : "Register face"}
                              aria-label={student.has_face ? `Update face for ${student.name}` : `Register face for ${student.name}`}
                            >
                              {student.has_face ? "FACE" : "REGISTER"}
                            </button>

                            <button
                              type="button"
                              className="figma-row-action danger"
                              onClick={() => deleteStudent(student)}
                              title="Deactivate student"
                              aria-label={`Deactivate ${student.name}`}
                            >
                              DEACTIVATE
                            </button>
                              </>
                            )}
                          </div>
                        </article>
                      );
                    })}
                  </div>
                );
              })()}

            </div>


            {faceRegistrationOpen &&
              selectedStudentId && (

              <div
                style={{
                  marginTop: "20px",
                  padding: "16px",
                  borderRadius: "14px",
                  border: "1px solid #dfe5ed",
                  background: "#f8fafc",
                }}
              >

                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: "10px",
                  }}
                >

                  <div>

                    <p className="section-label">
                      Face Registration
                    </p>

                    <h3>
                      {selectedStudentName}
                    </h3>

                    <p>
                      Student ID: {selectedStudentId}
                    </p>

                  </div>


                  <button
                    type="button"
                    className="camera-button"
                    onClick={closeFaceRegistration}
                  >
                    Close
                  </button>

                </div>


                <div className="camera-container">

                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    className="camera-video"
                  />


                  {!cameraActive && (

                    <div className="camera-overlay">

                      <span className="camera-large-icon">
                        📷
                      </span>

                      <p>
                        Start camera to register face
                      </p>

                    </div>

                  )}


                  {cameraActive &&
                    detectedFaces.map(
                      (face, index) => {

                        const video =
                          videoRef.current;

                        if (
                          !video ||
                          !video.videoWidth ||
                          !video.videoHeight
                        ) {

                          return null;

                        }

                        return (

                          <div
                            key={index}
                            className="face-box"
                            style={{
                              left:
                                `${(
                                  face.x /
                                  video.videoWidth
                                ) * 100}%`,

                              top:
                                `${(
                                  face.y /
                                  video.videoHeight
                                ) * 100}%`,

                              width:
                                `${(
                                  face.width /
                                  video.videoWidth
                                ) * 100}%`,

                              height:
                                `${(
                                  face.height /
                                  video.videoHeight
                                ) * 100}%`,
                            }}
                          >

                            <span className="face-label">
                              Face detected
                            </span>

                          </div>

                        );

                      }
                    )}

                </div>


                <button
                  className="camera-button"
                  onClick={
                    cameraActive
                      ? stopCamera
                      : startCamera
                  }
                >
                  {cameraActive
                    ? "â¹ Stop Camera"
                    : "📷 Start Camera"}
                </button>


                <button
                  className="camera-button"
                  onClick={registerStudentFace}
                  disabled={
                    registering ||
                    !cameraActive ||
                    detectedFaces.length !== 1
                  }
                >
                  {registering
                    ? "Registering..."
                    : "✓ Save Face"}
                </button>


                {registrationStatus && (

                  <p className="detection-status">
                    {registrationStatus}
                  </p>

                )}

              </div>

            )}

          </section>

        )}

        {selectedMenu && ![
          "students",
          "student-management",
          "stop-management",
        ].includes(selectedMenu) && (
          <AdminWorkspace
            selectedMenu={selectedMenu}
            token={localStorage.getItem("token")}
            busLocation={busLocation}
            busLocationStatus={busLocationStatus}
          />
        )}

        {/* SYSTEM OVERVIEW */}

        <section className="admin-dashboard-welcome admin-dashboard-only">
          <div>
            <p className="section-label">TRANSPORT NETWORK</p>
            <h2>Welcome back, Admin</h2>
            <p>Monitor your fleet and manage your student transport network.</p>
          </div>
        </section>

        <section className="bus-info-card admin-reference-summary-card admin-dashboard-only">

          <p className="section-label">
            System Overview
          </p>


          <div className="bus-info-grid">

            <div className="bus-info-item">

              <span className="bus-info-icon">
                👨‍🎓
              </span>


              <div>

                <span>
                  Students
                </span>


                <strong>
                  {adminOverview.students ?? students.length}
                </strong>

              </div>

            </div>


            <div className="bus-info-item">

              <span className="bus-info-icon">
                🚌
              </span>


              <div>

                <span>
                  Buses
                </span>


                <strong>
                  {adminOverview.buses ?? 0}
                </strong>

              </div>

            </div>


            <div className="bus-info-item">

              <span className="bus-info-icon">
                👨‍✈️
              </span>


              <div>

                <span>
                  Drivers
                </span>


                <strong>
                  {adminOverview.drivers ?? 0}
                </strong>

              </div>

            </div>


            <div className="bus-info-item">

              <span className="bus-info-icon">
                👨‍👩‍👧
              </span>


              <div>

                <span>
                  Parents
                </span>


                <strong>
                  {adminOverview.parents ?? 0}
                </strong>

              </div>

            </div>

          </div>

        </section>


        {/* LIVE BUS TRACKING */}

        <section className="map-card admin-reference-map-card admin-map-page admin-dashboard-only">

          <div className="admin-live-map-stage">

            <MapContainer
              center={adminMapView.center}
              zoom={adminMapView.zoom}
              style={{ width: "100%", height: "100%" }}
            >

              <TileLayer
                attribution="&copy; OpenStreetMap contributors"
                url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
              />

              <PersistentMapView
                storageKey="smart-student-admin-map-view"
              />

              <FitMapToPoints points={adminMapData.boundsPoints} />

              {adminMapData.routeLayers
                .filter((route) => route.points.length > 1)
                .map((route) => (
                  <Polyline
                    key={`admin-route-${route.id}`}
                    positions={route.points}
                    pathOptions={{
                      color: route.color,
                      weight: 4,
                      opacity: route.active ? 0.85 : 0.4,
                      dashArray: route.active ? undefined : "7 7",
                    }}
                  >
                    <Popup>
                      <strong>{route.name}</strong>
                      <br />
                      {route.active ? "Active route" : "Inactive route"}
                    </Popup>
                  </Polyline>
                ))}

              {adminMapData.stopPoints.map((stop) => (
                <CircleMarker
                  key={`admin-stop-${stop.latitude}-${stop.longitude}`}
                  center={[stop.latitude, stop.longitude]}
                  radius={4}
                  pathOptions={{
                    color: "#ffffff",
                    weight: 2,
                    fillColor: "#2563eb",
                    fillOpacity: 1,
                  }}
                >
                  <Popup>
                    <strong>{stop.name}</strong>
                    <br />
                    {stop.routeNames.join(", ")}
                  </Popup>
                </CircleMarker>
              ))}

              {adminMapData.liveBuses.map((bus) => (
                <Marker
                  key={`admin-bus-${bus.id}`}
                  position={[bus.latitude, bus.longitude]}
                  icon={bus.icon}
                >
                  <Tooltip direction="top" offset={[0, -16]}>
                    {bus.bus_number || `Bus ${bus.id}`}
                  </Tooltip>
                  <Popup>
                    <strong>🚌 {bus.bus_number || `Bus ${bus.id}`}</strong>
                    <br />
                    {bus.route_name || "No route assigned"}
                    <br />
                    Driver: {bus.driver_name || "Not assigned"}
                    <br />
                    Updated: {bus.recorded_at || "Unknown"}
                  </Popup>
                </Marker>
              ))}

            </MapContainer>

            <aside
              className={`admin-live-map-legend ${adminLegendOpen ? "is-open" : ""}`}
              aria-label="Live map routes and buses"
            >
              <button
                type="button"
                className="admin-live-map-legend-toggle"
                aria-expanded={adminLegendOpen}
                onClick={() => setAdminLegendOpen((open) => !open)}
              >
                <span>
                  Routes {adminMapData.routeLayers.length}
                  {" · "}
                  Buses {adminMapData.buses.length}
                </span>
                <span aria-hidden="true">{adminLegendOpen ? "−" : "+"}</span>
              </button>

              {adminLegendOpen && (
                <div className="admin-live-map-legend-content">
                  <div className="admin-live-map-legend-section">
                    <strong>ROUTES ({adminMapData.routeLayers.length})</strong>
                    {adminMapData.routeLayers.length ? (
                      adminMapData.routeLayers.map((route) => (
                        <div className="admin-live-map-legend-row" key={`legend-route-${route.id}`}>
                          <i
                            className="admin-live-map-route-swatch"
                            style={{
                              borderTopColor: route.color,
                              borderTopStyle:
                                route.points.length > 1 && route.active
                                  ? "solid"
                                  : "dashed",
                            }}
                          />
                          <span title={route.name}>{route.name}</span>
                          <small>
                            {route.stopCount > 1 && route.points.length > 1
                              ? route.active ? "ACTIVE" : "INACTIVE"
                              : route.stopCount > 1
                                ? "ROAD ROUTE UNAVAILABLE"
                                : route.stopCount === 1 ? "1 STOP" : "NO STOPS"}
                          </small>
                        </div>
                      ))
                    ) : (
                      <p>No routes available.</p>
                    )}
                  </div>

                  <div className="admin-live-map-legend-section">
                    <strong>BUSES ({adminMapData.buses.length})</strong>
                    {adminMapData.buses.length ? (
                      adminMapData.buses.map((bus) => {
                        const isLive = adminMapData.liveBuses.some(
                          (liveBus) => String(liveBus.id) === String(bus.id)
                        );
                        return (
                          <div className="admin-live-map-legend-row" key={`legend-bus-${bus.id}`}>
                            <span
                              className={`admin-live-map-bus-status ${isLive ? "is-live" : ""}`}
                              style={{ "--bus-route-color": bus.routeColor }}
                              aria-hidden="true"
                            />
                            <span title={bus.bus_number}>
                              {bus.bus_number || `Bus ${bus.id}`}
                            </span>
                            <small>{isLive ? "LIVE" : "OFFLINE"}</small>
                          </div>
                        );
                      })
                    ) : (
                      <p>No buses available.</p>
                    )}
                  </div>
                </div>
              )}
            </aside>

          </div>


          <div
            style={{
              padding: "14px 16px",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "12px",
            }}
          >

            <div>

              <strong>
                🚌 Fleet tracking
              </strong>


              <p
                style={{
                  margin: "4px 0 0",
                }}
              >
                {adminMapData.liveBuses.length} of {adminBuses.length} buses reporting
                {" • "}
                {adminMapData.mappedRouteCount} routes mapped
                {adminRouteFailures > 0 &&
                  ` • ${adminRouteFailures} road route${adminRouteFailures === 1 ? "" : "s"} unavailable`}
              </p>

            </div>


            <span
              className={
                adminMapData.liveBuses.length
                  ? "attendance-badge present"
                  : "attendance-badge pending"
              }
            >
              {adminMapData.liveBuses.length ? "LIVE" : "OFFLINE"}
            </span>

          </div>

        </section>


        {/* ADMIN ACTIONS */}

        <div className="parent-actions admin-reference-quick-access admin-dashboard-only">

          <button
            className="action-card"
            onClick={() => {

              setSelectedMenu(
                "student-management"
              );

              loadStudents();

            }}
          >

            <span>
              👨‍🎓
            </span>


            <div>

              <strong>
                Students
              </strong>


              <p>
                Manage students
              </p>

            </div>

          </button>


          <button className="action-card">

            <span>
              🚌
            </span>


            <div>

              <strong>
                Buses
              </strong>


              <p>
                Manage buses
              </p>

            </div>

          </button>


          <button className="action-card">

            <span>
              👨‍✈️
            </span>


            <div>

              <strong>
                Drivers
              </strong>


              <p>
                Manage drivers
              </p>

            </div>

          </button>


          <button className="action-card">

            <span>
              🗺️
            </span>


            <div>

              <strong>
                Routes & Stops
              </strong>


              <p>
                Manage routes and stops
              </p>

            </div>

          </button>


          <button className="action-card">

            <span>
              📊
            </span>


            <div>

              <strong>
                Attendance Reports
              </strong>


              <p>
                View attendance
              </p>

            </div>

          </button>


          <button className="action-card">

            <span>
              🔔
            </span>


            <div>

              <strong>
                Notifications
              </strong>


              <p>
                Manage notifications
              </p>

            </div>

          </button>

        </div>

        </div>

      </main>

    );

  }


  return null;

}


export default App;
