from datetime import date, datetime

from flask import Blueprint, g, jsonify, request
from werkzeug.security import generate_password_hash

from auth import role_required
from database import get_connection


admin_bp = Blueprint("admin", __name__, url_prefix="/api/admin")


def _row_dicts(rows):
    return [dict(row) for row in rows]


def _active_flag(value):
    if value is True or value == 1 or value == "1":
        return 1
    if value is False or value == 0 or value == "0":
        return 0
    if isinstance(value, str):
        normalized = value.strip().lower()
        if normalized in ("true", "active", "yes"):
            return 1
        if normalized in ("false", "inactive", "no"):
            return 0
    return None


# ============================================================
# ADMIN OVERVIEW
# ============================================================

@admin_bp.get("/overview")
@role_required("ADMIN")
def get_overview():
    connection = get_connection()

    try:
        counts = {
            "students": connection.execute(
                "SELECT COUNT(*) FROM students WHERE is_active = 1"
            ).fetchone()[0],

            "buses": connection.execute(
                "SELECT COUNT(*) FROM buses WHERE is_active = 1"
            ).fetchone()[0],

            "drivers": connection.execute(
                """
                SELECT COUNT(*)
                FROM drivers d
                JOIN users u ON u.id = d.user_id
                WHERE d.is_active = 1 AND u.is_active = 1
                """
            ).fetchone()[0],

            "parents": connection.execute(
                """
                SELECT COUNT(*)
                FROM parents p
                JOIN users u ON u.id = p.user_id
                WHERE u.is_active = 1
                """
            ).fetchone()[0],

            "routes": connection.execute(
                "SELECT COUNT(*) FROM routes WHERE is_active = 1"
            ).fetchone()[0],

            "stops": connection.execute(
                "SELECT COUNT(*) FROM stops WHERE is_active = 1"
            ).fetchone()[0],

            "active_trips": connection.execute(
                """
                SELECT COUNT(*)
                FROM trips
                WHERE status = 'IN_PROGRESS'
                """
            ).fetchone()[0],
        }

        return jsonify({
            "success": True,
            "counts": counts,
        }), 200

    finally:
        connection.close()


# ============================================================
# BUS MANAGEMENT
# ============================================================

@admin_bp.get("/buses")
@role_required("ADMIN")
def get_buses():
    connection = get_connection()

    try:
        active_filter = (
            ""
            if request.args.get("include_inactive") == "1"
            else "WHERE b.is_active = 1"
        )
        rows = connection.execute(
            f"""
            SELECT
                b.id,
                b.bus_number,
                b.registration_number,
                b.capacity,
                b.status,
                b.is_active,
                b.created_at,

                d.id AS driver_id,
                d.name AS driver_name,
                d.phone AS driver_phone,

                r.id AS route_id,
                r.route_name,
                r.route_code,

                (SELECT t.id FROM trips t
                 WHERE t.bus_id = b.id AND t.status = 'IN_PROGRESS'
                 ORDER BY t.id DESC LIMIT 1) AS active_trip_id,
                (SELECT t.trip_type FROM trips t
                 WHERE t.bus_id = b.id AND t.status = 'IN_PROGRESS'
                 ORDER BY t.id DESC LIMIT 1) AS active_trip_type,
                (SELECT bl.latitude FROM bus_locations bl
                 JOIN trips t ON t.id = bl.trip_id
                 WHERE t.bus_id = b.id AND t.status = 'IN_PROGRESS'
                 ORDER BY bl.recorded_at DESC, bl.id DESC LIMIT 1) AS latitude,
                (SELECT bl.longitude FROM bus_locations bl
                 JOIN trips t ON t.id = bl.trip_id
                 WHERE t.bus_id = b.id AND t.status = 'IN_PROGRESS'
                 ORDER BY bl.recorded_at DESC, bl.id DESC LIMIT 1) AS longitude,
                (SELECT bl.recorded_at FROM bus_locations bl
                 JOIN trips t ON t.id = bl.trip_id
                 WHERE t.bus_id = b.id AND t.status = 'IN_PROGRESS'
                 ORDER BY bl.recorded_at DESC, bl.id DESC LIMIT 1) AS recorded_at

            FROM buses b

            LEFT JOIN driver_bus_assignments a
                ON a.bus_id = b.id
                AND a.is_active = 1
                AND a.id = (
                    SELECT MAX(a2.id)
                    FROM driver_bus_assignments a2
                    WHERE a2.bus_id = b.id
                    AND a2.is_active = 1
                )

            LEFT JOIN drivers d
                ON d.id = a.driver_id

            LEFT JOIN (
                SELECT ba.bus_id, ba.route_id
                FROM bus_route_assignments ba
                WHERE ba.is_active = 1
                AND ba.id = (
                    SELECT MAX(ba2.id)
                    FROM bus_route_assignments ba2
                    WHERE ba2.bus_id = ba.bus_id
                    AND ba2.is_active = 1
                )
            ) active_route
                ON active_route.bus_id = b.id

            LEFT JOIN routes r
                ON r.id = active_route.route_id

            {active_filter}

            ORDER BY b.id DESC
            """
        ).fetchall()

        return jsonify({
            "success": True,
            "buses": _row_dicts(rows),
        }), 200

    finally:
        connection.close()


