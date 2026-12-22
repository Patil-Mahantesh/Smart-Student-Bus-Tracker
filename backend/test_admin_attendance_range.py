import os
import tempfile
import unittest
from unittest.mock import patch

from werkzeug.security import generate_password_hash

from app import app
from config import Config
from database import get_connection, initialize_database


class AdminAttendanceRangeTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.config_patch = patch.object(
            Config,
            "DATABASE_PATH",
            os.path.join(self.temp_dir.name, "admin_attendance.db"),
        )
        self.config_patch.start()
        self.addCleanup(self.config_patch.stop)
        self.addCleanup(self.temp_dir.cleanup)

        initialize_database()
        connection = get_connection()
        connection.execute(
            """
            INSERT INTO users (username, password_hash, role)
            VALUES ('attendance_admin', ?, 'ADMIN')
            """,
            (generate_password_hash("Attendance@123"),),
        )
        connection.commit()
        connection.close()

        self.client = app.test_client()
        login = self.client.post(
            "/api/auth/login",
            json={
                "username": "attendance_admin",
                "password": "Attendance@123",
            },
        )
        self.assertEqual(login.status_code, 200)
        self.headers = {
            "Authorization": f"Bearer {login.get_json()['token']}",
        }

    def test_attendance_range_returns_only_inclusive_dates(self):
        connection = get_connection()
        try:
            driver_user = connection.execute(
                """
                INSERT INTO users (username, password_hash, role)
                VALUES ('attendance_driver', 'test-hash', 'DRIVER')
                """,
            ).lastrowid
            driver_id = connection.execute(
                "INSERT INTO drivers (user_id, name) VALUES (?, ?)",
                (driver_user, "Range Driver"),
            ).lastrowid
            route_id = connection.execute(
                "INSERT INTO routes (route_name) VALUES (?)",
                ("Range Route",),
            ).lastrowid
            bus_id = connection.execute(
                "INSERT INTO buses (bus_number) VALUES (?)",
                ("RANGE-BUS",),
            ).lastrowid
            student_id = connection.execute(
                """
                INSERT INTO students (student_code, name, class_name)
                VALUES (?, ?, ?)
                """,
                ("RANGE-STU-1", "Range Student", "5-A"),
            ).lastrowid

            for attendance_date in (
                "2026-12-13",
                "2026-12-14",
                "2026-12-20",
                "2026-12-21",
            ):
                trip_id = connection.execute(
                    """
                    INSERT INTO trips (
                        bus_id, route_id, driver_id, trip_type, status
                    )
                    VALUES (?, ?, ?, 'PICKUP', 'COMPLETED')
                    """,
                    (bus_id, route_id, driver_id),
                ).lastrowid
                connection.execute(
                    """
                    INSERT INTO attendance (
                        trip_id, student_id, attendance_type, status,
                        attendance_date, method
                    )
                    VALUES (?, ?, 'PICKUP', 'PRESENT', ?, 'MANUAL')
                    """,
                    (trip_id, student_id, attendance_date),
                )

            connection.commit()
        finally:
            connection.close()

        response = self.client.get(
            "/api/admin/attendance"
            "?start_date=2026-12-14&end_date=2026-12-20",
            headers=self.headers,
        )

        self.assertEqual(response.status_code, 200)
        body = response.get_json()
        self.assertEqual(body["start_date"], "2026-12-14")
        self.assertEqual(body["end_date"], "2026-12-20")
        self.assertEqual(body["count"], 2)
        self.assertEqual(
            {record["attendance_date"] for record in body["attendance"]},
            {"2026-12-14", "2026-12-20"},
        )
        self.assertTrue(
            all(
                record["bus_number"] == "RANGE-BUS"
                for record in body["attendance"]
            )
        )

    def test_attendance_range_rejects_invalid_or_unbounded_ranges(self):
        for query in (
            "start_date=2026-12-14",
            "start_date=2026-12-20&end_date=2026-12-14",
            "start_date=2026-12-01&end_date=2027-01-01",
            "start_date=not-a-date&end_date=2026-12-20",
        ):
            with self.subTest(query=query):
                response = self.client.get(
                    f"/api/admin/attendance?{query}",
                    headers=self.headers,
                )
                self.assertEqual(response.status_code, 400)

    def test_single_date_attendance_response_shape_is_unchanged(self):
        response = self.client.get(
            "/api/admin/attendance?date=2026-12-21",
            headers=self.headers,
        )

        self.assertEqual(response.status_code, 200)
        body = response.get_json()
        self.assertEqual(body["date"], "2026-12-21")
        self.assertNotIn("start_date", body)
        self.assertNotIn("end_date", body)
