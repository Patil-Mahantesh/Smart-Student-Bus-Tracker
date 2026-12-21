from flask import Blueprint, jsonify, request, g
import math
import json
from datetime import datetime
from urllib.parse import quote
from urllib.request import urlopen

from auth import role_required, token_required
from database import get_connection


location_bp = Blueprint(
    "location",
    __name__,
    url_prefix="/api/locations"
)


def _can_view_bus(connection, bus_id):
    role = g.user.get("role")
    if role == "ADMIN":
        return True
    if role == "DRIVER":
        return bool(connection.execute(
            """
            SELECT 1
            FROM drivers d
            JOIN driver_bus_assignments a ON a.driver_id = d.id
            WHERE d.user_id = ? AND a.bus_id = ? AND a.is_active = 1
            """,
            (g.user["user_id"], bus_id)
        ).fetchone())
    if role == "PARENT":
        return bool(connection.execute(
            """
            SELECT 1
            FROM parents p
            JOIN student_parents sp ON sp.parent_id = p.id
            JOIN students s ON s.id = sp.student_id
            WHERE p.user_id = ? AND s.bus_id = ?
            """,
            (g.user["user_id"], bus_id)
        ).fetchone())
    return False


def _haversine_meters(latitude1, longitude1, latitude2, longitude2):
    radius = 6371000.0
    lat1 = math.radians(latitude1)
    lat2 = math.radians(latitude2)
    delta_lat = math.radians(latitude2 - latitude1)
    delta_lon = math.radians(longitude2 - longitude1)
    value = (
        math.sin(delta_lat / 2) ** 2
        + math.cos(lat1) * math.cos(lat2) * math.sin(delta_lon / 2) ** 2
    )
    return 2 * radius * math.asin(math.sqrt(value))


# ============================================================
# RECORD DRIVER GPS LOCATION
# ============================================================

@location_bp.post("")
@role_required("DRIVER")
def record_location():

    data = request.get_json(silent=True) or {}

    trip_id = data.get("trip_id")
    latitude = data.get("latitude")
    longitude = data.get("longitude")
    speed = data.get("speed")
    heading = data.get("heading")
    accuracy = data.get("accuracy")

    if not trip_id:
        return jsonify({
            "success": False,
            "message": "trip_id is required"
        }), 400

    if latitude is None or longitude is None:
        return jsonify({
            "success": False,
            "message": "latitude and longitude are required"
        }), 400

    connection = get_connection()

    try:

        # ----------------------------------------------------
        # Find logged-in driver
        # ----------------------------------------------------

        driver = connection.execute(
            """
            SELECT id
            FROM drivers
            WHERE user_id = ?
            """,
            (g.user["user_id"],)
        ).fetchone()

        if not driver:
            return jsonify({
                "success": False,
                "message": "Driver profile not found"
            }), 404

        driver_id = driver["id"]

        # ----------------------------------------------------
        # Verify trip
        # ----------------------------------------------------

        trip = connection.execute(
            """
            SELECT
                id,
                bus_id,
                driver_id,
                status
            FROM trips
            WHERE id = ?
            """,
            (trip_id,)
        ).fetchone()

        if not trip:
            return jsonify({
                "success": False,
                "message": "Trip not found"
            }), 404

        # ----------------------------------------------------
        # Make sure this driver owns the trip
        # ----------------------------------------------------

        if trip["driver_id"] != driver_id:

            return jsonify({
                "success": False,
                "message": "You are not assigned to this trip"
            }), 403

        active_assignment = connection.execute(
            "SELECT 1 FROM driver_bus_assignments WHERE driver_id = ? AND bus_id = ? AND is_active = 1",
            (driver_id, trip["bus_id"])
        ).fetchone()
        if not active_assignment:
            return jsonify({
                "success": False,
                "message": "Your active bus assignment no longer matches this trip. Contact Admin."
            }), 403

        # ----------------------------------------------------
        # Trip must be active
        # ----------------------------------------------------

        if trip["status"] != "IN_PROGRESS":

            return jsonify({
                "success": False,
                "message": "Trip is not currently active"
            }), 400

        # ----------------------------------------------------
        # Validate GPS values
        # ----------------------------------------------------

        latitude = float(latitude)
        longitude = float(longitude)

        if speed is not None:
            speed = float(speed)
        if heading is not None:
            heading = float(heading)
        if accuracy is not None:
            accuracy = float(accuracy)

        if not -90 <= latitude <= 90 or not -180 <= longitude <= 180:
            raise ValueError("Invalid coordinate range")
        if accuracy is not None and accuracy < 0:
            raise ValueError("Invalid accuracy")
        if heading is not None and not 0 <= heading <= 360:
            raise ValueError("Invalid heading")
        if speed is not None and (speed < 0 or speed > 300):
            raise ValueError("Invalid speed")

        # ----------------------------------------------------
        # Store location
        # ----------------------------------------------------

        connection.execute(
            """
            INSERT INTO bus_locations (
                trip_id,
                latitude,
                longitude,
                speed,
                heading,
                accuracy,
                recorded_at
            )
            VALUES (
                ?,
                ?,
                ?,
                ?,
                ?,
                ?,
                CURRENT_TIMESTAMP
            )
            """,
            (
                trip_id,
                latitude,
                longitude,
                speed,
                heading,
                accuracy
            )
        )

        connection.commit()

        return jsonify({
            "success": True,
            "message": "Bus location recorded successfully",
            "location": {
                "trip_id": trip_id,
                "latitude": latitude,
                "longitude": longitude,
                "speed": speed,
                "heading": heading,
                "accuracy": accuracy
            }
        }), 201

    except (TypeError, ValueError):

        connection.rollback()

        return jsonify({
            "success": False,
            "message": "Invalid location data"
        }), 400

    except Exception as error:

        connection.rollback()

        print(
            "Location recording error:",
            error
        )

        return jsonify({
            "success": False,
            "message": "Unable to record bus location",
            "error": str(error)
        }), 500

    finally:

        connection.close()