# ============================================================
# DRIVER MANAGEMENT
# ============================================================

@admin_bp.get("/drivers")
@role_required("ADMIN")
def get_drivers():
    connection = get_connection()

    try:
        rows = connection.execute(
            """
            SELECT
                d.id,
                d.name,
                d.phone,
                d.license_number,
                d.employee_id,
                d.is_active,

                u.username,
                u.is_active AS account_active,

                b.id AS bus_id,
                b.bus_number,

                a.assigned_from

            FROM drivers d

            JOIN users u
                ON u.id = d.user_id

            LEFT JOIN driver_bus_assignments a
                ON a.driver_id = d.id
                AND a.is_active = 1
                AND a.id = (
                    SELECT MAX(a2.id)
                    FROM driver_bus_assignments a2
                    WHERE a2.driver_id = d.id
                    AND a2.is_active = 1
                )

            LEFT JOIN buses b
                ON b.id = a.bus_id

            ORDER BY d.id DESC
            """
        ).fetchall()

        return jsonify({
            "success": True,
            "drivers": _row_dicts(rows),
        }), 200

    finally:
        connection.close()


@admin_bp.put("/drivers/<int:driver_id>")
@role_required("ADMIN")
def update_driver(driver_id):
    data = request.get_json(silent=True) or {}
    connection = get_connection()

    try:
        driver = connection.execute(
            "SELECT id, user_id FROM drivers WHERE id = ?",
            (driver_id,),
        ).fetchone()
        if not driver:
            return jsonify({"success": False, "message": "Driver not found."}), 404

        updates = {}
        for field in ("name", "phone", "license_number"):
            if field in data:
                value = str(data[field] or "").strip()
                if field == "name" and not value:
                    return jsonify({
                        "success": False,
                        "message": "Driver name is required.",
                    }), 400
                updates[field] = value or None

        if "username" in data:
            username = str(data["username"] or "").strip()
            if not username:
                return jsonify({
                    "success": False,
                    "message": "Username is required.",
                }), 400
            duplicate = connection.execute(
                "SELECT id FROM users WHERE username = ? AND id != ?",
                (username, driver["user_id"]),
            ).fetchone()
            if duplicate:
                return jsonify({
                    "success": False,
                    "message": "Username already exists.",
                }), 409
            connection.execute(
                "UPDATE users SET username = ? WHERE id = ?",
                (username, driver["user_id"]),
            )

        if data.get("password"):
            password = str(data["password"])
            if len(password) < 8:
                return jsonify({
                    "success": False,
                    "message": "Password must be at least 8 characters.",
                }), 400
            connection.execute(
                "UPDATE users SET password_hash = ? WHERE id = ?",
                (generate_password_hash(password), driver["user_id"]),
            )

        if "is_active" in data:
            is_active = _active_flag(data["is_active"])
            if is_active is None:
                return jsonify({
                    "success": False,
                    "message": "is_active must be a boolean value.",
                }), 400
            if not is_active:
                active_trip = connection.execute(
                    """
                    SELECT 1 FROM trips
                    WHERE driver_id = ? AND status = 'IN_PROGRESS'
                    LIMIT 1
                    """,
                    (driver_id,),
                ).fetchone()
                if active_trip:
                    return jsonify({
                        "success": False,
                        "message": "A driver with an active trip cannot be deactivated.",
                    }), 409
            connection.execute(
                "UPDATE drivers SET is_active = ? WHERE id = ?",
                (is_active, driver_id),
            )
            connection.execute(
                "UPDATE users SET is_active = ? WHERE id = ?",
                (is_active, driver["user_id"]),
            )
            if not is_active:
                connection.execute(
                    """
                    UPDATE driver_bus_assignments
                    SET is_active = 0, assigned_until = CURRENT_TIMESTAMP
                    WHERE driver_id = ? AND is_active = 1
                    """,
                    (driver_id,),
                )

        if updates:
            assignments = ", ".join(f"{field} = ?" for field in updates)
            connection.execute(
                f"UPDATE drivers SET {assignments} WHERE id = ?",
                (*updates.values(), driver_id),
            )

        if not updates and not any(
            field in data for field in ("username", "password", "is_active")
        ):
            return jsonify({
                "success": False,
                "message": "Provide at least one driver field to update.",
            }), 400

        connection.commit()
        return jsonify({"success": True, "message": "Driver updated successfully."})
    except Exception as error:
        connection.rollback()
        return jsonify({
            "success": False,
            "message": "Unable to update driver.",
            "error": str(error),
        }), 500
    finally:
        connection.close()


