---
title: Set up a driver for driver mode
summary: Add a driver with their work email and give their account the Driver role, so their phone shows their own trips.
screens: ["/setup/transport"]
roles: [admin, manager]
---

# Set up a driver for driver mode

A driver needs two things: a driver record with their work email, and the Driver role on their
account.

## Steps

1. Setup → Delivery → **Transport** → **New driver** (needs `setup.edit`: Manager, Admin).
2. Enter **Code** (up to 20 letters or digits), **Name**, **Mobile** and **Work email**: their
   own @rlpackaging.ca address. Signing in with it opens driver mode on their own trips.
3. **Save**.
4. An Admin gives their account the **Driver** role in Setup → Company and access → **Users and roles** (needs
   `users.manage`).
5. Optionally make them a truck's **Usual driver**, so new trips on it start with them.
6. The driver signs in on their own phone with that Microsoft account. They land on Driver
   mode.

## Good to know

- An email belongs to one driver.
- The Driver role sees no prices and no other screens: only their own trips, the customers'
  addresses and phone numbers, and recording deliveries.
- If the phone says "This account is not set up as a driver", the email on the driver doesn't
  match the account they signed in with.
- A shared phone per truck with a shared account isn't supported: each driver signs in as
  themselves.

## Related

- [Driver mode](driver-mode.md)
- [Transport setup](transport-setup.md)
