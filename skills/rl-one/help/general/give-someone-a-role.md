---
title: Give someone a role
summary: Let a new member of staff into RL One, or change what someone can do, by ticking their roles.
screens: ["/setup/users"]
roles: [admin]
---

# Give someone a role

## Where

Setup → Company and access → **Users and roles** → Users tab. Admins only.

## Steps

1. Ask the person to sign in to RL One once, so they're on the list (as **Pending**).
2. Click **Give a role** on their row (**Edit roles** if they already have some), or click the
   row.
3. In **Roles for …**, tick every role they need. Each shows what it's for.
4. Check **They will be able to**: the plain-English list of everything the ticked roles allow.
5. Click **Save roles**. "Saved roles for …".
6. Tell them to click **Reload** on their "Waiting for access" page.

### Before they first sign in

1. Under **Not signed in yet**, click **Add someone**.
2. Enter their **Email**: the address they sign in to Microsoft 365 with.
3. Tick their roles and click **Save roles**. They go straight in when they first sign in.

### Someone outside the company

For a person who is not staff, such as an outside designer who draws for us, and who has
no @rlpackaging.ca address:

1. Have them invited as a **guest** of the company's Microsoft 365 first (whoever looks after
   Microsoft 365 does this, in Entra → Users → Invite external user). Without it Microsoft won't
   sign them in.
2. Under **Not signed in yet**, click **Add someone** and enter their own **Email**, the one
   the invitation went to.
3. Only **Outside designer** is offered: "This is not an @rlpackaging.ca address, so it can only
   be given a role meant for someone outside the company." Tick it and click **Save roles**.
4. They sign in to RL One with that address and land on **Design requests**, the only page they have
   ([Design requests](../sales/design-requests.md)).

An outside address that hasn't been added here is refused at sign-in. To end their access,
**Disable** them on the Users tab.

To take a role away, untick it and save. With no roles ticked they're back to waiting for access
("Nothing: they'll wait for access.").

## Good to know

- Pick the role for the job ([Roles and permissions](roles-and-permissions.md)). Roles add up,
  so a CSR who also quotes can hold Sales / CSR and Quoting.
- Give **Admin** sparingly: it's the only role that manages users and company details. Manager
  does everything else.
- Shop floor users never see prices, costs, quotes or customer contact details. Someone who
  loads trucks and needs addresses can also have Warehouse / Shipping.
- **Order desk** is for whoever takes an order from entry to invoice; **Warehouse / Shipping**
  for receiving, stock and shipping. Neither needs Manager.
- An Outside designer sees the [design requests](../sales/design-requests.md) you send them, with
  their files and comments, and nothing else: no items, dies, customers, quotes, orders or stock,
  no staff list and no search.
- Drivers get **Driver** only, and their email must be on their driver record (Setup → Transport).
- Machine operators get **Shop floor**; link their account to their operator code
  ([Operator accounts](operator-accounts.md)).
- You can't take away your own Admin role.
- Every change is on the Activity tab. Roles given before the first sign-in show there once the
  person signs in.
- Someone you added still sees "Waiting for access"? They signed in with a different address: give
  them a role on their row, and remove the old entry.

## Related

- [Users and roles](users-and-roles.md)
- [Access activity log](access-activity-log.md)