# ============================================================
# GET LATEST LOCATION FOR A SPECIFIC TRIP
# ============================================================

@location_bp.get("/trip/<int:trip_id>/latest")
@token_required
def get_latest_location(trip_id):

    connection = get_connection()

    try:
        trip = connection.execute(
            "SELECT id, bus_id, driver_id FROM trips WHERE id = ?",
            (trip_id,)
        ).fetchone()
        if not trip:
            return jsonify({"success": False, "message": "Trip not found"}), 404

        if not _can_view_bus(connection, trip["bus_id"]):
            return jsonify({"success": False, "message": "You are not authorized to view this bus location"}), 403
        if g.user.get("role") == "DRIVER":
            driver = connection.execute(
                "SELECT id FROM drivers WHERE user_id = ?",
                (g.user["user_id"],)
            ).fetchone()
            if not driver or driver["id"] != trip["driver_id"]:
                return jsonify({"success": False, "message": "You are not authorized to view this trip"}), 403

        location = connection.execute(
            """
            SELECT
                id,
                trip_id,
                latitude,
                longitude,
                speed,
                heading,
                accuracy,
                recorded_at
            FROM bus_locations
            WHERE trip_id = ?
            ORDER BY recorded_at DESC, id DESC
            LIMIT 1
            """,
            (trip_id,)
        ).fetchone()

        if not location:

            return jsonify({
                "success": True,
                "location": None
            }), 200

        return jsonify({
            "success": True,
            "location": {
                "id": location["id"],
                "trip_id": location["trip_id"],
                "latitude": location["latitude"],
                "longitude": location["longitude"],
                "speed": location["speed"],
                "heading": location["heading"],
                "accuracy": location["accuracy"],
                "recorded_at": location["recorded_at"]
            }
        }), 200

    except Exception as error:

        print(
            "Latest location error:",
            error
        )

        return jsonify({
            "success": False,
            "message": "Unable to fetch latest bus location",
            "error": str(error)
        }), 500

    finally:

        connection.close()