@admin_bp.delete("/drivers/<int:driver_id>")
@role_required("ADMIN")
def delete_driver(driver_id):
    connection = get_connection()
    try:
        driver = connection.execute(
            "SELECT id, user_id FROM drivers WHERE id = ?",
            (driver_id,),
        ).fetchone()
        if not driver:
            return jsonify({"success": False, "message": "Driver not found."}), 404

        active_trip = connection.execute(
            """
            SELECT 1 FROM trips
            WHERE driver_id = ? AND status = 'IN_PROGRESS'
            LIMIT 1
            """,
            (driver_id,),
        ).fetchone()
        if active_trip:
            return jsonify({
                "success": False,
                "message": "A driver with an active trip cannot be deactivated.",
            }), 409

        connection.execute(
            "UPDATE drivers SET is_active = 0 WHERE id = ?",
            (driver_id,),
        )
        connection.execute(
            "UPDATE users SET is_active = 0 WHERE id = ?",
            (driver["user_id"],),
        )
        connection.execute(
            """
            UPDATE driver_bus_assignments
            SET is_active = 0, assigned_until = CURRENT_TIMESTAMP
            WHERE driver_id = ? AND is_active = 1
            """,
            (driver_id,),
        )
        connection.commit()
        return jsonify({
            "success": True,
            "message": "Driver account deactivated; trip history was preserved.",
        })
    except Exception as error:
        connection.rollback()
        return jsonify({
            "success": False,
            "message": "Unable to deactivate driver.",
            "error": str(error),
        }), 500
    finally:
        connection.close()


# ============================================================
# PARENT MANAGEMENT
# ============================================================

