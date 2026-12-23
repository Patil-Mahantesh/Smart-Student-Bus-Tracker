import { useEffect, useMemo, useState } from "react";
import {
  MapContainer,
  Marker,
  Popup,
  Polyline,
  TileLayer,
} from "react-leaflet";
import {
  fetchOsrmRoute,
  osrmRouteToLeafletPositions,
} from "./roadRouting";

const API_BASE = (
  import.meta.env.VITE_API_BASE_URL ||
  "http://127.0.0.1:5000"
).replace(/\/+$/, "");

async function adminRequest(path, token, options = {}) {
  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {}),
    },
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(
      data.message ||
        data.error ||
        `Request failed (${response.status})`
    );
  }

  return data;
}

function formatDateInput(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(
    2,
    "0"
  )}-${String(date.getDate()).padStart(2, "0")}`;
}

function getWeekStartDate(date = new Date()) {
  const monday = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate()
  );
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  return formatDateInput(monday);
}

function getWeekEndDate(startDateValue) {
  const endDate = new Date(`${startDateValue}T00:00:00`);
  if (Number.isNaN(endDate.getTime())) return "";
  endDate.setDate(endDate.getDate() + 6);
  return formatDateInput(endDate);
}

function csvCell(value) {
  const text = value == null ? "" : String(value);
  const safeText = /^[\s]*[=+\-@]/.test(text)
    ? `'${text}`
    : text;

  return `"${safeText.replace(/"/g, '""')}"`;
}

function readSavedUser() {
  try {
    return JSON.parse(localStorage.getItem("user") || "{}");
  } catch {
    return {};
  }
}

const PAGE_META = {
  buses: {
    eyebrow: "FLEET OPERATIONS",
    title: "Bus management",
    description:
      "Register buses, assign each bus a route and driver, and monitor the fleet.",
    icon: "🚌",
  },

  drivers: {
    eyebrow: "PEOPLE & ASSIGNMENTS",
    title: "Driver management",
    description:
      "Create driver accounts and review current bus assignments.",
    icon: "👨‍✈️",
  },

  parents: {
    eyebrow: "FAMILY ACCOUNTS",
    title: "Parent management",
    description:
      "Review family accounts and the children linked to each account.",
    icon: "👨‍👩‍👧",
  },

  "live-bus-location": {
    eyebrow: "LIVE OPERATIONS",
    title: "Live bus tracking",
    description:
      "Monitor the latest GPS position of every bus and view its assigned route.",
    icon: "📍",
  },

  attendance: {
    eyebrow: "STUDENT SAFETY",
    title: "Attendance records",
    description:
      "Review recorded pickup and drop attendance for a selected date.",
    icon: "📊",
  },

  notifications: {
    eyebrow: "COMMUNICATION CENTRE",
    title: "Notifications",
    description:
      "Review notification events recorded for parent accounts.",
    icon: "🔔",
  },

  announcements: {
    eyebrow: "COMMUNICATION CENTRE",
    title: "Announcements",
    description:
      "Publish a message for linked families and keep a record of notices.",
    icon: "📢",
  },

  settings: {
    eyebrow: "SYSTEM PREFERENCES",
    title: "Settings",
    description:
      "Manage display preferences for this browser.",
    icon: "⚙️",
  },

  "my-profile": {
    eyebrow: "ACCOUNT",
    title: "Admin profile",
    description:
      "Review the account currently signed in to the administration panel.",
    icon: "👤",
  },
};

function Notice({ kind = "info", children }) {
  if (!children) return null;

  return (
    <div
      className={`adm-notice adm-notice-${kind}`}
      role="status"
    >
      {children}
    </div>
  );
}

function EmptyState({ title, detail }) {
  return (
    <div className="adm-empty-state">
      <span className="adm-empty-icon">⌕</span>
      <strong>{title}</strong>
      <p>{detail}</p>
    </div>
  );
}

