# Storify — Storage Management System

A full-stack implementation starter based on the CSE251 Storage Management System PM1, PM2 and Project Bonus requirements.

## Stack
- React + Vite frontend
- Express REST API
- SQLite database (`server/storage.db` is created automatically)
- JWT authentication and bcrypt password hashing
- Role-based access for Borrower, Storekeeper and Administrator

## Run locally
Requires Node.js 18+ (Node.js 22 LTS is recommended for the native SQLite dependency).

```bash
npm install
npm run dev
```

- Frontend: http://localhost:5173
- API: http://localhost:4000

For a production-style local build:

```bash
npm run build
npm start
```

## Demo accounts
| Role | Organization ID | Password |
|---|---|---|
| Borrower | `BRW001` | `Borrower123!` |
| Storekeeper | `STK001` | `Store123!` |
| Administrator | `ADM001` | `Admin123!` |

The server seeds sample categories, locations, items and units on first run. The SQLite database persists changes locally.

## Implemented areas
- Login and role-based navigation
- Inventory catalog and item creation
- Live available-unit counts: confirmed reservations and active checkouts reduce availability; a good return restores availability; damaged returns remain unavailable until repaired
- Dashboard and inventory counts refresh after checkout and return actions
- Reservation creation, overlap checks and cancellation
- Checkout and return workflows, including damaged returns
- Consumable requests and restocking API
- Damage reports, maintenance records and repair completion
- User account creation, deactivation and reactivation
- Alerts, dashboards, unit movement history and reports
- Profile editing

## Notes before deployment/submission
- Change `JWT_SECRET` to a long random value.
- Configure HTTPS and production environment variables.
- Configure external email and push-notification providers to implement delivery; this starter currently stores in-app alerts.
- Expand audit sessions into a full scan/count/discrepancy approval workflow before final grading.
- Add automated tests, deployment configuration and team Git branches/README ownership before submission.

## Availability count behavior
- A confirmed reservation reduces the general available count for that unit.
- Checking a unit out changes its status to `Borrowed`, so it is no longer counted as available.
- Returning a unit in good condition changes its status back to `In Storage`, so it is counted as available again.
- Returning a damaged unit changes its status to `Needs Maintenance`; it does not become available until the repair workflow marks it as repaired.
- The item details availability checker still checks the selected pickup/return time window, so a unit reserved for a different time window can be available for a non-overlapping booking.
- The frontend refreshes the dashboard, inventory and unit data after checkout and return.

## Quick availability test
1. Sign in as Storekeeper (`STK001` / `Store123!`) and note an item's available-unit count.
2. Open **Check in / out** and check out one unit using its unit code and a Borrower ID (`BRW001`).
3. Return to the dashboard or Inventory. The available count should be one lower and borrowed count one higher.
4. Return that unit with condition **Good**. The available count should increase again.
5. Repeat with condition **Damaged**. The unit should remain unavailable and appear in maintenance until repaired.