@admin_bp.get("/parents")
@role_required("ADMIN")
def get_parents():
    connection = get_connection()

    try:
        rows = connection.execute(
            """
            SELECT
                p.id,
                p.name,
                p.father_name,
                p.mother_name,
                p.phone,
                p.email,
                p.user_id,

                u.username,
                u.is_active AS account_active,
                u.created_at,

                COUNT(DISTINCT sp.student_id) AS child_count

            FROM parents p

            JOIN users u
                ON u.id = p.user_id

            LEFT JOIN student_parents sp
                ON sp.parent_id = p.id

            GROUP BY p.id

            ORDER BY p.id DESC
            """
        ).fetchall()

        return jsonify({
            "success": True,
            "parents": _row_dicts(rows),
        }), 200

    finally:
        connection.close()


@admin_bp.put("/parents/<int:parent_id>")
@role_required("ADMIN")
def update_parent(parent_id):
    data = request.get_json(silent=True) or {}
    connection = get_connection()

    try:
        parent = connection.execute(
            "SELECT id, user_id FROM parents WHERE id = ?",
            (parent_id,),
        ).fetchone()
        if not parent:
            return jsonify({"success": False, "message": "Parent not found."}), 404

        updates = {}
        for field in ("name", "father_name", "mother_name", "phone", "email"):
            if field in data:
                value = str(data[field] or "").strip()
                if field == "name" and not value:
                    return jsonify({
                        "success": False,
                        "message": "Parent name is required.",
                    }), 400
                updates[field] = value or None

        if "username" in data:
            username = str(data["username"] or "").strip()
            if not username:
                return jsonify({
                    "success": False,
                    "message": "Username is required.",
                }), 400
            duplicate = connection.execute(
                "SELECT id FROM users WHERE username = ? AND id != ?",
                (username, parent["user_id"]),
            ).fetchone()
            if duplicate:
                return jsonify({
                    "success": False,
                    "message": "Username already exists.",
                }), 409
            connection.execute(
                "UPDATE users SET username = ? WHERE id = ?",
                (username, parent["user_id"]),
            )

        if data.get("password"):
            password = str(data["password"])
            if len(password) < 8:
                return jsonify({
                    "success": False,
                    "message": "Password must be at least 8 characters.",
                }), 400
            connection.execute(
                "UPDATE users SET password_hash = ? WHERE id = ?",
                (generate_password_hash(password), parent["user_id"]),
            )

        if "is_active" in data:
            is_active = _active_flag(data["is_active"])
            if is_active is None:
                return jsonify({
                    "success": False,
                    "message": "is_active must be a boolean value.",
                }), 400
            connection.execute(
                "UPDATE users SET is_active = ? WHERE id = ?",
                (is_active, parent["user_id"]),
            )

        if updates:
            assignments = ", ".join(f"{field} = ?" for field in updates)
            connection.execute(
                f"UPDATE parents SET {assignments} WHERE id = ?",
                (*updates.values(), parent_id),
            )

        if not updates and not any(
            field in data for field in ("username", "password", "is_active")
        ):
            return jsonify({
                "success": False,
                "message": "Provide at least one parent field to update.",
            }), 400

        connection.commit()
        return jsonify({"success": True, "message": "Parent updated successfully."})
    except Exception as error:
        connection.rollback()
        return jsonify({
            "success": False,
            "message": "Unable to update parent.",
            "error": str(error),
        }), 500
    finally:
        connection.close()


@admin_bp.delete("/parents/<int:parent_id>")
@role_required("ADMIN")
def delete_parent(parent_id):
    connection = get_connection()
    try:
        parent = connection.execute(
            "SELECT id, user_id FROM parents WHERE id = ?",
            (parent_id,),
        ).fetchone()
        if not parent:
            return jsonify({"success": False, "message": "Parent not found."}), 404

        connection.execute(
            "UPDATE users SET is_active = 0 WHERE id = ?",
            (parent["user_id"],),
        )
        connection.commit()
        return jsonify({
            "success": True,
            "message": "Parent account deactivated; linked students and history were preserved.",
        })
    except Exception as error:
        connection.rollback()
        return jsonify({
            "success": False,
            "message": "Unable to deactivate parent.",
            "error": str(error),
        }), 500
    finally:
        connection.close()


