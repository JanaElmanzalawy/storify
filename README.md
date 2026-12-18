# Project: Storify - Storage Management System

**Project name:** Storify  
**Project type:** Web-Based Storage and Inventory Management System

Storify is a web-based storage and inventory management system for tracking equipment, consumables, reservations, borrowing, returns, maintenance, and stock alerts.
link: https://storify-production.up.railway.app/
## Team members

| No. | Team member | Student ID |
|---:|---|---|
| 1 | Jana Tarek | `24100522` |
| 2 | Sarah Ahmed | `24100558` |
| 3 | Lara Hatem | `24100605` |
| 4 | Youssef Medhat | `22101129` |
| 5 | Mennatallah Kamal | `23101490` |

## Technology

- **Frontend:** React, Vite, and CSS
- **Backend:** Node.js and Express
- **Database:** SQLite using `better-sqlite3`
- **Authentication:** JSON Web Tokens (`jsonwebtoken`)
- **Password hashing:** `bcryptjs`

## User roles

### Borrower
- Browse the inventory.
- Check availability for non-consumable equipment over a selected date range.
- Reserve available equipment.
- View reservations and current or past borrowings.
- Request consumables.
- Report damage to borrowed equipment.
- View and update profile information.

### Storekeeper
- Manage inventory items.
- Restock consumables.
- Add more units to an existing non-consumable item.
- View and process reservations.
- Check equipment in and out.
- Manage maintenance.
- View alerts and reports.
- Update profile information.

### Administrator
- Access Storekeeper inventory and operational features.
- Manage users and their account status.

## Inventory and restocking

### Consumable items
Consumable requests reduce the available quantity immediately. Storekeepers and Administrators can restock consumables by entering the quantity received.

A low-stock threshold can be configured for each consumable. When stock is at or below its threshold, Storify creates a low-stock alert. When stock is replenished above the threshold, the low-stock condition is cleared.

### Non-consumable items
Non-consumable items are tracked as individual units. Storekeepers and Administrators can add units to an existing item rather than creating a duplicate inventory record.

Each new unit receives a unique unit code and starts with the status **In Storage**. Existing units, reservations, and borrowing history are retained.

> **Notification implementation note:** In the currently supplied `server/index.js`, consumable restocking creates an alert, but the `/api/items/:id/restock-units` endpoint does not yet insert an alert when non-consumable units are added. Add that backend notification before describing non-consumable restock notifications as active.

## Reservations, checkout, and returns

1. A Borrower selects a non-consumable item and checks availability for the intended pickup and return dates.
2. A successful reservation is created with the status **Confirmed**.
3. A Storekeeper or Administrator checks out the reserved unit to the Borrower.
4. On return, the unit is marked **In Storage** if it is in good condition.
5. If it is damaged, the unit is marked **Needs Maintenance** and a damage/maintenance record is created.

## Alerts

The Alerts page is available to Storekeepers and Administrators. The unread-alert badge is based on the number of alert records whose `read` value is `0`.

Current backend alert behavior includes:
- Low-stock alerts for consumables.
- Consumable-restock alerts.
- Damaged-item return alerts.
- A welcome alert when the database is first initialized.

Alerts can be marked as read from the Alerts page.

## Local setup

### Requirements
- Node.js (Node 22 is recommended for compatibility with native dependencies such as `better-sqlite3`).
- npm.

### Install dependencies

Open a terminal in the project root (the folder containing `package.json`) and run:

```bash
npm install
```

On Windows PowerShell, if the `npm` command is blocked by the execution policy, use:

```powershell
npm.cmd install
```

### Start the development environment

```bash
npm run dev
```

On Windows PowerShell:

```powershell
npm.cmd run dev
```

The development scripts start the Express backend and Vite frontend. The frontend is normally available at:

```text
http://localhost:5173
```

### Create a production build

```bash
npm run build
```

On Windows PowerShell:

```powershell
npm.cmd run build
```

### Start the production server

```bash
npm start
```

The production server serves the built frontend from `dist` and exposes the API under `/api`.

## Database and environment variables

The backend uses the following environment variables:

| Variable | Purpose |
|---|---|
| `DATABASE_PATH` | Optional absolute path to the SQLite database file. If omitted, the backend uses `server/storage.db`. |
| `JWT_SECRET` | Secret used to sign authentication tokens. Set a strong, private value in production. |

For Railway with a persistent volume mounted at `/app/server/storage`, configure:

```text
DATABASE_PATH=/app/server/storage/storage.db
```

The directory is created by the backend if it does not already exist.

**Database safety:** Do not delete `server/storage.db`, the Railway volume, or SQLite WAL/SHM files as part of a routine code update. The database contains application records. Back it up before performing migrations or changing its configured path.

## Demo accounts

The backend seeds these accounts only when the database has no users:

| Role | Organization ID | Password |
|---|---|---|
| Borrower | `BRW001` | `Borrower123!` |
| Storekeeper | `STK001` | `Store123!` |
| Administrator | `ADM001` | `Admin123!` |

Change demo credentials and configure a strong `JWT_SECRET` before using the system with real users.

## Deployment notes

The project can be deployed to Railway from its connected GitHub repository.

1. Push the updated project files to the configured branch.
2. Confirm the Railway deployment completes successfully.
3. Confirm the service has the correct `DATABASE_PATH` environment variable.
4. Confirm a persistent volume is mounted at the directory used by `DATABASE_PATH`.
5. Test login, inventory, reservations, checkout/return, restocking, and alerts on the deployed site.

A successful deployment does not by itself confirm that the application is using the intended existing database. Verify the configured database path before switching or migrating production data.

## Important maintenance notes

- Keep `node_modules/`, `dist/`, `.env`, and the SQLite database out of Git.
- Do not commit secrets or production credentials.
- Back up the database before schema changes or data migrations.
- Test changes locally before pushing them to the production branch.