@location_bp.get("/bus/<int:bus_id>/eta")
@token_required
def get_bus_eta(bus_id):
    connection = get_connection()
    try:
        if not _can_view_bus(connection, bus_id):
            return jsonify({"success": False, "message": "You are not authorized to view this bus"}), 403

        trip = connection.execute(
            """
            SELECT id, route_id, trip_type, status
            FROM trips
            WHERE bus_id = ? AND status = 'IN_PROGRESS'
            ORDER BY id DESC LIMIT 1
            """,
            (bus_id,),
        ).fetchone()
        if not trip:
            return jsonify({"success": True, "eta": None, "status": "NO_ACTIVE_TRIP"}), 200

        location = connection.execute(
            """
            SELECT latitude, longitude, speed, heading, accuracy, recorded_at
            FROM bus_locations
            WHERE trip_id = ?
            ORDER BY recorded_at DESC, id DESC
            LIMIT 1
            """,
            (trip["id"],),
        ).fetchone()
        if not location:
            return jsonify({"success": True, "eta": None, "status": "GPS_UNAVAILABLE"}), 200

        stops = connection.execute(
            """
            SELECT id, stop_name, stop_type, latitude, longitude, stop_order
            FROM stops
            WHERE route_id = ? AND is_active = 1
            ORDER BY stop_order ASC, id ASC
            """,
            (trip["route_id"],),
        ).fetchall()

        history = connection.execute(
            """
            SELECT latitude, longitude, speed, recorded_at
            FROM bus_locations
            WHERE trip_id = ?
            ORDER BY recorded_at DESC, id DESC
            LIMIT 10
            """,
            (trip["id"],),
        ).fetchall()

        smoothed_speed_mps = None
        if len(history) >= 2:
            recent_distance = 0.0
            recent_seconds = 0.0
            for older, newer in zip(history[1:], history[:-1]):
                recent_distance += _haversine_meters(
                    older["latitude"], older["longitude"],
                    newer["latitude"], newer["longitude"],
                )
                try:
                    start = datetime.fromisoformat(str(older["recorded_at"]).replace("Z", "+00:00"))
                    end = datetime.fromisoformat(str(newer["recorded_at"]).replace("Z", "+00:00"))
                    recent_seconds += max(0.0, (end - start).total_seconds())
                except (TypeError, ValueError):
                    pass
            if recent_seconds > 0:
                smoothed_speed_mps = recent_distance / recent_seconds

        current_speed_mps = float(location["speed"]) / 3.6 if location["speed"] is not None else smoothed_speed_mps
        if smoothed_speed_mps is not None:
            current_speed_mps = (0.7 * smoothed_speed_mps) + (0.3 * (current_speed_mps or smoothed_speed_mps))
        if current_speed_mps is not None:
            current_speed_mps = max(0.0, min(current_speed_mps, 22.22))

        stop_items = []
        road_distances = {}
        waypoints = [f"{location['longitude']},{location['latitude']}"] + [
            f"{row['longitude']},{row['latitude']}" for row in stops
        ]
        try:
            url = "https://router.project-osrm.org/table/v1/driving/" + ";".join(
                quote(point, safe=",.") for point in waypoints
            ) + "?sources=0&annotations=distance,duration"
            with urlopen(url, timeout=5) as response:
                osrm = json.loads(response.read().decode("utf-8"))
            if osrm.get("code") == "Ok":
                distance_row = osrm.get("distances", [[]])[0]
                duration_row = osrm.get("durations", [[]])[0]
                for index, row in enumerate(stops):
                    road_distances[row["id"]] = (
                        float(distance_row[index + 1]) if distance_row[index + 1] is not None else None,
                        float(duration_row[index + 1]) if duration_row[index + 1] is not None else None,
                    )
        except Exception:
            road_distances = {}

        next_stop = None
        for row in stops:
            direct = _haversine_meters(
                location["latitude"], location["longitude"],
                row["latitude"], row["longitude"],
            )
            if direct <= 100:
                continue
            if next_stop is None:
                next_stop = row
                break

        for row in stops:
            direct = _haversine_meters(
                location["latitude"], location["longitude"],
                row["latitude"], row["longitude"],
            )
            if direct <= 100:
                progress_status = "ARRIVED"
                road_distance = 0.0
                eta_seconds = 0.0
            else:
                road_distance, osrm_eta = road_distances.get(row["id"], (None, None))
                if road_distance is None:
                    road_distance = direct
                if osrm_eta is not None:
                    eta_seconds = osrm_eta
                elif current_speed_mps and current_speed_mps >= 0.5:
                    eta_seconds = road_distance / current_speed_mps
                else:
                    eta_seconds = None
                progress_status = "UPCOMING"

            stop_items.append({
                "stop_id": row["id"],
                "stop_name": row["stop_name"],
                "stop_type": row["stop_type"],
                "stop_order": row["stop_order"],
                "latitude": row["latitude"],
                "longitude": row["longitude"],
                "remaining_distance_m": round(road_distance, 1) if road_distance is not None else None,
                "eta_seconds": round(eta_seconds) if eta_seconds is not None else None,
                "status": progress_status,
                "is_next": next_stop is not None and row["id"] == next_stop["id"],
            })

        return jsonify({
            "success": True,
            "status": "RUNNING" if (current_speed_mps or 0) >= 1 else "STOPPED",
            "estimate_label": "ETA estimate",
            "traffic_aware": False,
            "location": {
                "latitude": location["latitude"],
                "longitude": location["longitude"],
                "speed": location["speed"],
                "heading": location["heading"],
                "accuracy": location["accuracy"],
                "recorded_at": location["recorded_at"],
                "smoothed_speed_mps": round(current_speed_mps, 2) if current_speed_mps is not None else None,
            },
            "next_stop": next_stop["stop_name"] if next_stop else (stops[-1]["stop_name"] if stops else None),
            "stops": stop_items,
            "final_destination_eta_seconds": stop_items[-1]["eta_seconds"] if stop_items else None,
        }), 200
    except Exception as error:
        return jsonify({"success": False, "message": "Unable to calculate ETA", "error": str(error)}), 500
    finally:
        connection.close()