# ============================================================
# ROUTE MANAGEMENT DATA
# ============================================================

@admin_bp.get("/routes")
@role_required("ADMIN")
def get_routes():
    connection = get_connection()

    try:
        active_filter = (
            ""
            if request.args.get("include_inactive") == "1"
            else "WHERE r.is_active = 1"
        )
        rows = connection.execute(
            f"""
            SELECT
                r.id,
                r.route_name,
                r.route_code,
                r.description,
                r.is_active,

                COUNT(s.id) AS stop_count

            FROM routes r

            LEFT JOIN stops s
                ON s.route_id = r.id
                AND s.is_active = 1

            {active_filter}

            GROUP BY r.id

            ORDER BY r.id DESC
            """
        ).fetchall()

        return jsonify({
            "success": True,
            "routes": _row_dicts(rows),
        }), 200

    finally:
        connection.close()


# ============================================================
# ATTENDANCE MANAGEMENT
# ============================================================

@admin_bp.get("/attendance")
@role_required("ADMIN")
def get_attendance():
    start_date_param = request.args.get("start_date")
    end_date_param = request.args.get("end_date")

    if start_date_param or end_date_param:
        if not start_date_param or not end_date_param:
            return jsonify({
                "success": False,
                "message": "start_date and end_date must be provided together",
            }), 400

        start_date_param = start_date_param.strip()
        end_date_param = end_date_param.strip()

        try:
            start_date = datetime.strptime(
                start_date_param, "%Y-%m-%d"
            ).date()
            end_date = datetime.strptime(
                end_date_param, "%Y-%m-%d"
            ).date()
        except ValueError:
            return jsonify({
                "success": False,
                "message": "start_date and end_date must use YYYY-MM-DD format",
            }), 400

        if end_date < start_date:
            return jsonify({
                "success": False,
                "message": "end_date must be on or after start_date",
            }), 400

        if (end_date - start_date).days > 30:
            return jsonify({
                "success": False,
                "message": "date range cannot exceed 31 days",
            }), 400

        date_filter = (
            "WHERE DATE(a.attendance_date) "
            "BETWEEN DATE(?) AND DATE(?)"
        )
        date_parameters = (
            start_date.isoformat(),
            end_date.isoformat(),
        )
    else:
        requested_date = (
            request.args.get("date") or date.today().isoformat()
        ).strip()

        try:
            datetime.strptime(requested_date, "%Y-%m-%d")
        except ValueError:
            return jsonify({
                "success": False,
                "message": "date must use YYYY-MM-DD format",
            }), 400

        date_filter = "WHERE DATE(a.attendance_date) = DATE(?)"
        date_parameters = (requested_date,)

    connection = get_connection()

    try:
        rows = connection.execute(
            """
            SELECT
                a.id,
                a.student_id,
                a.attendance_type,
                a.attendance_date,
                a.status,
                a.method,
                a.recognized_at,
                a.recorded_at,
                a.confidence,

                s.student_code,
                s.name AS student_name,
                s.class_name,

                b.id AS bus_id,
                b.bus_number,
                b.registration_number,
                r.route_name,
                d.name AS driver_name,
                pickup.stop_name AS pickup_stop_name,
                dropoff.stop_name AS drop_stop_name

            FROM attendance a

            JOIN students s
                ON s.id = a.student_id

            LEFT JOIN trips t
                ON t.id = a.trip_id

            LEFT JOIN buses b
                ON b.id = t.bus_id

            LEFT JOIN routes r
                ON r.id = t.route_id

            LEFT JOIN drivers d
                ON d.id = t.driver_id

            LEFT JOIN stops pickup
                ON pickup.id = s.pickup_stop_id

            LEFT JOIN stops dropoff
                ON dropoff.id = s.drop_stop_id

            {date_filter}

            ORDER BY
                COALESCE(a.recognized_at, a.recorded_at) DESC,
                a.id DESC
            """.format(date_filter=date_filter),
            date_parameters,
        ).fetchall()

        response_data = {
            "success": True,
            "count": len(rows),
            "attendance": _row_dicts(rows),
        }
        if start_date_param and end_date_param:
            response_data["start_date"] = start_date_param
            response_data["end_date"] = end_date_param
        else:
            response_data["date"] = requested_date

        return jsonify(response_data), 200

    finally:
        connection.close()


