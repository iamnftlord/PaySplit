"""Administrative CLI utilities (e.g., provisioning a PaySplit administrator account)."""

from __future__ import annotations

import argparse

from sqlalchemy import select

from app.core.database import SessionLocal
from app.core.security import hash_password, validate_password_strength
from app.models.admin import AdminUser


def create_admin_cli(
    *,
    email: str,
    first_name: str,
    last_name: str,
    password: str,
    role: str = "super_admin",
) -> AdminUser:
    normalized_email = email.strip().lower()
    errors = validate_password_strength(password)
    if errors:
        raise ValueError(" ".join(errors))

    with SessionLocal() as db:
        existing = db.scalar(select(AdminUser).where(AdminUser.email == normalized_email))
        if existing is not None:
            raise ValueError(f"Admin account already exists for {normalized_email}.")

        admin = AdminUser(
            first_name=first_name.strip()[:100],
            last_name=last_name.strip()[:100],
            email=normalized_email,
            password_hash=hash_password(password),
            role=role,
            is_active=True,
        )
        db.add(admin)
        db.commit()
        db.refresh(admin)
        return admin


def main() -> None:
    parser = argparse.ArgumentParser(description="PaySplit management CLI")
    sub = parser.add_subparsers(dest="command", required=True)

    ca = sub.add_parser("create-admin", help="Create an administrator account")
    ca.add_argument("--email", required=True)
    ca.add_argument("--first-name", required=True)
    ca.add_argument("--last-name", required=True)
    ca.add_argument("--password", required=True)
    ca.add_argument(
        "--role",
        default="super_admin",
        choices=["super_admin", "admin", "support"],
    )

    args = parser.parse_args()
    if args.command == "create-admin":
        created = create_admin_cli(
            email=args.email,
            first_name=args.first_name,
            last_name=args.last_name,
            password=args.password,
            role=args.role,
        )
        print(f"Created admin id={created.id} email={created.email} role={created.role}")


if __name__ == "__main__":
    main()