# ============================================================
# GET LATEST LOCATION FOR A BUS
#
# Used by Parent/Admin dashboards.
#
# The backend automatically finds the latest active trip
# belonging to the requested bus.
# ============================================================

@location_bp.get("/bus/<int:bus_id>/latest")
@token_required
def get_latest_bus_location(bus_id):

    connection = get_connection()

    try:
        if not _can_view_bus(connection, bus_id):
            return jsonify({
                "success": False,
                "message": "You are not authorized to view this bus location"
            }), 403

        location = connection.execute(
            """
            SELECT
                bl.id,
                bl.trip_id,
                bl.latitude,
                bl.longitude,
                bl.speed,
                bl.heading,
                bl.accuracy,
                bl.recorded_at,
                t.bus_id,
                t.route_id,
                t.trip_type,
                t.status,
                t.started_at
            FROM bus_locations bl

            INNER JOIN trips t
                ON t.id = bl.trip_id

            WHERE t.bus_id = ?
              AND t.id = (
                  SELECT id
                  FROM trips
                  WHERE bus_id = ?
                    AND status = 'IN_PROGRESS'
                  ORDER BY id DESC
                  LIMIT 1
              )

            ORDER BY
                bl.recorded_at DESC,
                bl.id DESC

            LIMIT 1
            """,
            (bus_id, bus_id)
        ).fetchone()

        # ----------------------------------------------------
        # No active bus location
        # ----------------------------------------------------

        if not location:

            return jsonify({
                "success": True,
                "location": None
            }), 200

        # ----------------------------------------------------
        # Return latest live location
        # ----------------------------------------------------

        return jsonify({
            "success": True,
            "location": {
                "id": location["id"],
                "bus_id": location["bus_id"],
                "trip_id": location["trip_id"],
                "route_id": location["route_id"],
                "trip_type": location["trip_type"],
                "status": location["status"],
                "latitude": location["latitude"],
                "longitude": location["longitude"],
                "speed": location["speed"],
                "heading": location["heading"],
                "accuracy": location["accuracy"],
                "recorded_at": location["recorded_at"],
                "started_at": location["started_at"]
            }
        }), 200

    except Exception as error:

        print(
            "Latest bus location error:",
            error
        )

        return jsonify({
            "success": False,
            "message": "Unable to fetch bus location",
            "error": str(error)
        }), 500

    finally:

        connection.close()