# ============================================================
# NOTIFICATION MANAGEMENT
# ============================================================

@admin_bp.get("/notifications")
@role_required("ADMIN")
def get_admin_notifications():
    connection = get_connection()

    try:
        rows = connection.execute(
            """
            SELECT
                n.id,
                n.type,
                n.title,
                n.message,
                n.is_read,
                n.created_at,
                n.student_id,

                s.name AS student_name,
                s.student_code,

                p.id AS parent_id,
                p.name AS parent_name,

                u.username AS parent_username

            FROM notifications n

            JOIN students s
                ON s.id = n.student_id

            JOIN parents p
                ON p.id = n.parent_id

            JOIN users u
                ON u.id = p.user_id

            ORDER BY
                n.created_at DESC,
                n.id DESC

            LIMIT 300
            """
        ).fetchall()

        return jsonify({
            "success": True,
            "notifications": _row_dicts(rows),
            "count": len(rows),
        }), 200

    finally:
        connection.close()


# ============================================================
# ANNOUNCEMENT MANAGEMENT
# ============================================================

@admin_bp.get("/announcements")
@role_required("ADMIN")
def get_announcements():
    connection = get_connection()

    try:
        active_filter = (
            ""
            if request.args.get("include_inactive") == "1"
            else "WHERE e.is_active = 1"
        )
        rows = connection.execute(
            f"""
            SELECT
                e.id,
                e.title,
                e.description,
                e.event_date,
                e.created_at,

                u.username AS created_by_username

            FROM events e

            LEFT JOIN users u
                ON u.id = e.created_by

            {active_filter}

            ORDER BY
                e.event_date DESC,
                e.id DESC

            LIMIT 300
            """
        ).fetchall()

        return jsonify({
            "success": True,
            "announcements": _row_dicts(rows),
            "count": len(rows),
        }), 200

    finally:
        connection.close()


@admin_bp.put("/announcements/<int:announcement_id>")
@role_required("ADMIN")
def update_announcement(announcement_id):
    data = request.get_json(silent=True) or {}
    title = str(data.get("title") or "").strip() if "title" in data else None
    message = str(data.get("message") or "").strip() if "message" in data else None
    event_date = (
        str(data.get("event_date") or "").strip() or None
        if "event_date" in data
        else None
    )
    is_active = _active_flag(data["is_active"]) if "is_active" in data else None

    if "is_active" in data and is_active is None:
        return jsonify({
            "success": False,
            "message": "is_active must be a boolean value.",
        }), 400
    if (title is None) != (message is None) or (
        title is not None and (not title or not message)
    ):
        return jsonify({
            "success": False,
            "message": "Announcement title and message are required.",
        }), 400
    if title is None and event_date is None and is_active is None:
        return jsonify({
            "success": False,
            "message": "Provide announcement fields to update.",
        }), 400

    connection = get_connection()
    try:
        event = connection.execute(
            "SELECT id FROM events WHERE id = ?",
            (announcement_id,),
        ).fetchone()
        if not event:
            return jsonify({
                "success": False,
                "message": "Announcement not found.",
            }), 404

        fields = []
        values = []
        if title is not None:
            fields.extend(("title = ?", "description = ?"))
            values.extend((title, message))
        if event_date:
            fields.append("event_date = ?")
            values.append(event_date)
        if is_active is not None:
            fields.append("is_active = ?")
            values.append(is_active)
        values.append(announcement_id)
        connection.execute(
            f"UPDATE events SET {', '.join(fields)} WHERE id = ?",
            values,
        )

        connection.commit()
        return jsonify({
            "success": True,
            "message": (
                "Announcement restored."
                if is_active == 1 and title is None
                else "Announcement updated. Notifications already delivered remain unchanged."
            ),
        })
    except Exception as error:
        connection.rollback()
        return jsonify({
            "success": False,
            "message": "Unable to update announcement.",
            "error": str(error),
        }), 500
    finally:
        connection.close()


