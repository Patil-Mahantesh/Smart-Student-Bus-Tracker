import os
import tempfile
import unittest
from unittest.mock import patch

from werkzeug.security import generate_password_hash

from app import app
from config import Config
from database import get_connection, initialize_database


class AdminCrudApiTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.config_patch = patch.object(
            Config,
            "DATABASE_PATH",
            os.path.join(self.temp_dir.name, "admin_crud.db"),
        )
        self.config_patch.start()
        self.addCleanup(self.config_patch.stop)
        self.addCleanup(self.temp_dir.cleanup)

        initialize_database()
        connection = get_connection()
        connection.execute(
            """
            INSERT INTO users (username, password_hash, role)
            VALUES ('admin_crud_test', ?, 'ADMIN')
            """,
            (generate_password_hash("AdminCrud@123"),),
        )
        connection.commit()
        connection.close()

        self.client = app.test_client()
        login = self.client.post(
            "/api/auth/login",
            json={
                "username": "admin_crud_test",
                "password": "AdminCrud@123",
            },
        )
        self.assertEqual(login.status_code, 200)
        self.headers = {
            "Authorization": f"Bearer {login.get_json()['token']}",
        }

    def test_bus_and_route_can_be_updated_and_deactivated(self):
        bus_response = self.client.post(
            "/api/buses",
            json={
                "bus_number": "CRUD-BUS-1",
                "capacity": 30,
                "status": "ACTIVE",
            },
            headers=self.headers,
        )
        self.assertEqual(bus_response.status_code, 201)
        bus_id = (
            bus_response.get_json().get("bus_id")
            or bus_response.get_json().get("data", {}).get("id")
        )

        update_bus = self.client.patch(
            f"/api/buses/{bus_id}",
            json={"capacity": 35},
            headers=self.headers,
        )
        self.assertEqual(update_bus.status_code, 200)

        deactivate_bus = self.client.delete(
            f"/api/buses/{bus_id}",
            headers=self.headers,
        )
        self.assertEqual(deactivate_bus.status_code, 200)
        active_buses = self.client.get(
            "/api/admin/buses",
            headers=self.headers,
        ).get_json()["buses"]
        all_buses = self.client.get(
            "/api/admin/buses?include_inactive=1",
            headers=self.headers,
        ).get_json()["buses"]
        self.assertNotIn(bus_id, [bus["id"] for bus in active_buses])
        self.assertIn(bus_id, [bus["id"] for bus in all_buses])
        self.assertEqual(
            self.client.patch(
                f"/api/buses/{bus_id}",
                json={"is_active": 1, "status": "ACTIVE"},
                headers=self.headers,
            ).status_code,
            200,
        )

        route_response = self.client.post(
            "/api/routes",
            json={
                "route_name": "CRUD route",
                "route_code": "CRUD-ROUTE",
                "description": "Test route",
            },
            headers=self.headers,
        )
        self.assertEqual(route_response.status_code, 201)
        route_body = route_response.get_json()
        route_id = (
            route_body.get("id")
            or route_body.get("route_id")
            or route_body.get("data", {}).get("id")
        )

        update_route = self.client.patch(
            f"/api/routes/{route_id}",
            json={"route_name": "Updated CRUD route"},
            headers=self.headers,
        )
        self.assertEqual(update_route.status_code, 200)

        deactivate_route = self.client.delete(
            f"/api/routes/{route_id}",
            headers=self.headers,
        )
        self.assertEqual(deactivate_route.status_code, 200)
        active_routes = self.client.get(
            "/api/admin/routes",
            headers=self.headers,
        ).get_json()["routes"]
        all_routes = self.client.get(
            "/api/admin/routes?include_inactive=1",
            headers=self.headers,
        ).get_json()["routes"]
        self.assertNotIn(route_id, [route["id"] for route in active_routes])
        self.assertIn(route_id, [route["id"] for route in all_routes])
        self.assertEqual(
            self.client.patch(
                f"/api/routes/{route_id}",
                json={"is_active": 1},
                headers=self.headers,
            ).status_code,
            200,
        )

        connection = get_connection()
        try:
            bus = connection.execute(
                "SELECT is_active, capacity FROM buses WHERE id = ?",
                (bus_id,),
            ).fetchone()
            route = connection.execute(
                "SELECT is_active, route_name FROM routes WHERE id = ?",
                (route_id,),
            ).fetchone()
            self.assertEqual((bus["is_active"], bus["capacity"]), (1, 35))
            self.assertEqual(
                (route["is_active"], route["route_name"]),
                (1, "Updated CRUD route"),
            )
        finally:
            connection.close()

    def test_driver_and_parent_can_be_updated_deactivated_and_restored(self):
        driver_response = self.client.post(
            "/api/drivers",
            json={
                "username": "crud_driver",
                "password": "DriverCrud@123",
                "name": "CRUD Driver",
                "phone": "555-0101",
                "license_number": "LIC-CRUD",
            },
            headers=self.headers,
        )
        self.assertEqual(driver_response.status_code, 201)
        driver_id = driver_response.get_json()["driver_id"]

        update_driver = self.client.put(
            f"/api/admin/drivers/{driver_id}",
            json={"name": "Updated Driver", "username": "crud_driver_2"},
            headers=self.headers,
        )
        self.assertEqual(update_driver.status_code, 200)
        self.assertEqual(
            self.client.delete(
                f"/api/admin/drivers/{driver_id}",
                headers=self.headers,
            ).status_code,
            200,
        )
        self.assertEqual(
            self.client.put(
                f"/api/admin/drivers/{driver_id}",
                json={"is_active": 1},
                headers=self.headers,
            ).status_code,
            200,
        )

        parent_response = self.client.post(
            "/api/parents",
            json={
                "username": "crud_parent",
                "password": "ParentCrud@123",
                "name": "CRUD Family",
                "father_name": "Parent One",
                "mother_name": "Parent Two",
                "phone": "555-0102",
                "email": "parent@example.test",
            },
            headers=self.headers,
        )
        self.assertEqual(parent_response.status_code, 201)
        parent_id = parent_response.get_json()["parent"]["id"]

        update_parent = self.client.put(
            f"/api/admin/parents/{parent_id}",
            json={"name": "Updated Family", "email": "updated@example.test"},
            headers=self.headers,
        )
        self.assertEqual(update_parent.status_code, 200)
        self.assertEqual(
            self.client.delete(
                f"/api/admin/parents/{parent_id}",
                headers=self.headers,
            ).status_code,
            200,
        )
        self.assertEqual(
            self.client.put(
                f"/api/admin/parents/{parent_id}",
                json={"is_active": 1},
                headers=self.headers,
            ).status_code,
            200,
        )

        connection = get_connection()
        try:
            driver = connection.execute(
                """
                SELECT d.name, d.is_active, u.username, u.is_active AS user_active
                FROM drivers d JOIN users u ON u.id = d.user_id
                WHERE d.id = ?
                """,
                (driver_id,),
            ).fetchone()
            parent = connection.execute(
                """
                SELECT p.name, p.email, u.is_active AS user_active
                FROM parents p JOIN users u ON u.id = p.user_id
                WHERE p.id = ?
                """,
                (parent_id,),
            ).fetchone()
            self.assertEqual(
                (driver["name"], driver["is_active"], driver["username"], driver["user_active"]),
                ("Updated Driver", 1, "crud_driver_2", 1),
            )
            self.assertEqual(
                (parent["name"], parent["email"], parent["user_active"]),
                ("Updated Family", "updated@example.test", 1),
            )
        finally:
            connection.close()

    def test_announcement_can_be_updated_and_removed_without_removing_delivered_notice(self):
        created = self.client.post(
            "/api/admin/announcements",
            json={
                "title": "CRUD notice",
                "message": "Original message",
                "event_date": "2026-01-02 09:00",
            },
            headers=self.headers,
        )
        self.assertEqual(created.status_code, 201)
        announcement_id = created.get_json()["announcement_id"]

        updated = self.client.put(
            f"/api/admin/announcements/{announcement_id}",
            json={
                "title": "Updated notice",
                "message": "Updated message",
                "event_date": "2026-01-03 10:00",
            },
            headers=self.headers,
        )
        self.assertEqual(updated.status_code, 200)
        self.assertEqual(
            self.client.delete(
                f"/api/admin/announcements/{announcement_id}",
                headers=self.headers,
            ).status_code,
            200,
        )
        active_announcements = self.client.get(
            "/api/admin/announcements",
            headers=self.headers,
        ).get_json()["announcements"]
        all_announcements = self.client.get(
            "/api/admin/announcements?include_inactive=1",
            headers=self.headers,
        ).get_json()["announcements"]
        self.assertNotIn(
            announcement_id,
            [announcement["id"] for announcement in active_announcements],
        )
        self.assertIn(
            announcement_id,
            [announcement["id"] for announcement in all_announcements],
        )
        self.assertEqual(
            self.client.put(
                f"/api/admin/announcements/{announcement_id}",
                json={"is_active": 1},
                headers=self.headers,
            ).status_code,
            200,
        )

        connection = get_connection()
        try:
            announcement = connection.execute(
                "SELECT title, description, is_active FROM events WHERE id = ?",
                (announcement_id,),
            ).fetchone()
            self.assertEqual(
                (
                    announcement["title"],
                    announcement["description"],
                    announcement["is_active"],
                ),
                ("Updated notice", "Updated message", 1),
            )
        finally:
            connection.close()

    def test_student_can_be_edited_deactivated_and_restored(self):
        connection = get_connection()
        student_id = connection.execute(
            """
            INSERT INTO students (student_code, name, class_name)
            VALUES ('CRUD-STUDENT-1', 'CRUD Student', '5-A')
            """
        ).lastrowid
        connection.commit()
        connection.close()

        updated = self.client.patch(
            f"/api/students/{student_id}",
            json={"name": "Updated Student", "class_name": "6-B"},
            headers=self.headers,
        )
        self.assertEqual(updated.status_code, 200)

        deactivated = self.client.delete(
            f"/api/students/{student_id}",
            headers=self.headers,
        )
        self.assertEqual(deactivated.status_code, 200)

        active_students = self.client.get(
            "/api/students",
            headers=self.headers,
        ).get_json()["students"]
        all_students = self.client.get(
            "/api/students?include_inactive=1",
            headers=self.headers,
        ).get_json()["students"]
        self.assertNotIn(student_id, [student["id"] for student in active_students])
        self.assertIn(student_id, [student["id"] for student in all_students])

        restored = self.client.patch(
            f"/api/students/{student_id}/restore",
            headers=self.headers,
        )
        self.assertEqual(restored.status_code, 200)
        self.assertTrue(restored.get_json()["success"])

        connection = get_connection()
        try:
            row = connection.execute(
                "SELECT name, class_name, is_active FROM students WHERE id = ?",
                (student_id,),
            ).fetchone()
            self.assertEqual(
                (row["name"], row["class_name"], row["is_active"]),
                ("Updated Student", "6-B", 1),
            )
        finally:
            connection.close()

    def test_stop_edit_updates_route_and_type(self):
        source_route = self.client.post(
            "/api/routes",
            json={"route_name": "Stop source route", "route_code": "STOP-SOURCE"},
            headers=self.headers,
        )
        self.assertEqual(source_route.status_code, 201)
        source_route_id = source_route.get_json()["route_id"]

        target_route = self.client.post(
            "/api/routes",
            json={"route_name": "Stop target route", "route_code": "STOP-TARGET"},
            headers=self.headers,
        )
        self.assertEqual(target_route.status_code, 201)
        target_route_id = target_route.get_json()["route_id"]

        created_stop = self.client.post(
            "/api/stops",
            json={
                "route_id": source_route_id,
                "stop_name": "Original stop",
                "stop_type": "PICKUP",
                "latitude": 17.3,
                "longitude": 76.8,
                "stop_order": 3,
            },
            headers=self.headers,
        )
        self.assertEqual(created_stop.status_code, 201)
        stop_id = created_stop.get_json()["stop_id"]

        updated = self.client.put(
            f"/api/stops/{stop_id}",
            json={
                "route_id": target_route_id,
                "stop_name": "Updated stop",
                "stop_type": "DROP",
                "latitude": 17.4,
                "longitude": 76.9,
                "stop_order": 3,
            },
            headers=self.headers,
        )
        self.assertEqual(updated.status_code, 200)

        connection = get_connection()
        try:
            stop = connection.execute(
                "SELECT route_id, stop_name, stop_type FROM stops WHERE id = ?",
                (stop_id,),
            ).fetchone()
            self.assertEqual(
                (stop["route_id"], stop["stop_name"], stop["stop_type"]),
                (target_route_id, "Updated stop", "DROP"),
            )
        finally:
            connection.close()

    def test_active_trip_blocks_bus_route_and_driver_deactivation(self):
        bus_response = self.client.post(
            "/api/buses",
            json={"bus_number": "CRUD-ACTIVE-BUS"},
            headers=self.headers,
        )
        self.assertEqual(bus_response.status_code, 201)
        bus_id = bus_response.get_json()["bus_id"]

        route_response = self.client.post(
            "/api/routes",
            json={
                "route_name": "CRUD active route",
                "route_code": "CRUD-ACTIVE-ROUTE",
            },
            headers=self.headers,
        )
        self.assertEqual(route_response.status_code, 201)
        route_id = route_response.get_json()["route_id"]

        driver_response = self.client.post(
            "/api/drivers",
            json={
                "username": "crud_active_driver",
                "password": "DriverCrud@123",
                "name": "Active Trip Driver",
            },
            headers=self.headers,
        )
        self.assertEqual(driver_response.status_code, 201)
        driver_id = driver_response.get_json()["driver_id"]

        connection = get_connection()
        connection.execute(
            """
            INSERT INTO trips (bus_id, route_id, driver_id, trip_type, status)
            VALUES (?, ?, ?, 'PICKUP', 'IN_PROGRESS')
            """,
            (bus_id, route_id, driver_id),
        )
        connection.commit()
        connection.close()

        self.assertEqual(
            self.client.delete(
                f"/api/buses/{bus_id}",
                headers=self.headers,
            ).status_code,
            409,
        )
        self.assertEqual(
            self.client.delete(
                f"/api/routes/{route_id}",
                headers=self.headers,
            ).status_code,
            409,
        )
        self.assertEqual(
            self.client.delete(
                f"/api/admin/drivers/{driver_id}",
                headers=self.headers,
            ).status_code,
            409,
        )


if __name__ == "__main__":
    unittest.main()