function Table({
  headers,
  children,
  emptyTitle,
  emptyDetail,
  isEmpty,
}) {
  if (isEmpty) {
    return (
      <EmptyState
        title={emptyTitle || "No records yet"}
        detail={
          emptyDetail ||
          "Records will appear here when available."
        }
      />
    );
  }

  return (
    <div className="adm-table-scroll">
      <table className="adm-table">
        <thead>
          <tr>
            {headers.map((header) => (
              <th key={header}>{header}</th>
            ))}
          </tr>
        </thead>

        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

function StatusChip({
  children,
  variant = "neutral",
}) {
  return (
    <span className={`adm-status-chip adm-status-${variant}`}>
      {children}
    </span>
  );
}

// Accept the route-stop shapes returned by the route management APIs.
// Stops are sorted in route order so the map draws the route in travel order.
function getRouteCoordinates(route, allStops = []) {
  const linkedStops = allStops.filter(
    (stop) => String(stop.route_id) === String(route?.id)
  );
  const routeStops = linkedStops.length
    ? linkedStops
    : (route?.stops ||
      route?.route_stops ||
      route?.routeStops ||
      route?.points ||
      route?.coordinates ||
      []);

  if (!Array.isArray(routeStops)) return [];

  return routeStops
    .map((stop, index) => ({
      order: Number(
        stop?.stop_order ??
        stop?.sequence ??
        stop?.order ??
        stop?.position ??
        index
      ),
      latitude: Number(
        stop?.latitude ?? stop?.lat ?? stop?.stop_latitude
      ),
      longitude: Number(
        stop?.longitude ?? stop?.lng ?? stop?.lon ?? stop?.stop_longitude
      ),
    }))
    .filter(
      (stop) =>
        Number.isFinite(stop.latitude) &&
        Number.isFinite(stop.longitude) &&
        Math.abs(stop.latitude) <= 90 &&
        Math.abs(stop.longitude) <= 180
    )
    .sort((a, b) => a.order - b.order)
    .map((stop) => [stop.latitude, stop.longitude]);
}

function getBusRouteId(bus) {
  return bus?.route_id ?? bus?.assigned_route_id ?? bus?.route?.id ?? null;
}

export default function AdminWorkspace({
  selectedMenu,
  token,
  busLocation,
  busLocationStatus,
}) {
  const page = PAGE_META[selectedMenu];

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [buses, setBuses] = useState([]);
  const [drivers, setDrivers] = useState([]);
  const [routes, setRoutes] = useState([]);
  const [stops, setStops] = useState([]);
  const [routeGeometries, setRouteGeometries] = useState({});
  const [parents, setParents] = useState([]);
  const [attendance, setAttendance] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [announcements, setAnnouncements] = useState([]);

  const [profile, setProfile] = useState(readSavedUser);

  const [query, setQuery] = useState("");
  const [reloadVersion, setReloadVersion] = useState(0);

  const [attendanceDate, setAttendanceDate] = useState(() => {
    const now = new Date();

    return `${now.getFullYear()}-${String(
      now.getMonth() + 1
    ).padStart(2, "0")}-${String(now.getDate()).padStart(
      2,
      "0"
    )}`;
  });
  const [reportWeekStart, setReportWeekStart] = useState(
    () => getWeekStartDate()
  );
  const [reportBusId, setReportBusId] = useState("all");
  const [reportExportLoading, setReportExportLoading] = useState(false);

  const [settings, setSettings] = useState(() => {
    try {
      return JSON.parse(
        localStorage.getItem("smart-bus-admin-preferences") ||
          "{}"
      );
    } catch {
      return {};
    }
  });

  const [busFormOpen, setBusFormOpen] = useState(false);
  const [driverFormOpen, setDriverFormOpen] = useState(false);
  const [parentFormOpen, setParentFormOpen] = useState(false);
  const [showDriverPassword, setShowDriverPassword] = useState(false);
  const [showParentPassword, setShowParentPassword] = useState(false);
  const [announcementFormOpen, setAnnouncementFormOpen] =
    useState(false);
  const [editingBus, setEditingBus] = useState(null);
  const [editingDriver, setEditingDriver] = useState(null);
  const [editingParent, setEditingParent] = useState(null);
  const [editingAnnouncement, setEditingAnnouncement] = useState(null);

  const [selectedBusId, setSelectedBusId] = useState("");
  const [selectedAttendanceBus, setSelectedAttendanceBus] =
    useState(null);

  const [busLocationDetails, setBusLocationDetails] =
    useState(busLocation || null);

  // LOAD DATA FOR THE SELECTED ADMIN PAGE

  useEffect(() => {
    setError("");
    setNotice("");
    setQuery("");

    if (!page) return;

    let cancelled = false;

    const load = async () => {
      setLoading(true);

      try {
        switch (selectedMenu) {
          case "buses": {
            const [busData, driverData, routeData] = await Promise.all([
              adminRequest("/api/admin/buses?include_inactive=1", token),
              adminRequest("/api/admin/drivers", token),
              adminRequest("/api/admin/routes", token),
            ]);

            if (cancelled) return;

            setBuses(busData.buses || []);
            setDrivers(driverData.drivers || []);
            setRoutes(routeData.routes || []);

            break;
          }

          case "drivers": {
            const data = await adminRequest(
              "/api/admin/drivers",
              token
            );

            if (!cancelled) {
              setDrivers(data.drivers || []);
            }

            break;
          }

          case "parents": {
            const data = await adminRequest(
              "/api/admin/parents",
              token
            );

            if (!cancelled) {
              setParents(data.parents || []);
            }

            break;
          }

          case "live-bus-location": {
            const [data, routeData, stopData] = await Promise.all([
              adminRequest("/api/admin/buses", token),
              adminRequest("/api/admin/routes", token),
              adminRequest("/api/stops", token),
            ]);

            if (cancelled) return;

            const list = data.buses || [];

            setBuses(list);
            setRoutes(routeData.routes || []);
            setStops(stopData.stops || []);

            const preferred =
              list.find((bus) => String(bus.id) === String(selectedBusId)) ||
              list[0];

            if (preferred) {
              setSelectedBusId(String(preferred.id));
              setBusLocationDetails(preferred);
            } else if (!cancelled) {
              setSelectedBusId("");
              setBusLocationDetails(null);
            }

            break;
          }

          case "attendance": {
            const [data, busData] = await Promise.all([
              adminRequest(
                `/api/admin/attendance?date=${encodeURIComponent(
                  attendanceDate
                )}`,
                token
              ),
              adminRequest("/api/admin/buses?include_inactive=1", token),
            ]);

            if (!cancelled) {
              setAttendance(data.attendance || []);
              setBuses(busData.buses || []);
            }

            break;
          }

          case "notifications": {
            const data = await adminRequest(
              "/api/admin/notifications",
              token
            );

            if (!cancelled) {
              setNotifications(data.notifications || []);
            }

            break;
          }

          case "announcements": {
            const data = await adminRequest(
              "/api/admin/announcements?include_inactive=1",
              token
            );

            if (!cancelled) {
              setAnnouncements(data.announcements || []);
            }

            break;
          }

          case "my-profile": {
            try {
              const data = await adminRequest(
                "/api/admin/profile",
                token
              );

              if (!cancelled) {
                setProfile(data.profile || readSavedUser());
              }
            } catch {
              if (!cancelled) {
                setProfile(readSavedUser());
              }
            }

            break;
          }

          case "settings":
            break;

          default:
            break;
        }
      } catch (requestError) {
        if (!cancelled) {
          setError(
            requestError.message ||
              "Could not load this section."
          );
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    load();

    return () => {
      cancelled = true;
    };
  }, [
    selectedMenu,
    token,
    reloadVersion,
    attendanceDate,
  ]);

  useEffect(() => {
    if (
      selectedMenu !== "live-bus-location" ||
      !routes.length ||
      !stops.length
    ) {
      return undefined;
    }

    const controller = new AbortController();
    const loadRouteGeometries = async () => {
      const entries = await Promise.all(
        routes.map(async (route) => {
          const points = getRouteCoordinates(route, stops).map(
            ([latitude, longitude]) => ({ latitude, longitude })
          );
          if (points.length < 2) return [String(route.id), []];

          try {
            const roadRoute = await fetchOsrmRoute(points, {
              signal: controller.signal,
            });
            const positions = osrmRouteToLeafletPositions(roadRoute);
            if (positions.length < 2) {
              throw new Error("The routing service returned an empty route.");
            }
            return [String(route.id), positions];
          } catch (routeError) {
            if (routeError.name === "AbortError") throw routeError;
            console.error(
              `Unable to load road route for ${route.route_name || route.id}:`,
              routeError
            );
            return [String(route.id), []];
          }
        })
      );

      setRouteGeometries(Object.fromEntries(entries));
    };

    loadRouteGeometries().catch((routeError) => {
      if (routeError.name !== "AbortError") {
        console.error("Unable to load admin bus-map road routes:", routeError);
      }
    });

    return () => controller.abort();
  }, [routes, selectedMenu, stops]);

  // KEEP THE SHARED BUS LOCATION UPDATED

  useEffect(() => {
    if (busLocation) setBusLocationDetails(busLocation);
  }, [busLocation]);

  // REFRESH ALL ACTIVE BUS LOCATIONS EVERY 10 SECONDS
  // The Admin map receives one live coordinate set per bus.
  useEffect(() => {
    if (selectedMenu !== "live-bus-location" || !token) {
      return;
    }

    let cancelled = false;

    const refreshFleet = async () => {
      try {
        const [data, routeData, stopData] = await Promise.all([
          adminRequest("/api/admin/buses", token),
          adminRequest("/api/admin/routes", token),
          adminRequest("/api/stops", token),
        ]);
        if (cancelled) return;

        const list = data.buses || [];
        setBuses(list);
        setRoutes(routeData.routes || []);
        setStops(stopData.stops || []);

        const selected =
          list.find((bus) => String(bus.id) === String(selectedBusId)) ||
          list[0] || null;

        if (selected) {
          setSelectedBusId(String(selected.id));
          setBusLocationDetails(selected);
        } else {
          setBusLocationDetails(null);
        }
      } catch (requestError) {
        if (!cancelled) {
          setError(requestError.message || "Unable to refresh fleet locations.");
        }
      }
    };

    refreshFleet();
    const timer = window.setInterval(refreshFleet, 10000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [selectedMenu, selectedBusId, token]);

  // SEARCH FILTERS

  const matchingBuses = useMemo(() => {
    const text = query.trim().toLowerCase();

    if (!text) return buses;

    return buses.filter((bus) =>
      [
        bus.bus_number,
        bus.registration_number,
        bus.driver_name,
        bus.route_name,
        bus.status,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(text)
    );
  }, [buses, query]);

  const matchingDrivers = useMemo(() => {
    const text = query.trim().toLowerCase();

    if (!text) return drivers;

    return drivers.filter((driver) =>
      [
        driver.name,
        driver.username,
        driver.phone,
        driver.license_number,
        driver.bus_number,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(text)
    );
  }, [drivers, query]);

  const matchingParents = useMemo(() => {
    const text = query.trim().toLowerCase();

    if (!text) return parents;

    return parents.filter((parent) =>
      [
        parent.name,
        parent.username,
        parent.father_name,
        parent.mother_name,
        parent.email,
        parent.phone,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(text)
    );
  }, [parents, query]);

  const matchingAttendance = useMemo(() => {
    const text = query.trim().toLowerCase();

    if (!text) return attendance;

    return attendance.filter((record) =>
      [
        record.student_name,
        record.student_code,
        record.class_name,
        record.bus_number,
        record.registration_number,
        record.route_name,
        record.driver_name,
        record.status,
        record.attendance_type,
        record.method,
        record.pickup_stop_name,
        record.drop_stop_name,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(text)
    );
  }, [attendance, query]);

  const attendanceBusGroups = useMemo(() => {
    const groups = buses.map((bus) => ({
      key: `bus-${bus.id}`,
      label:
        bus.bus_number ||
        bus.registration_number ||
        `Bus ${bus.id}`,
      bus,
      records: [],
    }));
    const groupByBusId = new Map(
      groups.map((group) => [String(group.bus.id), group])
    );
    const groupByBusLabel = new Map();

    groups.forEach((group) => {
      [group.bus.bus_number, group.bus.registration_number]
        .filter(Boolean)
        .forEach((label) => {
          groupByBusLabel.set(String(label).trim().toLowerCase(), group);
        });
    });

    const otherGroups = new Map();
    const unassignedGroup = {
      key: "unassigned",
      label: "Unassigned bus",
      bus: null,
      records: [],
    };

    matchingAttendance.forEach((record) => {
      const busId = record.bus_id == null
        ? null
        : String(record.bus_id);
      const busLabel = String(record.bus_number || "").trim();
      const normalizedLabel = busLabel.toLowerCase();
      let group = busId
        ? groupByBusId.get(busId)
        : null;

      if (!group && normalizedLabel) {
        group = groupByBusLabel.get(normalizedLabel);
      }

      if (!group && !busId && !normalizedLabel) {
        group = unassignedGroup;
      }

      if (!group && normalizedLabel) {
        group = otherGroups.get(normalizedLabel);
        if (!group) {
          group = {
            key: `recorded-bus-${normalizedLabel}`,
            label: busLabel,
            bus: {
              driver_name: record.driver_name,
              route_name: record.route_name,
            },
            records: [],
          };
          otherGroups.set(normalizedLabel, group);
        }
      }

      group.records.push(record);
    });

    const allGroups = [...groups, ...otherGroups.values()];
    if (unassignedGroup.records.length) {
      allGroups.push(unassignedGroup);
    }

    return allGroups.sort((first, second) =>
      first.label.localeCompare(second.label, undefined, {
        numeric: true,
        sensitivity: "base",
      })
    );
  }, [buses, matchingAttendance]);

  const matchingNotifications = useMemo(() => {
    const text = query.trim().toLowerCase();

    if (!text) return notifications;

    return notifications.filter((item) =>
      [
        item.title,
        item.message,
        item.parent_name,
        item.student_name,
        item.type,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(text)
    );
  }, [notifications, query]);

  const matchingAnnouncements = useMemo(() => {
    const text = query.trim().toLowerCase();

    if (!text) return announcements;

    return announcements.filter((item) =>
      [
        item.title,
        item.description,
        item.message,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(text)
    );
  }, [announcements, query]);

  // COMMON FORM SUBMISSION

  const submitWithForm = async (
    event,
    endpoint,
    onSuccess,
    transform,
    method = "POST"
  ) => {
    event.preventDefault();

    setError("");
    setNotice("");

    const form = event.currentTarget;
    const formData = new FormData(form);
    const values = Object.fromEntries(formData.entries());

    const payload = transform
      ? transform(values)
      : values;

    try {
      const data = await adminRequest(endpoint, token, {
        method,
        body: JSON.stringify(payload),
      });

      setNotice(data.message || "Saved successfully.");

      form.reset();

      onSuccess?.(data);

      setReloadVersion((value) => value + 1);
    } catch (requestError) {
      setError(
        requestError.message ||
          "Unable to save this record."
      );
    }
  };

  const deleteRecord = async (endpoint, label, onSuccess) => {
    if (!window.confirm(
      `${label}\n\nThis will deactivate or remove the record while preserving linked history. Continue?`
    )) {
      return;
    }

    setError("");
    setNotice("");

    try {
      const data = await adminRequest(endpoint, token, {
        method: "DELETE",
      });
      setNotice(data.message || "Record updated successfully.");
      onSuccess?.();
      setReloadVersion((value) => value + 1);
    } catch (requestError) {
      setError(requestError.message || "Unable to update this record.");
    }
  };

  const setRecordActive = async (
    endpoint,
    isActive,
    method = "PUT",
    extra = {}
  ) => {
    setError("");
    setNotice("");
    try {
      const data = await adminRequest(endpoint, token, {
        method,
        body: JSON.stringify({
          is_active: isActive ? 1 : 0,
          ...extra,
        }),
      });
      setNotice(data.message || (isActive ? "Account restored." : "Account deactivated."));
      setReloadVersion((value) => value + 1);
    } catch (requestError) {
      setError(requestError.message || "Unable to update account status.");
    }
  };

  // ASSIGN DRIVER TO BUS

  const assignDriver = async (event, busId) => {
    event.preventDefault();

    setError("");
    setNotice("");

    const driverId = new FormData(
      event.currentTarget
    ).get("driver_id");

    if (!driverId) {
      setError("Select a driver before assigning the bus.");
      return;
    }

    try {
      const data = await adminRequest(
        `/api/buses/${busId}/assign-driver`,
        token,
        {
          method: "POST",
          body: JSON.stringify({
            driver_id: Number(driverId),
          }),
        }
      );

      setNotice(
        data.message || "Driver assignment saved."
      );

      setReloadVersion((value) => value + 1);
    } catch (requestError) {
      setError(
        requestError.message ||
          "Unable to assign this driver."
      );
    }
  };

  // ASSIGN ROUTE TO BUS
  const assignRoute = async (event, busId) => {
    event.preventDefault();
    setError("");
    setNotice("");

    const routeId = new FormData(event.currentTarget).get("route_id");
    if (!routeId) {
      setError("Select a route before assigning the bus.");
      return;
    }

    try {
      await adminRequest(`/api/buses/${busId}`, token, {
        method: "PATCH",
        body: JSON.stringify({ route_id: Number(routeId) }),
      });
      setNotice("Route assigned to bus successfully.");
      setReloadVersion((value) => value + 1);
    } catch (requestError) {
      setError(requestError.message || "Unable to assign this route.");
    }
  };

  const exportWeeklyAttendance = async () => {
    setError("");
    setNotice("");
    setReportExportLoading(true);

    try {
      const startDate = new Date(`${reportWeekStart}T00:00:00`);
      if (Number.isNaN(startDate.getTime())) {
        throw new Error("Choose a valid week to export.");
      }

      const endDate = new Date(startDate);
      endDate.setDate(endDate.getDate() + 6);
      const endDateValue = formatDateInput(endDate);
      const selectedBus = reportBusId === "all"
        ? null
        : buses.find((bus) => String(bus.id) === reportBusId);

      if (reportBusId !== "all" && !selectedBus) {
        throw new Error("The selected bus is no longer available.");
      }

      const result = await adminRequest(
        `/api/admin/attendance?start_date=${encodeURIComponent(
          reportWeekStart
        )}&end_date=${encodeURIComponent(endDateValue)}`,
        token
      );

      if (!Array.isArray(result.attendance)) {
        throw new Error("The attendance report response was invalid.");
      }
      if (
        result.start_date !== reportWeekStart ||
        result.end_date !== endDateValue
      ) {
        throw new Error(
          "The attendance API does not support weekly reports yet. Restart or update the backend, then try again."
        );
      }

      const selectedBusLabels = new Set(
        [
          selectedBus?.bus_number,
          selectedBus?.registration_number,
        ]
          .filter(Boolean)
          .map((label) => String(label).trim().toLowerCase())
      );
      const records = result.attendance
        .filter((record) => {
          if (!selectedBus) return true;
          if (record.bus_id != null) {
            return String(record.bus_id) === String(selectedBus.id);
          }
          return selectedBusLabels.has(
            String(
              record.bus_number ||
                record.registration_number ||
                ""
            )
              .trim()
              .toLowerCase()
          );
        })
        .sort((first, second) => {
          const firstDate = String(
            first.attendance_date || first.recognized_at || ""
          ).slice(0, 10);
          const secondDate = String(
            second.attendance_date || second.recognized_at || ""
          ).slice(0, 10);

          return (
            firstDate.localeCompare(secondDate) ||
            String(first.bus_number || "").localeCompare(
              String(second.bus_number || ""),
              undefined,
              { numeric: true, sensitivity: "base" }
            ) ||
            String(first.student_name || "").localeCompare(
              String(second.student_name || ""),
              undefined,
              { sensitivity: "base" }
            ) ||
            String(first.attendance_type || "").localeCompare(
              String(second.attendance_type || "")
            )
          );
        });

      const headers = [
        "Attendance Date",
        "Day",
        "Bus",
        "Registration",
        "Route",
        "Driver",
        "Student ID",
        "Student Name",
        "Class",
        "Attendance Type",
        "Status",
        "Recorded Time",
        "Pickup Stop",
        "Drop Stop",
        "Method",
        "Confidence (%)",
      ];
      const rows = records.map((record) => {
        const attendanceDate = String(
          record.attendance_date ||
            record.recognized_at ||
            record.recorded_at ||
            ""
        ).slice(0, 10);
        const parsedDate = new Date(`${attendanceDate}T00:00:00`);

        return [
          attendanceDate,
          Number.isNaN(parsedDate.getTime())
            ? ""
            : parsedDate.toLocaleDateString(undefined, {
                weekday: "long",
              }),
          record.bus_number || "Unassigned bus",
          record.registration_number,
          record.route_name,
          record.driver_name,
          record.student_code || record.student_id,
          record.student_name,
          record.class_name,
          record.attendance_type,
          record.status,
          record.recognized_at || record.recorded_at,
          record.pickup_stop_name,
          record.drop_stop_name,
          record.method,
          record.confidence == null
            ? ""
            : Math.round(Number(record.confidence) * 100),
        ];
      });

      const csv = `\uFEFF${[
        headers,
        ...rows,
      ]
        .map((row) => row.map(csvCell).join(","))
        .join("\r\n")}`;
      const file = new Blob([csv], {
        type: "text/csv;charset=utf-8",
      });
      const objectUrl = URL.createObjectURL(file);
      const link = document.createElement("a");
      const busLabel = selectedBus
        ? selectedBus.bus_number ||
          selectedBus.registration_number ||
          `bus-${selectedBus.id}`
        : "all-buses";
      const fileBusLabel =
        String(busLabel)
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "") || "bus";

      link.href = objectUrl;
      link.download =
        `attendance-${fileBusLabel}-${reportWeekStart}-to-${endDateValue}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);

      setNotice(
        records.length
          ? `Exported ${records.length} attendance records for ${busLabel}.`
          : `No records were found for ${busLabel}; an empty report was downloaded.`
      );
    } catch (requestError) {
      setError(
        requestError.message || "Unable to export weekly attendance."
      );
    } finally {
      setReportExportLoading(false);
    }
  };

  // SAVE ADMIN DISPLAY PREFERENCES

  const saveSettings = (next) => {
    setSettings(next);

    localStorage.setItem(
      "smart-bus-admin-preferences",
      JSON.stringify(next)
    );

    setNotice("Preferences saved in this browser.");
  };

  if (!page) return null;

  const mapLocation =
    busLocationDetails &&
    Number.isFinite(Number(busLocationDetails.latitude)) &&
    Number.isFinite(Number(busLocationDetails.longitude))
      ? [
          Number(busLocationDetails.latitude),
          Number(busLocationDetails.longitude),
        ]
      : [17.288002, 76.868086];

  return (
    <section
      className={`admin-module-page${
        settings.compactTables
          ? " adm-compact-tables"
          : ""
      }${
        settings.reduceMotion
          ? " adm-reduced-motion"
          : ""
      }`}
    >
      {/* PAGE HEADER */}

      <div className="admin-module-header">
        <div className="admin-module-heading-copy">
          <p className="admin-module-eyebrow">
            {page.eyebrow}
          </p>

          <h2>
            <span className="admin-module-title-icon">
              {page.icon}
            </span>
            {page.title}
          </h2>

          <p>{page.description}</p>
        </div>

        <div className="admin-module-header-actions">
          {[
            "buses",
            "drivers",
            "parents",
            "announcements",
          ].includes(selectedMenu) && (
            <button
              type="button"
              className="adm-button adm-button-primary"
              onClick={() => {
                setBusFormOpen(
                  selectedMenu === "buses"
                    ? !busFormOpen
                    : false
                );
                if (selectedMenu === "buses") setEditingBus(null);

                setDriverFormOpen(
                  selectedMenu === "drivers"
                    ? !driverFormOpen
                    : false
                );
                if (selectedMenu === "drivers") setEditingDriver(null);

                setParentFormOpen(
                  selectedMenu === "parents"
                    ? !parentFormOpen
                    : false
                );
                if (selectedMenu === "parents") setEditingParent(null);

                setAnnouncementFormOpen(
                  selectedMenu === "announcements"
                    ? !announcementFormOpen
                    : false
                );
                if (selectedMenu === "announcements") {
                  setEditingAnnouncement(null);
                }

                setError("");
                setNotice("");
              }}
            >
              {(
                (selectedMenu === "buses" && busFormOpen) ||
                (selectedMenu === "drivers" && driverFormOpen) ||
                (selectedMenu === "parents" && parentFormOpen) ||
                (
                  selectedMenu === "announcements" &&
                  announcementFormOpen
                )
              )
                ? "Close form"
                : selectedMenu === "buses"
                  ? "+ Add Bus"
                  : selectedMenu === "drivers"
                    ? "+ Add Driver"
                    : selectedMenu === "parents"
                      ? "+ Add Parent"
                      : "+ New Announcement"}
            </button>
          )}

          <button
            type="button"
            className="adm-button adm-button-secondary"
            onClick={() =>
              setReloadVersion((value) => value + 1)
            }
            disabled={loading}
          >
            ↻ Refresh
          </button>
        </div>
      </div>

      <Notice kind="success">{notice}</Notice>
      <Notice kind="error">{error}</Notice>

      {loading && (
        <div className="adm-loading">
          <span className="adm-spinner" />
          Loading {page.title.toLowerCase()}…
        </div>
      )}

      {/* BUS MANAGEMENT */}

      {selectedMenu === "buses" && (
        <>
          {busFormOpen && (
            <>
            {editingBus && (
              <button
                type="button"
                className="crud-edit-backdrop"
                aria-hidden="true"
                tabIndex={-1}
                onClick={() => {
                  setBusFormOpen(false);
                  setEditingBus(null);
                }}
              />
            )}
            <form
              className={`adm-card adm-form-card${editingBus ? " crud-edit-dialog" : ""}`}
              role={editingBus ? "dialog" : undefined}
              aria-modal={editingBus ? "true" : undefined}
              aria-labelledby={editingBus ? "bus-edit-title" : undefined}
              onSubmit={(event) =>
                submitWithForm(
                  event,
                  editingBus ? `/api/buses/${editingBus.id}` : "/api/buses",
                  () => {
                    setBusFormOpen(false);
                    setEditingBus(null);
                  },
                  (values) => ({
                    ...values,
                    bus_number: values.bus_number.trim(),
                    registration_number:
                      values.registration_number.trim() || null,
                    capacity: values.capacity
                      ? Number(values.capacity)
                      : null,
                  }),
                  editingBus ? "PATCH" : "POST"
                )
              }
              key={editingBus?.id || "new-bus"}
            >
              {editingBus && (
                <button
                  type="button"
                  className="crud-edit-close"
                  aria-label="Close bus editor"
                  onClick={() => {
                    setBusFormOpen(false);
                    setEditingBus(null);
                  }}
                >
                  ×
                </button>
              )}
              <div className="adm-card-heading">
                <div>
                  <h3 id={editingBus ? "bus-edit-title" : undefined}>
                    {editingBus ? "Edit bus" : "Add bus"}
                  </h3>
                  <p>
                    Register a vehicle in the transport network.
                  </p>
                </div>
              </div>

              <div className="adm-form-grid">
                <label>
                  Bus number
                  <input
                    name="bus_number"
                    required
                    placeholder="BUS002"
                    defaultValue={editingBus?.bus_number || ""}
                    autoFocus={Boolean(editingBus)}
                  />
                </label>

                <label>
                  Registration number
                  <input
                    name="registration_number"
                    placeholder="KA-32-AB-1234"
                    defaultValue={editingBus?.registration_number || ""}
                  />
                </label>

                <label>
                  Capacity
                  <input
                    name="capacity"
                    type="number"
                    min="1"
                    placeholder="40"
                    defaultValue={editingBus?.capacity ?? ""}
                  />
                </label>

                <label>
                  Status
                  <select name="status" defaultValue={editingBus?.status || "ACTIVE"}>
                    <option value="ACTIVE">Active</option>
                    <option value="MAINTENANCE">
                      Maintenance
                    </option>
                    <option value="INACTIVE">Inactive</option>
                  </select>
                </label>
              </div>

              <div className="adm-form-actions">
                <button
                  className="adm-button adm-button-primary"
                  type="submit"
                >
                  {editingBus ? "Save changes" : "Save bus"}
                </button>

                <button
                  className="adm-button adm-button-secondary"
                  type="button"
                  onClick={() => {
                    setBusFormOpen(false);
                    setEditingBus(null);
                  }}
                >
                  Cancel
                </button>
              </div>
            </form>
            </>
          )}

          <div className="adm-metric-row">
            <div className="adm-metric-card">
              <span>Registered buses</span>
              <strong>
                {buses.filter((bus) => Number(bus.is_active) !== 0).length}
              </strong>
              <small>
                Active vehicles; inactive records can be restored
              </small>
            </div>

            <div className="adm-metric-card">
              <span>Assigned drivers</span>
              <strong>
                {buses.filter((bus) => bus.driver_id).length}
              </strong>
              <small>
                Vehicles with an active driver assignment
              </small>
            </div>

            <div className="adm-metric-card">
              <span>Available drivers</span>
              <strong>
                {drivers.filter((driver) =>
                  Number(driver.is_active) !== 0 &&
                  Number(driver.account_active) !== 0
                ).length}
              </strong>
              <small>
                Driver profiles available for assignment
              </small>
            </div>
          </div>

          <div className="adm-card">
            <div className="adm-card-heading">
              <div>
                <h3>Fleet register</h3>
                <p>
                  Search vehicle numbers, registration plates or
                  assigned drivers.
                </p>
              </div>

              <input
                className="adm-search-input"
                value={query}
                onChange={(event) =>
                  setQuery(event.target.value)
                }
                placeholder="Search buses…"
              />
            </div>

            {!matchingBuses.length && !loading ? (
              <EmptyState
                title="No bus records found"
                detail="Create the first bus record using Add Bus."
              />
            ) : (
              <div
                className="adm-attendance-bus-grid admin-record-grid"
                role="list"
                aria-label="Bus records"
              >
                {matchingBuses.map((bus) => (
                  <article
                    className="adm-attendance-bus-card admin-record-card"
                    key={bus.id}
                    role="listitem"
                  >
                    <div className="adm-attendance-bus-card-top">
                      <span>🚌 BUS</span>
                      <StatusChip
                        variant={
                          String(bus.status).toLowerCase() === "active"
                            ? "success"
                            : "neutral"
                        }
                      >
                        {bus.status || "UNKNOWN"}
                      </StatusChip>
                    </div>
                    <strong className="admin-record-card-title">
                      {bus.bus_number || `BUS ${bus.id}`}
                    </strong>
                    <span className="adm-attendance-bus-route">
                      Registration {bus.registration_number || "not entered"} · ID {bus.id}
                    </span>
                    <div className="admin-record-card-details">
                      <p className="admin-record-card-detail">
                        <strong>Capacity:</strong> {bus.capacity ?? "Not entered"}
                      </p>
                      <p className="admin-record-card-detail">
                        <strong>Driver:</strong>{" "}
                        {bus.driver_id && bus.driver_name
                          ? bus.driver_name
                          : "Not assigned"}
                      </p>
                      <p className="admin-record-card-detail">
                        <strong>Route:</strong>{" "}
                        {bus.route_id && bus.route_name
                          ? bus.route_name
                          : "Not assigned"}
                      </p>
                    </div>

                    <div className="admin-record-assignment-grid">
                      <form
                        className="admin-record-assignment"
                        onSubmit={(event) => assignDriver(event, bus.id)}
                      >
                        <label>
                          Assign driver
                          <select
                            aria-label={`Choose driver for ${bus.bus_number}`}
                            key={`driver-${bus.id}-${bus.driver_id || "none"}-${reloadVersion}`}
                            name="driver_id"
                            defaultValue={bus.driver_id || ""}
                            disabled={Number(bus.is_active) === 0}
                          >
                            <option value="">Choose driver</option>
                            {drivers.map((driver) =>
                              Number(driver.is_active) === 0 ||
                              Number(driver.account_active) === 0
                                ? null
                                : (
                                  <option key={driver.id} value={driver.id}>
                                    {driver.name} · ID {driver.id}
                                  </option>
                                )
                            )}
                          </select>
                        </label>
                        <button
                          type="submit"
                          className="adm-button adm-button-small"
                          disabled={Number(bus.is_active) === 0}
                        >
                          Assign
                        </button>
                      </form>

                      <form
                        className="admin-record-assignment"
                        onSubmit={(event) => assignRoute(event, bus.id)}
                      >
                        <label>
                          Assign route
                          <select
                            aria-label={`Choose route for ${bus.bus_number}`}
                            key={`route-${bus.id}-${bus.route_id || "none"}-${reloadVersion}`}
                            name="route_id"
                            defaultValue={bus.route_id || ""}
                            disabled={
                              routes.length === 0 ||
                              Number(bus.is_active) === 0
                            }
                          >
                            <option value="">Choose route</option>
                            {routes.map((route) => (
                              <option key={route.id} value={route.id}>
                                {route.route_name}
                              </option>
                            ))}
                          </select>
                        </label>
                        <button
                          type="submit"
                          className="adm-button adm-button-small"
                          disabled={
                            routes.length === 0 ||
                            Number(bus.is_active) === 0
                          }
                        >
                          Assign
                        </button>
                      </form>
                    </div>

                    <div className="admin-record-card-actions">
                      {Number(bus.is_active) === 0 ? (
                        <button
                          type="button"
                          className="adm-button adm-button-small"
                          onClick={() => setRecordActive(
                            `/api/buses/${bus.id}`,
                            true,
                            "PATCH",
                            { status: "ACTIVE" }
                          )}
                        >
                          Restore
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            className="adm-button adm-button-small"
                            onClick={() => {
                              setEditingBus(bus);
                              setBusFormOpen(true);
                            }}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className="adm-button adm-button-small"
                            onClick={() => deleteRecord(
                              `/api/buses/${bus.id}`,
                              `Deactivate bus ${bus.bus_number}?`,
                            )}
                          >
                            Deactivate
                          </button>
                        </>
                      )}
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>
        </>
      )}

      {/* DRIVER MANAGEMENT */}

      {selectedMenu === "drivers" && (
        <>
          {driverFormOpen && (
            <>
            {editingDriver && (
              <button
                type="button"
                className="crud-edit-backdrop"
                aria-hidden="true"
                tabIndex={-1}
                onClick={() => {
                  setDriverFormOpen(false);
                  setEditingDriver(null);
                }}
              />
            )}
            <form
              className={`adm-card adm-form-card${editingDriver ? " crud-edit-dialog" : ""}`}
              role={editingDriver ? "dialog" : undefined}
              aria-modal={editingDriver ? "true" : undefined}
              aria-labelledby={editingDriver ? "driver-edit-title" : undefined}
              onSubmit={(event) =>
                submitWithForm(
                  event,
                  editingDriver
                    ? `/api/admin/drivers/${editingDriver.id}`
                    : "/api/drivers",
                  () => {
                    setDriverFormOpen(false);
                    setEditingDriver(null);
                  },
                  undefined,
                  editingDriver ? "PUT" : "POST"
                )
              }
              key={editingDriver?.id || "new-driver"}
            >
              {editingDriver && (
                <button
                  type="button"
                  className="crud-edit-close"
                  aria-label="Close driver editor"
                  onClick={() => {
                    setDriverFormOpen(false);
                    setEditingDriver(null);
                  }}
                >
                  ×
                </button>
              )}
              <div className="adm-card-heading">
                <div>
                  <h3 id={editingDriver ? "driver-edit-title" : undefined}>
                    {editingDriver ? "Edit driver account" : "Create driver account"}
                  </h3>
                  <p>
                    Driver username and password are used to sign
                    in to the Driver interface.
                  </p>
                </div>
              </div>

              <div className="adm-form-grid">
                <label>
                  Driver full name
                  <input
                    name="name"
                    required
                    placeholder="Enter driver name"
                    defaultValue={editingDriver?.name || ""}
                    autoFocus={Boolean(editingDriver)}
                  />
                </label>

                <label>
                  Username
                  <input
                    name="username"
                    required
                    placeholder="driver001"
                    defaultValue={editingDriver?.username || ""}
                  />
                </label>

                <label>
                  Password
                  <div className="adm-password-field">
                    <input
                      name="password"
                      type={showDriverPassword ? "text" : "password"}
                      required={!editingDriver}
                      minLength={8}
                      placeholder={editingDriver ? "Leave blank to keep current password" : "Create a strong password"}
                    />
                    <button
                      className="password-toggle"
                      type="button"
                      aria-label={showDriverPassword ? "Hide password" : "Show password"}
                      aria-pressed={showDriverPassword}
                      onClick={() => setShowDriverPassword((visible) => !visible)}
                    >
                      {showDriverPassword ? "Hide" : "Show"}
                    </button>
                  </div>
                </label>

                <label>
                  Phone
                  <input name="phone" placeholder="Optional" defaultValue={editingDriver?.phone || ""} />
                </label>

                <label>
                  License number
                  <input
                    name="license_number"
                    placeholder="Optional"
                    defaultValue={editingDriver?.license_number || ""}
                  />
                </label>
              </div>

              <div className="adm-form-actions">
                <button
                  className="adm-button adm-button-primary"
                  type="submit"
                >
                  {editingDriver ? "Save changes" : "Create driver"}
                </button>

                <button
                  className="adm-button adm-button-secondary"
                  type="button"
                  onClick={() => {
                    setDriverFormOpen(false);
                    setEditingDriver(null);
                  }}
                >
                  Cancel
                </button>
              </div>
            </form>
            </>
          )}

          <div className="adm-card">
            <div className="adm-card-heading">
              <div>
                <h3>Driver directory</h3>
                <p>
                  Driver accounts and current bus assignments.
                </p>
              </div>

              <input
                className="adm-search-input"
                value={query}
                onChange={(event) =>
                  setQuery(event.target.value)
                }
                placeholder="Search drivers…"
              />
            </div>

            <Table
              headers={[
                "DRIVER",
                "USERNAME",
                "PHONE",
                "LICENSE",
                "ASSIGNED BUS",
                "ACCOUNT",
                "ACTIONS",
              ]}
              isEmpty={!matchingDrivers.length && !loading}
              emptyTitle="No driver records found"
              emptyDetail="Use Add Driver to create the first driver account."
            >
              {matchingDrivers.map((driver) => (
                <tr key={driver.id}>
                  <td>
                    <strong>{driver.name}</strong>
                    <small className="adm-subcell">
                      Driver ID {driver.id}
                    </small>
                  </td>

                  <td>{driver.username || "—"}</td>
                  <td>{driver.phone || "—"}</td>
                  <td>{driver.license_number || "—"}</td>
                  <td>{driver.bus_number || "Not assigned"}</td>

                  <td>
                    <StatusChip
                      variant={
                        Number(driver.account_active) === 0 ||
                        Number(driver.is_active) === 0
                          ? "danger"
                          : "success"
                      }
                    >
                      {Number(driver.account_active) === 0 ||
                      Number(driver.is_active) === 0
                        ? "INACTIVE"
                        : "ACTIVE"}
                    </StatusChip>
                  </td>
                  <td>
                    <div className="adm-inline-assign">
                      <button
                        type="button"
                        className="adm-button adm-button-small"
                        onClick={() => {
                          setEditingDriver(driver);
                          setDriverFormOpen(true);
                        }}
                      >
                        Edit
                      </button>
                      {Number(driver.account_active) === 0 ||
                      Number(driver.is_active) === 0 ? (
                        <button
                          type="button"
                          className="adm-button adm-button-small"
                          onClick={() => setRecordActive(
                            `/api/admin/drivers/${driver.id}`,
                            true
                          )}
                        >
                          Restore
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="adm-button adm-button-small"
                          onClick={() => deleteRecord(
                            `/api/admin/drivers/${driver.id}`,
                            `Deactivate driver ${driver.name}?`,
                          )}
                        >
                          Deactivate
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </Table>
          </div>
        </>
      )}

      {/* PARENT MANAGEMENT */}

      {selectedMenu === "parents" && (
        <>
          {parentFormOpen && (
            <>
            {editingParent && (
              <button
                type="button"
                className="crud-edit-backdrop"
                aria-hidden="true"
                tabIndex={-1}
                onClick={() => {
                  setParentFormOpen(false);
                  setEditingParent(null);
                }}
              />
            )}
            <form
              className={`adm-card adm-form-card${editingParent ? " crud-edit-dialog" : ""}`}
              role={editingParent ? "dialog" : undefined}
              aria-modal={editingParent ? "true" : undefined}
              aria-labelledby={editingParent ? "parent-edit-title" : undefined}
              onSubmit={(event) =>
                submitWithForm(
                  event,
                  editingParent
                    ? `/api/admin/parents/${editingParent.id}`
                    : "/api/parents",
                  () => {
                    setParentFormOpen(false);
                    setEditingParent(null);
                  },
                  undefined,
                  editingParent ? "PUT" : "POST"
                )
              }
              key={editingParent?.id || "new-parent"}
            >
              {editingParent && (
                <button
                  type="button"
                  className="crud-edit-close"
                  aria-label="Close parent editor"
                  onClick={() => {
                    setParentFormOpen(false);
                    setEditingParent(null);
                  }}
                >
                  ×
                </button>
              )}
              <div className="adm-card-heading">
                <div>
                  <h3 id={editingParent ? "parent-edit-title" : undefined}>
                    {editingParent ? "Edit parent account" : "Create parent account"}
                  </h3>
                  <p>
                    For a student-linked family account, use
                    Students → Add Student and enter the family
                    details there.
                  </p>
                </div>
              </div>

              <div className="adm-form-grid">
                <label>
                  Family display name
                  <input
                    name="name"
                    required
                    placeholder="Parent or family name"
                    defaultValue={editingParent?.name || ""}
                    autoFocus={Boolean(editingParent)}
                  />
                </label>

                <label>
                  Father name
                  <input
                    name="father_name"
                    placeholder="Optional"
                    defaultValue={editingParent?.father_name || ""}
                  />
                </label>

                <label>
                  Mother name
                  <input
                    name="mother_name"
                    placeholder="Optional"
                    defaultValue={editingParent?.mother_name || ""}
                  />
                </label>

                <label>
                  Parent username
                  <input
                    name="username"
                    required
                    placeholder="parent00003"
                    defaultValue={editingParent?.username || ""}
                  />
                </label>

                <label>
                  Password
                  <div className="adm-password-field">
                    <input
                      name="password"
                      type={showParentPassword ? "text" : "password"}
                      minLength={8}
                      required={!editingParent}
                      placeholder={editingParent ? "Leave blank to keep current password" : "Create a strong password"}
                    />
                    <button
                      className="password-toggle"
                      type="button"
                      aria-label={showParentPassword ? "Hide password" : "Show password"}
                      aria-pressed={showParentPassword}
                      onClick={() => setShowParentPassword((visible) => !visible)}
                    >
                      {showParentPassword ? "Hide" : "Show"}
                    </button>
                  </div>
                </label>

                <label>
                  Phone
                  <input name="phone" placeholder="Optional" defaultValue={editingParent?.phone || ""} />
                </label>

                <label>
                  Email
                  <input
                    name="email"
                    type="email"
                    placeholder="Optional"
                    defaultValue={editingParent?.email || ""}
                  />
                </label>
              </div>

              <div className="adm-form-actions">
                <button
                  className="adm-button adm-button-primary"
                  type="submit"
                >
                  {editingParent ? "Save changes" : "Create parent"}
                </button>

                <button
                  className="adm-button adm-button-secondary"
                  type="button"
                  onClick={() => {
                    setParentFormOpen(false);
                    setEditingParent(null);
                  }}
                >
                  Cancel
                </button>
              </div>
            </form>
            </>
          )}

          <div className="adm-metric-row">
            <div className="adm-metric-card">
              <span>Parent accounts</span>
              <strong>{parents.length}</strong>
              <small>Family accounts in the database</small>
            </div>

            <div className="adm-metric-card">
              <span>Linked children</span>
              <strong>
                {parents.reduce(
                  (total, parent) =>
                    total + Number(parent.child_count || 0),
                  0
                )}
              </strong>
              <small>
                Total parent–student links counted by the server
              </small>
            </div>

            <div className="adm-metric-card">
              <span>Accounts without children</span>
              <strong>
                {
                  parents.filter(
                    (parent) =>
                      Number(parent.child_count || 0) === 0
                  ).length
                }
              </strong>
              <small>
                Review these accounts if they should be linked
              </small>
            </div>
          </div>

          <div className="adm-card">
            <div className="adm-card-heading">
              <div>
                <h3>Family directory</h3>
                <p>
                  Parent accounts and linked student count.
                </p>
              </div>

              <input
                className="adm-search-input"
                value={query}
                onChange={(event) =>
                  setQuery(event.target.value)
                }
                placeholder="Search parents…"
              />
            </div>

            {!matchingParents.length && !loading ? (
              <EmptyState
                title="No parent records found"
                detail="Parent accounts appear here once they are created in the system."
              />
            ) : (
              <div
                className="adm-attendance-bus-grid admin-record-grid"
                role="list"
                aria-label="Parent accounts"
              >
                {matchingParents.map((parent) => {
                  const familyName =
                    parent.name ||
                    [parent.father_name, parent.mother_name]
                      .filter(Boolean)
                      .join(" & ") ||
                    "Family";
                  const isInactive = Number(parent.account_active) === 0;

                  return (
                    <article
                      className="adm-attendance-bus-card admin-record-card"
                      key={parent.id}
                      role="listitem"
                    >
                      <div className="adm-attendance-bus-card-top">
                        <span>👨‍👩‍👧 FAMILY</span>
                        <StatusChip variant={isInactive ? "danger" : "success"}>
                          {isInactive ? "INACTIVE" : "ACTIVE"}
                        </StatusChip>
                      </div>
                      <strong className="admin-record-card-title">
                        {familyName}
                      </strong>
                      <span className="adm-attendance-bus-route">
                        Parent ID {parent.id} · {parent.username || "No username"}
                      </span>
                      <div className="admin-record-card-details">
                        <p className="admin-record-card-detail">
                          <strong>Phone:</strong> {parent.phone || "Not entered"}
                        </p>
                        <p className="admin-record-card-detail">
                          <strong>Email:</strong> {parent.email || "Not entered"}
                        </p>
                        <p className="admin-record-card-detail">
                          <strong>Linked students:</strong>{" "}
                          {Number(parent.child_count || 0)}
                        </p>
                      </div>
                      <div className="admin-record-card-actions">
                        <button
                          type="button"
                          className="adm-button adm-button-small"
                          onClick={() => {
                            setEditingParent(parent);
                            setParentFormOpen(true);
                          }}
                        >
                          Edit
                        </button>
                        {isInactive ? (
                          <button
                            type="button"
                            className="adm-button adm-button-small"
                            onClick={() => setRecordActive(
                              `/api/admin/parents/${parent.id}`,
                              true
                            )}
                          >
                            Restore
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="adm-button adm-button-small"
                            onClick={() => deleteRecord(
                              `/api/admin/parents/${parent.id}`,
                              `Deactivate ${familyName}? Linked students and records will be preserved.`,
                            )}
                          >
                            Deactivate
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}

      {/* LIVE BUS TRACKING */}

      {selectedMenu === "live-bus-location" && (
        <>
          <div className="adm-metric-row">
            <div className="adm-metric-card">
              <span>Tracking status</span>
              <strong>
                {buses.filter((bus) => bus.latitude != null && bus.longitude != null).length} / {buses.length}
              </strong>
              <small>Active buses with a latest GPS point</small>
            </div>

            <div className="adm-metric-card">
              <span>Latitude</span>
              <strong>
                {busLocationDetails?.latitude != null
                  ? Number(
                      busLocationDetails.latitude
                    ).toFixed(5)
                  : "—"}
              </strong>
              <small>Latest reported coordinate</small>
            </div>

            <div className="adm-metric-card">
              <span>Longitude</span>
              <strong>
                {busLocationDetails?.longitude != null
                  ? Number(
                      busLocationDetails.longitude
                    ).toFixed(5)
                  : "—"}
              </strong>
              <small>Latest reported coordinate</small>
            </div>
          </div>

          <div className="adm-card adm-map-card">
            <div className="adm-card-heading">
              <div>
                <h3>Fleet map</h3>
                <p>
                  Every bus with a GPS report is shown, along with its assigned route when route-stop coordinates are available. Refreshes every 10 seconds.
                </p>
              </div>

              {buses.length > 0 && (
                <label className="adm-map-bus-select">
                  BUS

                  <select
                    value={selectedBusId}
                    onChange={(event) => {
                      const id = event.target.value;
                      setSelectedBusId(id);
                      setError("");
                      setBusLocationDetails(
                        buses.find((bus) => String(bus.id) === String(id)) || null
                      );
                    }}
                  >
                    {buses.map((bus) => (
                      <option key={bus.id} value={bus.id}>
                        {bus.bus_number}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>

            <div className="adm-map-canvas">
              <MapContainer
                center={mapLocation}
                zoom={14}
                scrollWheelZoom
                style={{
                  width: "100%",
                  height: "100%",
                }}
              >
                <TileLayer
                  attribution="&copy; OpenStreetMap contributors"
                  url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                />

                {/* Draw each assigned bus route along its road geometry. */}
                {buses
                  .filter((bus) => getBusRouteId(bus) != null)
                  .map((bus) => {
                    const positions =
                      routeGeometries[String(getBusRouteId(bus))] || [];
                    if (positions.length < 2) return null;

                    return (
                      <Polyline
                        key={`route-${bus.id}-${getBusRouteId(bus)}`}
                        positions={positions}
                        pathOptions={{
                          color: "#2563eb",
                          weight: 5,
                          opacity: 0.78,
                        }}
                      />
                    );
                  })}

                {buses
                  .filter((bus) =>
                    bus.latitude !== null && bus.latitude !== undefined &&
                    bus.longitude !== null && bus.longitude !== undefined &&
                    Number.isFinite(Number(bus.latitude)) &&
                    Number.isFinite(Number(bus.longitude))
                  )
                  .map((bus) => (
                    <Marker
                      key={bus.id}
                      position={[Number(bus.latitude), Number(bus.longitude)]}
                    >
                      <Popup>
                        <strong>{bus.bus_number || `BUS ${bus.id}`}</strong>
                        <br />Route: {bus.route_name || "Not assigned"}
                        <br />Driver: {bus.driver_name || "Not assigned"}
                        <br />Trip: {bus.active_trip_type || "No active trip"}
                        <br />Last update: {bus.recorded_at || "Not available"}
                      </Popup>
                    </Marker>
                  ))}
              </MapContainer>

              {!buses.some((bus) => bus.latitude != null && bus.longitude != null) && (
                <div className="adm-map-overlay">
                  <strong>Waiting for fleet GPS</strong>
                  <span>Start a trip from each Driver account. A bus appears after its first GPS report; route lines require saved route-stop coordinates.</span>
                </div>
              )}
            </div>
          </div>
        </>
      )}

      {/* ATTENDANCE RECORDS */}

      {selectedMenu === "attendance" && (
        <div className="adm-card">
          <div className="adm-card-heading">
            <div>
              <h3>Attendance register</h3>
              <p>
                Records are loaded for the selected attendance
                date.
              </p>
            </div>

            <div className="adm-filter-row">
              <label>
                DATE
                <input
                  type="date"
                  value={attendanceDate}
                  onChange={(event) =>
                    setAttendanceDate(event.target.value)
                  }
                />
              </label>

              <input
                className="adm-search-input"
                value={query}
                onChange={(event) =>
                  setQuery(event.target.value)
                }
                placeholder="Search attendance…"
              />
            </div>
          </div>

          <section className="adm-weekly-export">
            <div className="adm-weekly-export-heading">
              <div>
                <h4>Weekly attendance spreadsheet</h4>
                <p>
                  Export recorded attendance by date. Choose a bus for a
                  separate file, or export the whole fleet together.
                </p>
              </div>
              <strong>
                {reportWeekStart} – {getWeekEndDate(reportWeekStart)}
              </strong>
            </div>

            <div className="adm-weekly-export-controls">
              <label>
                Week beginning (Monday)
                <input
                  type="date"
                  value={reportWeekStart}
                  onChange={(event) => {
                    if (!event.target.value) return;
                    const selectedDate = new Date(
                      `${event.target.value}T00:00:00`
                    );
                    if (!Number.isNaN(selectedDate.getTime())) {
                      setReportWeekStart(getWeekStartDate(selectedDate));
                    }
                  }}
                />
              </label>

              <label>
                Bus
                <select
                  value={reportBusId}
                  onChange={(event) => setReportBusId(event.target.value)}
                >
                  <option value="all">All buses (combined)</option>
                  {buses.map((bus) => (
                    <option key={bus.id} value={String(bus.id)}>
                      {bus.bus_number ||
                        bus.registration_number ||
                        `Bus ${bus.id}`}
                    </option>
                  ))}
                </select>
              </label>

              <button
                type="button"
                className="adm-button adm-button-primary"
                onClick={exportWeeklyAttendance}
                disabled={reportExportLoading || loading}
              >
                {reportExportLoading
                  ? "Preparing spreadsheet…"
                  : "Download Excel-compatible CSV"}
              </button>
            </div>

            <small>
              Opens in Excel. The export contains recorded attendance only;
              a missing record is not automatically treated as an absence.
            </small>
          </section>

          <div className="adm-metric-row adm-metric-row-compact">
            <div className="adm-metric-card">
              <span>Present</span>
              <strong>
                {
                  matchingAttendance.filter(
                    (item) =>
                      String(item.status).toUpperCase() ===
                      "PRESENT"
                  ).length
                }
              </strong>
            </div>

            <div className="adm-metric-card">
              <span>Absent / Pending</span>
              <strong>
                {
                  matchingAttendance.filter((item) =>
                    ["ABSENT", "PENDING"].includes(
                      String(item.status).toUpperCase()
                    )
                  ).length
                }
              </strong>
            </div>

            <div className="adm-metric-card">
              <span>Total records</span>
              <strong>{matchingAttendance.length}</strong>
            </div>
          </div>

          {attendanceBusGroups.length ? (
            <div className="adm-attendance-bus-grid">
              {attendanceBusGroups.map((group) => {
                const presentCount = group.records.filter(
                  (record) =>
                    String(record.status).toUpperCase() === "PRESENT"
                ).length;
                const pickupCount = group.records.filter(
                  (record) =>
                    String(record.attendance_type).toUpperCase() === "PICKUP"
                ).length;
                const dropCount = group.records.filter(
                  (record) =>
                    String(record.attendance_type).toUpperCase() === "DROP"
                ).length;

                return (
                  <button
                    className="adm-attendance-bus-card"
                    key={group.key}
                    type="button"
                    onClick={() => setSelectedAttendanceBus(group)}
                  >
                    <span className="adm-attendance-bus-card-top">
                      <span>🚌 BUS</span>
                      <span>{group.records.length} records</span>
                    </span>
                    <strong>{group.label}</strong>
                    <span className="adm-attendance-bus-route">
                      {group.bus?.route_name ||
                        group.records[0]?.route_name ||
                        "No route assigned"}
                    </span>
                    <span className="adm-attendance-bus-summary">
                      {presentCount} present · {group.records.length - presentCount} absent/pending
                    </span>
                    <span className="adm-attendance-bus-summary">
                      {pickupCount} pickup · {dropCount} drop
                    </span>
                    <span className="adm-attendance-bus-action">
                      Click to view attendance
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            !loading && (
              <EmptyState
                title="No attendance records"
                detail="No buses or attendance records were found for this date."
              />
            )
          )}

          {selectedAttendanceBus && (
            <div className="adm-attendance-overlay">
              <section
                className="adm-attendance-dialog"
                role="dialog"
                aria-modal="true"
                aria-labelledby="adm-attendance-dialog-title"
              >
                <header className="adm-attendance-dialog-header">
                  <div>
                    <p className="adm-attendance-dialog-eyebrow">
                      BUS ATTENDANCE · {attendanceDate}
                    </p>
                    <h3 id="adm-attendance-dialog-title">
                      {selectedAttendanceBus.label}
                    </h3>
                    <p>
                      {[
                        selectedAttendanceBus.bus?.route_name ||
                          selectedAttendanceBus.records[0]?.route_name,
                        selectedAttendanceBus.bus?.driver_name ||
                          selectedAttendanceBus.records[0]?.driver_name,
                      ]
                        .filter(Boolean)
                        .join(" · ") || "Route or driver not assigned"}
                    </p>
                  </div>
                  <button
                    className="adm-attendance-dialog-close"
                    type="button"
                    aria-label="Close bus attendance"
                    onClick={() => setSelectedAttendanceBus(null)}
                  >
                    ×
                  </button>
                </header>

                <div className="adm-attendance-dialog-list">
                  {selectedAttendanceBus.records.length ? (
                    selectedAttendanceBus.records.map((record) => (
                      <article
                        className="adm-attendance-record"
                        key={record.id}
                      >
                        <div className="adm-attendance-record-heading">
                          <div>
                            <strong>
                              {record.student_name || "Student"}
                            </strong>
                            <small>
                              {record.student_code ||
                                `ID ${record.student_id}`}
                              {record.class_name
                                ? ` · ${record.class_name}`
                                : ""}
                            </small>
                          </div>
                          <StatusChip
                            variant={
                              String(record.status).toLowerCase() ===
                              "present"
                                ? "success"
                                : String(record.status).toLowerCase() ===
                                    "absent"
                                  ? "danger"
                                  : "neutral"
                            }
                          >
                            {record.status || "—"}
                          </StatusChip>
                        </div>
                        <div className="adm-attendance-record-details">
                          <span>
                            <strong>Bus</strong>
                            {record.bus_number ||
                              record.registration_number ||
                              "Unassigned"}
                          </span>
                          <span>
                            <strong>Route</strong>
                            {record.route_name || "—"}
                          </span>
                          <span>
                            <strong>Type</strong>
                            {record.attendance_type || "—"}
                          </span>
                          <span>
                            <strong>Pickup stop</strong>
                            {record.pickup_stop_name || "—"}
                          </span>
                          <span>
                            <strong>Drop stop</strong>
                            {record.drop_stop_name || "—"}
                          </span>
                          <span>
                            <strong>Method</strong>
                            {record.method || "—"}
                          </span>
                          <span>
                            <strong>Time</strong>
                            {record.recognized_at ||
                              record.recorded_at ||
                              "—"}
                          </span>
                          <span>
                            <strong>Confidence</strong>
                            {record.confidence != null
                              ? `${Math.round(Number(record.confidence) * 100)}%`
                              : "—"}
                          </span>
                          <span>
                            <strong>Driver</strong>
                            {record.driver_name || "—"}
                          </span>
                        </div>
                      </article>
                    ))
                  ) : (
                    <p className="adm-attendance-empty">
                      No attendance records for this bus on this date.
                    </p>
                  )}
                </div>
              </section>
            </div>
          )}
        </div>
      )}

      {/* NOTIFICATIONS */}

      {selectedMenu === "notifications" && (
        <div className="adm-card">
          <div className="adm-card-heading">
            <div>
              <h3>Notification feed</h3>
              <p>
                Transport notices and attendance-generated parent
                alerts.
              </p>
            </div>

            <input
              className="adm-search-input"
              value={query}
              onChange={(event) =>
                setQuery(event.target.value)
              }
              placeholder="Search notifications…"
            />
          </div>

          {matchingNotifications.length === 0 && !loading ? (
            <EmptyState
              title="No notifications found"
              detail="Notifications will appear here when the system records a parent-facing event."
            />
          ) : (
            <div className="adm-notification-list">
              {matchingNotifications.map((item) => (
                <article
                  className="adm-notification-item"
                  key={item.id}
                >
                  <span className="adm-notification-dot">
                    {item.type === "ANNOUNCEMENT"
                      ? "📢"
                      : "🔔"}
                  </span>

                  <div className="adm-notification-copy">
                    <div className="adm-notification-title-row">
                      <strong>
                        {item.title ||
                          item.type ||
                          "Notification"}
                      </strong>

                      <small>{item.created_at || ""}</small>
                    </div>

                    <p>{item.message}</p>

                    <small>
                      Parent:{" "}
                      {item.parent_name ||
                        item.parent_username ||
                        "—"}{" "}
                      · Student: {item.student_name || "—"} ·{" "}
                      {item.is_read ? "Read" : "Unread"}
                    </small>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ANNOUNCEMENTS */}

      {selectedMenu === "announcements" && (
        <>
          {announcementFormOpen && (
            <>
            {editingAnnouncement && (
              <button
                type="button"
                className="crud-edit-backdrop"
                aria-hidden="true"
                tabIndex={-1}
                onClick={() => {
                  setAnnouncementFormOpen(false);
                  setEditingAnnouncement(null);
                }}
              />
            )}
            <form
              className={`adm-card adm-form-card${editingAnnouncement ? " crud-edit-dialog" : ""}`}
              role={editingAnnouncement ? "dialog" : undefined}
              aria-modal={editingAnnouncement ? "true" : undefined}
              aria-labelledby={editingAnnouncement ? "announcement-edit-title" : undefined}
              onSubmit={(event) =>
                submitWithForm(
                  event,
                  editingAnnouncement
                    ? `/api/admin/announcements/${editingAnnouncement.id}`
                    : "/api/admin/announcements",
                  () => {
                    setAnnouncementFormOpen(false);
                    setEditingAnnouncement(null);
                  },
                  (values) => ({
                    title: values.title,
                    message: values.message,
                    event_date: values.event_date
                      ? values.event_date.replace("T", " ")
                      : editingAnnouncement?.event_date ||
                        new Date().toISOString(),
                  }),
                  editingAnnouncement ? "PUT" : "POST"
                )
              }
              key={editingAnnouncement?.id || "new-announcement"}
            >
              {editingAnnouncement && (
                <button
                  type="button"
                  className="crud-edit-close"
                  aria-label="Close announcement editor"
                  onClick={() => {
                    setAnnouncementFormOpen(false);
                    setEditingAnnouncement(null);
                  }}
                >
                  ×
                </button>
              )}
              <div className="adm-card-heading">
                <div>
                  <h3 id={editingAnnouncement ? "announcement-edit-title" : undefined}>
                    {editingAnnouncement ? "Edit announcement" : "Publish announcement"}
                  </h3>
                  <p>
                    The announcement is saved to the event log
                    and sent as a notification to linked families.
                  </p>
                </div>
              </div>

              <div className="adm-form-grid adm-form-grid-one">
                <label>
                  Announcement title
                  <input
                    name="title"
                    required
                    maxLength="120"
                    placeholder="e.g. School bus timing update"
                    defaultValue={editingAnnouncement?.title || ""}
                    autoFocus={Boolean(editingAnnouncement)}
                  />
                </label>

                <label>
                  Message
                  <textarea
                    name="message"
                    required
                    rows="4"
                    maxLength="1500"
                    placeholder="Write the announcement for parents…"
                    defaultValue={editingAnnouncement?.description || editingAnnouncement?.message || ""}
                  />
                </label>

                <label>
                  Publish date / time
                  <input
                    name="event_date"
                    type="datetime-local"
                    defaultValue={editingAnnouncement?.event_date
                      ? String(editingAnnouncement.event_date).replace(" ", "T").slice(0, 16)
                      : ""}
                  />
                </label>
              </div>

              <div className="adm-form-actions">
                <button
                  className="adm-button adm-button-primary"
                  type="submit"
                >
                  {editingAnnouncement ? "Save changes" : "Publish announcement"}
                </button>

                <button
                  className="adm-button adm-button-secondary"
                  type="button"
                  onClick={() =>
                    {
                      setAnnouncementFormOpen(false);
                      setEditingAnnouncement(null);
                    }
                  }
                >
                  Cancel
                </button>
              </div>
            </form>
            </>
          )}

          <div className="adm-card">
            <div className="adm-card-heading">
              <div>
                <h3>Announcement history</h3>
                <p>
                  Published notices recorded by Admin.
                </p>
              </div>

              <input
                className="adm-search-input"
                value={query}
                onChange={(event) =>
                  setQuery(event.target.value)
                }
                placeholder="Search announcements…"
              />
            </div>

            {matchingAnnouncements.length === 0 && !loading ? (
              <EmptyState
                title="No announcements yet"
                detail="Select New Announcement to publish the first notice."
              />
            ) : (
              <div className="adm-announcement-list">
                {matchingAnnouncements.map((item) => (
                  <article
                    className="adm-announcement-item"
                    key={item.id}
                  >
                    <div className="adm-announcement-icon">
                      📢
                    </div>

                    <div>
                      <p className="adm-module-eyebrow">
                        {item.event_date ||
                          item.created_at ||
                          "Announcement"}
                      </p>

                      <h3>{item.title}</h3>

                      <p>
                        {item.description ||
                          item.message ||
                          "—"}
                      </p>
                      <div className="adm-form-actions">
                        {Number(item.is_active) === 0 ? (
                          <button
                            type="button"
                            className="adm-button adm-button-small"
                            onClick={() => setRecordActive(
                              `/api/admin/announcements/${item.id}`,
                              true
                            )}
                          >
                            Restore
                          </button>
                        ) : (
                          <>
                            <button
                              type="button"
                              className="adm-button adm-button-small"
                              onClick={() => {
                                setEditingAnnouncement(item);
                                setAnnouncementFormOpen(true);
                              }}
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              className="adm-button adm-button-small"
                              onClick={() => deleteRecord(
                                `/api/admin/announcements/${item.id}`,
                                `Remove announcement "${item.title}"? Notifications already delivered will remain in parent history.`,
                              )}
                            >
                              Remove
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>
        </>
      )}

      {/* SETTINGS */}

      {selectedMenu === "settings" && (
        <div className="adm-settings-grid">
          <div className="adm-card">
            <div className="adm-card-heading">
              <div>
                <h3>Interface preferences</h3>
                <p>
                  These settings are saved in this browser only;
                  they do not change backend security or data.
                </p>
              </div>
            </div>

            <label className="adm-setting-row">
              <span>
                <strong>Compact tables</strong>
                <small>
                  Use tighter row spacing in Admin data tables.
                </small>
              </span>

              <input
                type="checkbox"
                checked={Boolean(settings.compactTables)}
                onChange={(event) =>
                  saveSettings({
                    ...settings,
                    compactTables: event.target.checked,
                  })
                }
              />
            </label>

            <label className="adm-setting-row">
              <span>
                <strong>Reduce motion</strong>
                <small>
                  Limit small hover and transition effects in
                  this browser.
                </small>
              </span>

              <input
                type="checkbox"
                checked={Boolean(settings.reduceMotion)}
                onChange={(event) =>
                  saveSettings({
                    ...settings,
                    reduceMotion: event.target.checked,
                  })
                }
              />
            </label>

            <div className="adm-form-actions">
              <button
                className="adm-button adm-button-secondary"
                type="button"
                onClick={() => {
                  const defaults = {
                    compactTables: false,
                    reduceMotion: false,
                  };

                  saveSettings(defaults);
                }}
              >
                Reset preferences
              </button>
            </div>
          </div>

          <div className="adm-card">
            <div className="adm-card-heading">
              <div>
                <h3>Service information</h3>
                <p>Current application connection.</p>
              </div>
            </div>

            <div className="adm-info-row">
              <span>Frontend</span>
              <strong>React + Vite</strong>
            </div>

            <div className="adm-info-row">
              <span>Backend</span>
              <strong>Flask API</strong>
            </div>

            <div className="adm-info-row">
              <span>API host</span>
              <strong className="adm-break-word">
                {API_BASE}
              </strong>
            </div>

            <div className="adm-info-row">
              <span>Session token</span>

              <StatusChip
                variant={token ? "success" : "danger"}
              >
                {token ? "Available" : "Missing"}
              </StatusChip>
            </div>
          </div>
        </div>
      )}

      {/* ADMIN PROFILE */}

      {selectedMenu === "my-profile" && (
        <div className="adm-profile-grid">
          <div className="adm-profile-card">
            <div className="adm-profile-avatar">
              {String(
                profile.username || profile.name || "A"
              )
                .trim()
                .slice(0, 1)
                .toUpperCase()}
            </div>

            <p className="adm-module-eyebrow">
              SIGNED-IN ACCOUNT
            </p>

            <h3>
              {profile.name ||
                profile.full_name ||
                "Administrator"}
            </h3>

            <p>
              {profile.username ||
                profile.user_name ||
                "Admin account"}
            </p>

            <StatusChip variant="success">
              {String(profile.role || "ADMIN").toUpperCase()}
            </StatusChip>
          </div>

          <div className="adm-card">
            <div className="adm-card-heading">
              <div>
                <h3>Account details</h3>
                <p>
                  Information returned for the currently
                  signed-in user.
                </p>
              </div>
            </div>

            <div className="adm-info-row">
              <span>Display name</span>
              <strong>
                {profile.name ||
                  profile.full_name ||
                  "Administrator"}
              </strong>
            </div>

            <div className="adm-info-row">
              <span>Username</span>
              <strong>
                {profile.username ||
                  profile.user_name ||
                  "—"}
              </strong>
            </div>

            <div className="adm-info-row">
              <span>Role</span>
              <strong>
                {String(profile.role || "ADMIN").toUpperCase()}
              </strong>
            </div>

            <div className="adm-info-row">
              <span>Account created</span>
              <strong>{profile.created_at || "—"}</strong>
            </div>

            <div className="adm-info-row">
              <span>Account status</span>

              <StatusChip
                variant={
                  Number(profile.is_active) === 0
                    ? "danger"
                    : "success"
                }
              >
                {Number(profile.is_active) === 0
                  ? "INACTIVE"
                  : "ACTIVE"}
              </StatusChip>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}