@admin_bp.delete("/announcements/<int:announcement_id>")
@role_required("ADMIN")
def delete_announcement(announcement_id):
    connection = get_connection()
    try:
        cursor = connection.execute(
            "UPDATE events SET is_active = 0 WHERE id = ? AND is_active = 1",
            (announcement_id,),
        )
        if cursor.rowcount == 0:
            return jsonify({
                "success": False,
                "message": "Announcement not found or already deleted.",
            }), 404

        connection.commit()
        return jsonify({
            "success": True,
            "message": "Announcement removed from the Admin list; sent notifications were preserved.",
        })
    except Exception as error:
        connection.rollback()
        return jsonify({
            "success": False,
            "message": "Unable to remove announcement.",
            "error": str(error),
        }), 500
    finally:
        connection.close()


@admin_bp.post("/announcements")
@role_required("ADMIN")
def create_announcement():

    data = request.get_json(silent=True) or {}

    title = str(data.get("title") or "").strip()

    message = str(data.get("message") or "").strip()

    event_date = str(
        data.get("event_date")
        or datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    ).strip()

    if not title or not message:
        return jsonify({
            "success": False,
            "message": (
                "Announcement title and message are required."
            ),
        }), 400

    connection = get_connection()

    try:
        cursor = connection.execute(
            """
            INSERT INTO events (
                title,
                description,
                event_date,
                created_by
            )
            VALUES (?, ?, ?, ?)
            """,
            (
                title,
                message,
                event_date,
                g.user["user_id"],
            ),
        )

        announcement_id = cursor.lastrowid

        recipients = connection.execute(
            """
            SELECT DISTINCT
                sp.parent_id,
                sp.student_id

            FROM student_parents sp

            JOIN parents p
                ON p.id = sp.parent_id

            JOIN users u
                ON u.id = p.user_id

            JOIN students s
                ON s.id = sp.student_id

            WHERE
                u.is_active = 1
                AND s.is_active = 1
            """
        ).fetchall()

        for recipient in recipients:
            connection.execute(
                """
                INSERT INTO notifications (
                    parent_id,
                    student_id,
                    trip_id,
                    type,
                    title,
                    message,
                    is_read
                )
                VALUES (?, ?, NULL, 'ANNOUNCEMENT', ?, ?, 0)
                """,
                (
                    recipient["parent_id"],
                    recipient["student_id"],
                    title,
                    message,
                ),
            )

        connection.commit()

        return jsonify({
            "success": True,
            "message": "Announcement published successfully.",
            "announcement_id": announcement_id,
            "notification_count": len(recipients),
        }), 201

    except Exception as error:
        connection.rollback()

        return jsonify({
            "success": False,
            "message": "Unable to publish announcement.",
            "error": str(error),
        }), 500

    finally:
        connection.close()


# ============================================================
# ADMIN PROFILE
# ============================================================

@admin_bp.get("/profile")
@role_required("ADMIN")
def get_admin_profile():
    connection = get_connection()

    try:
        row = connection.execute(
            """
            SELECT
                u.id AS user_id,
                u.username,
                u.role,
                u.is_active,
                u.created_at,

                a.name

            FROM users u

            LEFT JOIN admins a
                ON a.user_id = u.id

            WHERE
                u.id = ?
                AND u.role = 'ADMIN'
            """,
            (g.user["user_id"],),
        ).fetchone()

        if not row:
            return jsonify({
                "success": False,
                "message": "Admin account not found.",
            }), 404

        return jsonify({
            "success": True,
            "profile": dict(row),
        }), 200

    finally:
        connection.close()